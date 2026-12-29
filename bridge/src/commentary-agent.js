// SPDX-License-Identifier: MIT
// Tournament commentary in the bridge, mixed into Agent (design docs/design/specs/2026-12-20-obs-commentary-design.md).
// Launcher messages:
//   voice-roster {voices}            the Stream Tech's voices (slot, id, name, live, muted) -> OBS plugin, Browser Sources
//   binary 'CV' frames               one voice's 20 ms of PCM -> OBS plugin, Browser Sources (commentary.js voiceFrame)
//   voice-host {on, me, key, rendezvous}  this launcher receives the commentary: its mix goes out as sp.au
//   voice-mix {matchId, f, a}        Opus frames of the mix, stamped with the match frame -> lobby server (UDP sp.au)
//   obs-pair / obs-unpair / obs-get  a pairing code for the OBS plugin, forget every pairing, the OBS state
//   spec-au {on}                     a viewer listens to the commentary (sent in sp.sub as au)
// To the launcher: obs-status {plugins, paired, code, until, pageKey}, spec-frame {matchId, played} (the replay's
// frame, for commentators' frame reports) and spec-au {matchId, f, a} (the viewer's commentary, at its frame).
import dgram from 'node:dgram';
import path from 'node:path';
import { ObsLink, PairingStore, AuQueue, voiceFrame, cleanRoster, cleanMix } from './commentary.js';

const AU_TICK_MS = 20;

export const commentaryMethods = {
  /** The OBS link (launcher only: obsPort set) and the pairing store. A port in use is logged, not fatal. */
  async commentaryListen() {
    this.voiceRoster = [];
    this.voiceListeners = new Set();
    if (this.obsPort == null) return;                 // no OBS link (tests, CLI): the pairing file only once it is used
    this.pairingStore();
    this.obsLink = new ObsLink({ store: this.pairing, port: this.obsPort, log: this.log, roster: () => this.voiceRoster,
      onChange: () => this.sendObsStatus() });
    try { await this.obsLink.listen(); this.obsPort = this.obsLink.port; this.log(`bridge: OBS plugin link tcp 127.0.0.1:${this.obsPort}`); }
    catch (e) { this.log(`bridge: OBS plugin link not started (${e.message})`); this.obsLink = null; }
  },

  /** obs-pairing.json in the stream folder, read (or made) on first use. */
  pairingStore() { return (this.pairing ??= new PairingStore(path.join(this.streamDir, 'obs-pairing.json'))); },

  async commentaryClose() {
    clearInterval(this.auTimer); this.auTimer = null;
    for (const w of this.voiceListeners ?? []) w.terminate();
    try { this.voiceUdp?.close(); } catch {}
    this.voiceUdp = null;
    await this.obsLink?.close();
  },

  obsStatusMessage() {
    const c = this.pairing?.code;
    return { t: 'obs-status', link: !!this.obsLink, port: this.obsPort ?? null, plugins: this.obsLink?.status() ?? [],
      paired: this.pairing?.plugins.length ?? 0, code: c && Date.now() <= c.until ? c.code : null, until: c?.until ?? null,
      pageKey: this.pairing?.pageKey ?? null, pages: this.voiceListeners?.size ?? 0 };
  },
  sendObsStatus() { this.toUi(this.obsStatusMessage()); },

  /** Launcher messages of this feature; true when handled. */
  onCommentaryUi(msg) {
    switch (msg.t) {
      case 'voice-roster':
        this.voiceRoster = cleanRoster(msg.voices);
        this.obsLink?.sendRoster(this.voiceRoster);
        for (const w of this.voiceListeners) w.send(JSON.stringify({ t: 'roster', voices: this.voiceRoster }));
        return true;
      case 'voice-host':
        this.voiceHost = msg.on && typeof msg.me === 'string' && typeof msg.key === 'string' && msg.rendezvous?.host
          ? { me: msg.me, key: msg.key, host: String(msg.rendezvous.host), port: Number(msg.rendezvous.port) || 7461 } : null;
        return true;
      case 'voice-mix': {
        const m = cleanMix(msg), h = this.voiceHost;
        if (!m || !h) return true;
        if (!this.voiceUdp) { this.voiceUdp = dgram.createSocket('udp4'); this.voiceUdp.on('error', e => this.log('bridge: commentary udp error ' + e.message)); }
        const b = Buffer.from(JSON.stringify({ t: 'sp.au', matchId: m.matchId, playerId: h.me, key: h.key, f: m.f, a: m.a }));
        try { this.voiceUdp.send(b, h.port, h.host); } catch {}
        return true;
      }
      case 'obs-pair': this.pairingStore().newCode(); this.sendObsStatus(); return true;
      case 'obs-unpair': if (this.obsLink) this.obsLink.forget(); else this.pairingStore().forget(); this.sendObsStatus(); return true;
      case 'obs-get': this.pairingStore(); this.sendObsStatus(); return true;
      case 'spec-au':
        this.auOn = !!msg.on;
        if (!this.auOn) this.spec?.au?.clear();
        return true;
    }
    return false;
  },

  /** A binary message from the launcher page: one voice's PCM. */
  onUiBinary(buf) {
    const v = voiceFrame(buf);
    if (!v) return;
    this.obsLink?.pcm(v.slot, v.seq, v.pcm);
    for (const w of this.voiceListeners) if (w.slot === v.slot && w.bufferedAmount < 256 * 1024) w.send(buf);
  },

  /** A Browser Source page (obs-voice.html) asks for one voice: ws /obs/voice?k=<page key>&slot=<0-7>. */
  acceptVoicePage(ws, url) {
    const slot = Number(url.searchParams.get('slot'));
    if (!this.pairing || url.searchParams.get('k') !== this.pairing.pageKey || !Number.isInteger(slot) || slot < 0 || slot > 7 || this.voiceListeners.size >= 16) {
      ws.close(4003, 'not allowed'); return;
    }
    ws.slot = slot;
    this.voiceListeners.add(ws);
    ws.send(JSON.stringify({ t: 'roster', voices: this.voiceRoster }));
    ws.on('message', () => {});                       // the page only listens
    ws.on('close', () => { this.voiceListeners.delete(ws); this.sendObsStatus(); });
    this.sendObsStatus();
  },

  // ---------- viewer ----------
  /** sp.au from the lobby server while spectating: held until the replay reaches its frame. */
  onSpecAu(sp, m) {
    if (!this.auOn || m.matchId !== sp.id || !Number.isInteger(m.f) || !Array.isArray(m.a) || m.a.length > 6) return;
    if (!m.a.every(x => typeof x === 'string' && x.length <= 400)) return;
    (sp.au ??= new AuQueue()).push({ f: m.f, a: m.a });
    if (!this.auTimer) this.auTimer = setInterval(() => this.auTick(), AU_TICK_MS);
  },
  auTick() {
    const sp = this.spec;
    if (!sp?.au?.q.length) { clearInterval(this.auTimer); this.auTimer = null; return; }
    const est = sp.au.est(sp.played, sp.playedAt ?? Date.now(), Date.now());
    for (const p of sp.au.take(est)) this.toUi({ t: 'spec-au', matchId: sp.id, f: p.f, a: p.a });
  },
};
