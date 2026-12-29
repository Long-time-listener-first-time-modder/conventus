/* SPDX-License-Identifier: MIT */
/* Loads the built conventus-obs module into a headless libobs (no OBS window), makes one "Conventus commentator"
 * source on slot 1 and prints what audio comes out of it for 3 s. The pairing comes from <config>/pairing.json,
 * written by test/interop.mjs. Linux check of the plugin glue: link with -lobs.
 *   obs_host MODULE.so DATA_DIR CONFIG_DIR   (CONFIG_DIR/conventus-obs/pairing.json) */
#include <obs.h>
#include <obs-module.h>
#include <stdio.h>
#include <time.h>

static long frames, nonzero;
static void capture(void *param, obs_source_t *source, const struct audio_data *audio, bool muted)
{
	(void)param; (void)source; (void)muted;
	const float *f = (const float *)audio->data[0];
	frames += audio->frames;
	for (uint32_t i = 0; f && i < audio->frames; i++) if (f[i] > 0.01f) nonzero++;
}

int main(int argc, char **argv)
{
	if (argc < 4) return 2;
	if (!obs_startup("en-US", argv[3], NULL)) { printf("startup failed\n"); return 1; }
	struct obs_audio_info ai = {48000, SPEAKERS_STEREO};
	if (!obs_reset_audio(&ai)) { printf("audio failed\n"); return 1; }
	/* the plugin reads its pairing from obs_module_config_path: <CONFIG_DIR>/conventus-obs/ */
	obs_add_module_path(argv[1], argv[2]);
	obs_module_t *mod = NULL;
	if (obs_open_module(&mod, argv[1], argv[2]) != MODULE_SUCCESS) { printf("open failed\n"); return 1; }
	if (!obs_init_module(mod)) { printf("init failed\n"); return 1; }
	obs_data_t *st = obs_data_create();
	obs_data_set_int(st, "slot", 1);
	obs_source_t *src = obs_source_create("conventus_commentator", "Conventus: test", st, NULL);
	obs_data_release(st);
	if (!src) { printf("no source\n"); return 1; }
	printf("source %s\n", obs_source_get_id(src));
	obs_set_output_source(0, src);                      /* on air: OBS mixes it */
	obs_source_add_audio_capture_callback(src, capture, NULL);
	struct timespec t = {4, 0};
	nanosleep(&t, NULL);
	printf("frames %ld nonzero %ld\n", frames, nonzero);
	obs_source_remove_audio_capture_callback(src, capture, NULL);
	obs_set_output_source(0, NULL);
	obs_source_release(src);
	obs_shutdown();
	return 0;
}
