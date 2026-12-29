/* SPDX-License-Identifier: MIT */
/* Conventus OBS plugin: each tournament commentator as their own OBS audio source.
 *
 * The Stream Tech's Conventus launcher receives the commentators' voices and passes them over a local link
 * (127.0.0.1:7463, cv-link.c) once this plugin is paired with the code shown in the launcher's Commentary tab.
 * Source "Conventus commentator": one commentator (slot 1-8), with OBS's own fader, filters and Sync Offset.
 * Tools > "Conventus: add commentator sources": one source per commentator on air, in the current scene.
 * Design: docs/design/specs/2026-12-20-obs-commentary-design.md */
#include <obs-module.h>
#include <util/platform.h>
#include <util/threading.h>
#include <util/dstr.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#ifdef CV_FRONTEND
#include <obs-frontend-api.h>
#endif
#include "cv-link.h"

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE("conventus-obs", "en-US")
MODULE_EXPORT const char *obs_module_description(void) { return "Conventus tournament commentary: each commentator as an audio source."; }

#define LINK_PORT 7463
#define MAX_SOURCES 32

struct cv_source {
	obs_source_t *source;
	int slot;                  /* 0-7 */
	uint64_t next_ts;          /* the next frame's timestamp, so 20 ms blocks play back to back */
};

static cv_link *g_link;
static pthread_mutex_t g_mu;   /* guards everything below */
static struct cv_source *g_sources[MAX_SOURCES];
static cv_voice g_roster[CV_SLOTS];
static size_t g_roster_n;
static float g_peak[CV_SLOTS];

/* ---------- pairing file: <OBS config>/plugin_config/conventus-obs/pairing.json ---------- */
static void save_pairing(const char *id, const char *secret)
{
	char *dir = obs_module_config_path("");
	char *file = obs_module_config_path("pairing.json");
	if (dir) os_mkdirs(dir);
	if (file) {
		if (id) {
			obs_data_t *d = obs_data_create();
			obs_data_set_string(d, "id", id);
			obs_data_set_string(d, "secret", secret);
			obs_data_save_json_safe(d, file, "tmp", "bak");
			obs_data_release(d);
		} else {
			os_unlink(file);
		}
	}
	bfree(dir);
	bfree(file);
}

static void load_pairing(void)
{
	char *file = obs_module_config_path("pairing.json");
	obs_data_t *d = file ? obs_data_create_from_json_file_safe(file, "bak") : NULL;
	if (d) {
		cv_link_set_pairing(g_link, obs_data_get_string(d, "id"), obs_data_get_string(d, "secret"));
		obs_data_release(d);
	}
	bfree(file);
}

/* ---------- link callbacks (link thread) ---------- */
static void on_pcm(void *ud, int slot, uint32_t seq, const int16_t *samples, size_t n)
{
	(void)ud; (void)seq;
	float peak = 0;
	for (size_t i = 0; i < n; i++) { float a = fabsf(samples[i] / 32768.0f); if (a > peak) peak = a; }
	uint64_t now = os_gettime_ns(), dur = (uint64_t)n * 1000000000ULL / CV_RATE;
	pthread_mutex_lock(&g_mu);
	if (peak > g_peak[slot]) g_peak[slot] = peak;
	for (int i = 0; i < MAX_SOURCES; i++) {
		struct cv_source *s = g_sources[i];
		if (!s || s->slot != slot) continue;
		/* back to back, unless more than 0.2 s off (a gap in the voice, or a backlog): then from now */
		if (s->next_ts + 200000000ULL < now || s->next_ts > now + 200000000ULL) s->next_ts = now;
		struct obs_source_audio a = {0};
		a.data[0] = (const uint8_t *)samples;
		a.frames = (uint32_t)n;
		a.speakers = SPEAKERS_MONO;
		a.format = AUDIO_FORMAT_16BIT;
		a.samples_per_sec = CV_RATE;
		a.timestamp = s->next_ts;
		obs_source_output_audio(s->source, &a);
		s->next_ts += dur;
	}
	pthread_mutex_unlock(&g_mu);
}

static void on_roster(void *ud, const cv_voice *v, size_t n)
{
	(void)ud;
	pthread_mutex_lock(&g_mu);
	g_roster_n = n < CV_SLOTS ? n : CV_SLOTS;
	if (n) memcpy(g_roster, v, g_roster_n * sizeof *v);
	pthread_mutex_unlock(&g_mu);
}

static void on_state(void *ud, enum cv_state s)
{
	(void)ud;
	static const char *names[] = {"not paired", "looking for the launcher", "connected", "pairing code refused"};
	blog(LOG_INFO, "[conventus] link: %s", names[s]);
}

static void on_pairing(void *ud, const char *id, const char *secret)
{
	(void)ud;
	save_pairing(id, secret);
}

/* STATUS: each source's slot, whether it is in use (shown or heard), and its peak since the last report in dBFS */
static size_t status_json(void *ud, char *buf, size_t cap)
{
	(void)ud;
	struct dstr j = {0};
	dstr_copy(&j, "{\"sources\":[");
	int first = 1;
	pthread_mutex_lock(&g_mu);
	for (int i = 0; i < MAX_SOURCES; i++) {
		struct cv_source *s = g_sources[i];
		if (!s) continue;
		float p = g_peak[s->slot];
		double db = p > 0.000001f ? 20.0 * log10(p) : -120.0;
		dstr_catf(&j, "%s{\"slot\":%d,\"active\":%s,\"level\":%.1f}", first ? "" : ",", s->slot,
			  obs_source_active(s->source) || obs_source_showing(s->source) ? "true" : "false", db);
		first = 0;
	}
	for (int k = 0; k < CV_SLOTS; k++) g_peak[k] = 0;
	pthread_mutex_unlock(&g_mu);
	dstr_cat(&j, "]}");
	size_t n = j.len < cap ? j.len : 0;
	if (n) memcpy(buf, j.array, n + 1);
	dstr_free(&j);
	return n;
}

/* ---------- the source ---------- */
static const char *src_name(void *unused) { (void)unused; return obs_module_text("Commentator"); }

static void src_update(void *data, obs_data_t *settings)
{
	struct cv_source *s = data;
	int slot = (int)obs_data_get_int(settings, "slot") - 1;
	pthread_mutex_lock(&g_mu);
	s->slot = slot < 0 || slot >= CV_SLOTS ? 0 : slot;
	pthread_mutex_unlock(&g_mu);
}

static void *src_create(obs_data_t *settings, obs_source_t *source)
{
	struct cv_source *s = bzalloc(sizeof *s);
	s->source = source;
	src_update(s, settings);
	pthread_mutex_lock(&g_mu);
	for (int i = 0; i < MAX_SOURCES; i++) if (!g_sources[i]) { g_sources[i] = s; break; }
	pthread_mutex_unlock(&g_mu);
	return s;
}

static void src_destroy(void *data)
{
	pthread_mutex_lock(&g_mu);
	for (int i = 0; i < MAX_SOURCES; i++) if (g_sources[i] == data) g_sources[i] = NULL;
	pthread_mutex_unlock(&g_mu);
	bfree(data);
}

static void src_defaults(obs_data_t *settings) { obs_data_set_default_int(settings, "slot", 1); }

/* Refresh: the properties again (the status line and the names of the commentators on air). */
static bool refresh_clicked(obs_properties_t *props, obs_property_t *p, void *data)
{
	(void)props; (void)p; (void)data;
	return true;
}

/* The pairing code field: pairing starts once 6 digits are typed (and the field empties). */
static bool pair_code_changed(void *priv, obs_properties_t *props, obs_property_t *p, obs_data_t *settings)
{
	(void)priv; (void)props; (void)p;
	const char *code = obs_data_get_string(settings, "pair_code");
	size_t digits = 0;
	for (const char *c = code; *c; c++) if (*c >= '0' && *c <= '9') digits++;
	if (digits == 6) { cv_link_pair(g_link, code); obs_data_set_string(settings, "pair_code", ""); }
	return false;
}

static obs_properties_t *src_properties(void *data)
{
	(void)data;
	obs_properties_t *pp = obs_properties_create();
	obs_property_t *list = obs_properties_add_list(pp, "slot", obs_module_text("Slot"), OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_INT);
	pthread_mutex_lock(&g_mu);
	for (int k = 0; k < CV_SLOTS; k++) {
		const char *who = NULL;
		for (size_t i = 0; i < g_roster_n; i++) if (g_roster[i].slot == k) who = g_roster[i].name;
		struct dstr label = {0};
		if (who) dstr_printf(&label, "%d: %s", k + 1, who);
		else dstr_printf(&label, "%d: (%s)", k + 1, obs_module_text("NotOnAir"));
		obs_property_list_add_int(list, label.array, k + 1);
		dstr_free(&label);
	}
	pthread_mutex_unlock(&g_mu);
	static const char *state_text[] = {"StateUnpaired", "StateConnecting", "StateConnected", "StateBadCode"};
	obs_properties_add_text(pp, "status", obs_module_text(state_text[cv_link_state(g_link)]), OBS_TEXT_INFO);
	obs_property_t *code = obs_properties_add_text(pp, "pair_code", obs_module_text("PairCode"), OBS_TEXT_DEFAULT);
	obs_property_set_long_description(code, obs_module_text("PairCodeHelp"));
	obs_property_set_modified_callback2(code, pair_code_changed, NULL);
	obs_properties_add_button(pp, "refresh", obs_module_text("Refresh"), refresh_clicked);
	return pp;
}

static struct obs_source_info cv_source_info = {
	.id = "conventus_commentator",
	.type = OBS_SOURCE_TYPE_INPUT,
	.output_flags = OBS_SOURCE_AUDIO,
	.get_name = src_name,
	.create = src_create,
	.destroy = src_destroy,
	.update = src_update,
	.get_defaults = src_defaults,
	.get_properties = src_properties,
	.icon_type = OBS_ICON_TYPE_AUDIO_INPUT,
};

#ifdef CV_FRONTEND
/* Tools > Conventus: add commentator sources: "Conventus: <name>" in the current scene for each voice on air that has
 * no source yet; with nobody paired, the properties of a new source open so the code can be typed there. */
static void add_sources(void *unused)
{
	(void)unused;
	obs_source_t *scene_src = obs_frontend_get_current_scene();
	obs_scene_t *scene = obs_scene_from_source(scene_src);
	if (!scene) { obs_source_release(scene_src); return; }
	cv_voice roster[CV_SLOTS];
	size_t n;
	int have[CV_SLOTS] = {0};
	pthread_mutex_lock(&g_mu);
	n = g_roster_n;
	memcpy(roster, g_roster, n * sizeof *roster);
	for (int i = 0; i < MAX_SOURCES; i++) if (g_sources[i]) have[g_sources[i]->slot] = 1;
	pthread_mutex_unlock(&g_mu);
	obs_source_t *last = NULL;
	if (cv_link_state(g_link) != CV_CONNECTED || !n) {
		/* not paired (or nobody on air yet): one source, its properties open for the pairing code */
		obs_data_t *st = obs_data_create();
		obs_data_set_int(st, "slot", 1);
		obs_source_t *s = obs_source_create("conventus_commentator", "Conventus: commentator 1", st, NULL);
		obs_data_release(st);
		if (s) { obs_scene_add(scene, s); obs_frontend_open_source_properties(s); obs_source_release(s); }
		obs_source_release(scene_src);
		return;
	}
	for (size_t i = 0; i < n; i++) {
		if (have[roster[i].slot]) continue;
		struct dstr name = {0};
		dstr_printf(&name, "Conventus: %s", roster[i].name[0] ? roster[i].name : "commentator");
		obs_data_t *st = obs_data_create();
		obs_data_set_int(st, "slot", roster[i].slot + 1);
		obs_source_t *s = obs_source_create("conventus_commentator", name.array, st, NULL);
		obs_data_release(st);
		dstr_free(&name);
		if (s) { obs_scene_add(scene, s); obs_source_release(last); last = s; }
	}
	obs_source_release(last);
	obs_source_release(scene_src);
}
#endif

bool obs_module_load(void)
{
	pthread_mutex_init(&g_mu, NULL);
	obs_register_source(&cv_source_info);
	cv_callbacks cb = {on_pcm, on_roster, on_state, on_pairing, status_json, NULL};
	const char *env = getenv("SC6_OBS_PORT");              /* the launcher's SC6_OBS_PORT, when it was moved */
	int port = env && atoi(env) > 0 && atoi(env) < 65536 ? atoi(env) : LINK_PORT;
	g_link = cv_link_create("127.0.0.1", port, "OBS", &cb);
	load_pairing();
#ifdef CV_FRONTEND
	obs_frontend_add_tools_menu_item(obs_module_text("AddSources"), add_sources, NULL);
#endif
	blog(LOG_INFO, "[conventus] loaded (launcher link 127.0.0.1:%d)", port);
	return true;
}

void obs_module_unload(void)
{
	cv_link_destroy(g_link);
	g_link = NULL;
	pthread_mutex_destroy(&g_mu);
}
