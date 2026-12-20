// Tournament commentary in the launcher (design docs/superpowers/specs/2026-12-20-obs-commentary-design.md).
//
// Commentator: Commentary tab -> microphone, level, mute, push to talk, Go on air. The voice goes peer to peer (WebRTC,
//   signalled through the lobby server as tn.rtc) to the launcher of the Stream Tech who receives the commentary. A data
//   channel beside it reports the match frame this commentator's game is replaying (from the bridge's spec-frame).
// Stream Tech: "Receive commentary here" (tn.voice). Each voice is tapped in 20 ms PCM blocks and sent to the bridge,
//   which passes it to the Conventus OBS plugin (one audio source per commentator) and to the Browser Source fallback.
//   The voices are also mixed, encoded as Opus (WebCodecs) and stamped with the commentators' frame: the bridge sends
//   that mix to the lobby server as sp.au, which passes it to listening viewers of the set on stream.
// Viewer: the bridge hands over each sp.au packet when the replay reaches its frame (spec-au); it is decoded and played
//   beside the game's own sound, with a volume slider and a mute in the watch column (on at 70 % by default).
import { commentaryRole, listenDefault, volumeFrom, assignSlots, stampFor, parseReport, MixPacker, toB64, fromB64,
  voicePacket, opusVoice, talkSetting, voicePages, meterPct } from './commentary-view.js';

// STUN only finds each PC's public address; the audio itself goes straight between the two PCs. (No TURN relay yet:
// a commentator behind a strict router who can't connect is told so; see the design.)
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const LS = { mic: 'sc6.commMic', talk: 'sc6.commTalk', key: 'sc6.commKey', pad: 'sc6.commPad', vol: 'sc6.commVol', on: 'sc6.commOn' };
const ls = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, String(v)); } catch {} };

export function installCommentary({ S, $, esc, toast, send, srvRendezvous }) {
  let ctx = null, ctxReady = null;
  /** The one AudioContext (48 kHz, the voices' rate) with the tap worklet loaded. */
  function audio() {
    if (!ctxReady) {
      ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
      ctxReady = ctx.audioWorklet.addModule('commentary-worklet.js').then(() => ctx);
    }
    return ctxReady.then(c => (c.state === 'suspended' ? c.resume().catch(() => {}) : null, c));
  }
  /** A tap: posts 20 ms blocks to onBlock(pcm, peak); kept running through a silent path to the speakers. */
  function tap(c, onBlock) {
    const n = new AudioWorkletNode(c, 'conventus-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    n.port.onmessage = e => onBlock(e.data.pcm, e.data.peak);
    n.connect(c.destination);                          // the processor writes nothing: this only keeps it pulled
    return n;
  }
  const rtc = (to, kind, body) => S.tn && send({ t: 'tn.rtc', id: S.tn.id, to, kind, body });
  const me = () => S.me?.id;
  const closePc = pc => { try { pc?.close(); } catch {} };

  // ================= Commentator =================
  const air = { on: false, connecting: false, pc: null, dc: null, ice: [], stream: null, track: null, host: null, tid: null,
    muted: false, held: false, frame: null, peak: 0, meter: null, binding: false, padTimer: null, retry: null };
  const talk = () => talkSetting(ls(LS.talk), ls(LS.key), ls(LS.pad));
  function applyTalk() {
    if (!air.track) return;
    const t = talk();
    air.track.enabled = !air.muted && (t.mode === 'open' || air.held);
  }
  async function goOnAir() {
    const t = S.tn, host = t?.voiceHost;
    if (!t || !host) return toast('No Stream Tech is receiving commentary yet. Ask them to turn it on in their Commentary tab.');
    if (air.on) return;
    const mic = ls(LS.mic);
    try {
      air.stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: mic ? { ideal: mic } : undefined,
        echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) { return toast(`The microphone could not be opened (${e.name}). Allow the microphone for the launcher, or pick another one.`); }
    air.track = air.stream.getAudioTracks()[0];
    air.on = true; air.host = host; air.tid = t.id; air.muted = false; air.held = false;
    const c = await audio();
    air.meter = tap(c, (pcm, peak) => { air.peak = peak; if (S.tnPanel === 'commentary') meter('#cm-level', peak); });
    c.createMediaStreamSource(air.stream).connect(air.meter);
    applyTalk(); padWatch();
    await connectAir();
    render();
    listMics(true);                                    // names show once the microphone is allowed
  }
  async function connectAir() {
    closePc(air.pc);
    clearTimeout(air.retry);
    const pc = air.pc = new RTCPeerConnection({ iceServers: ICE });
    air.connecting = true; air.ice = [];
    pc.addTrack(air.track, air.stream);
    air.dc = pc.createDataChannel('f', { ordered: false, maxRetransmits: 0 });
    pc.onicecandidate = e => { if (e.candidate && air.pc === pc) rtc(air.host, 'ice', { c: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (air.pc !== pc) return;
      if (pc.connectionState === 'connected') air.connecting = false;
      if (pc.connectionState === 'failed') {                   // try again in a few seconds; the panel says so
        air.connecting = false;
        air.retry = setTimeout(() => { if (air.on && air.pc === pc) connectAir(); }, 5000);
      }
      render();
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription({ type: 'offer', sdp: opusVoice(offer.sdp) });
    rtc(air.host, 'offer', { sdp: pc.localDescription.sdp });
  }
  function offAir(tell = true) {
    if (!air.on) return;
    if (tell && air.host) rtc(air.host, 'bye', {});
    clearTimeout(air.retry); clearInterval(air.padTimer);
    closePc(air.pc); air.pc = null; air.dc = null;
    for (const tr of air.stream?.getTracks() ?? []) tr.stop();
    try { air.meter?.disconnect(); } catch {}
    Object.assign(air, { on: false, connecting: false, stream: null, track: null, host: null, meter: null, peak: 0 });
    meter('#cm-level', 0);
    render();
  }
  /** The bridge's replay frame (every 250 ms while this PC watches): reported to the Stream Tech for the mix stamp. */
  function onSpecFrame(m) {
    if (!air.on || air.dc?.readyState !== 'open') return;
    try { air.dc.send(JSON.stringify({ m: m.matchId, f: m.played })); } catch {}
  }
  // push to talk: a key (while the launcher has focus) or a pad button (polled)
  addEventListener('keydown', e => {
    if (air.binding && talk().mode === 'key') { e.preventDefault(); lsSet(LS.key, e.code); air.binding = false; render(); return; }
    const t = talk();
    if (air.on && t.mode === 'key' && e.code === t.key && !e.repeat && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '')) { air.held = true; applyTalk(); render(); }
  }, true);
  addEventListener('keyup', e => { const t = talk(); if (air.on && t.mode === 'key' && e.code === t.key) { air.held = false; applyTalk(); render(); } }, true);
  function padWatch() {
    clearInterval(air.padTimer);
    if (!air.on || talk().mode !== 'pad') return;
    air.padTimer = setInterval(() => {
      const pads = [...(navigator.getGamepads?.() ?? [])].filter(Boolean), b = talk().pad;
      const down = pads.some(p => p.buttons[b]?.pressed);
      if (down !== air.held) { air.held = down; applyTalk(); render(); }
    }, 30);
  }
  function bindPad() {                                       // the next pad button pressed becomes push to talk
    const t0 = Date.now();
    const look = setInterval(() => {
      for (const p of [...(navigator.getGamepads?.() ?? [])].filter(Boolean)) {
        const i = p.buttons.findIndex(x => x.pressed);
        if (i >= 0) { lsSet(LS.pad, i); clearInterval(look); air.binding = false; padWatch(); render(); return; }
      }
      if (Date.now() - t0 > 8000) { clearInterval(look); air.binding = false; render(); }
    }, 30);
  }
  async function listMics(force = false) {
    const sel = $('#cm-mic'); if (!sel || !navigator.mediaDevices?.enumerateDevices) return;
    if (!force && sel.options.length > 1) return;          // not while someone may have the list open
    const ds = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(d => d.kind === 'audioinput');
    const cur = ls(LS.mic) ?? '';
    sel.innerHTML = `<option value="">Windows default</option>` + ds.filter(d => d.deviceId && d.deviceId !== 'default')
      .map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === cur ? ' selected' : ''}>${esc(d.label || `Microphone ${i + 1}`)}</option>`).join('');
  }

  // ================= Stream Tech: receiving =================
  const host = { key: null, tid: null, asked: false, voices: new Map(), slots: new Map(), mix: null, mixTap: null, enc: null,
    packer: new MixPacker(), ts: 0, obs: null };
  /** {pid, slot, name, pc, stream, el, src, gain, tap, peak, report, muted, live} */
  function voice(pid) {
    let v = host.voices.get(pid);
    if (!v) { v = { pid, pc: null, ice: [], el: null, src: null, gain: null, tap: null, peak: 0, report: null, muted: false, live: false, seq: 0 }; host.voices.set(pid, v); }
    return v;
  }
  async function hostStart() {
    const c = await audio();
    if (host.mix) return;
    host.mix = c.createGain();
    host.mixTap = tap(c, pcm => mixBlock(pcm));
    host.mix.connect(host.mixTap);
    if (typeof AudioEncoder === 'function') {
      host.enc = new AudioEncoder({ output: chunk => mixOut(chunk), error: e => { console.warn('commentary encoder', e); host.enc = null; } });
      try {
        host.enc.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 20000, opus: { frameDuration: 20000, complexity: 5, usedtx: false } });
      } catch (e) { console.warn('commentary encoder', e); host.enc = null; }
    }
  }
  function hostStop() {
    for (const pid of [...host.voices.keys()]) dropVoice(pid, true);
    try { host.mixTap?.disconnect(); host.mix?.disconnect(); } catch {}
    try { host.enc?.close(); } catch {}
    Object.assign(host, { key: null, tid: null, asked: false, mix: null, mixTap: null, enc: null, ts: 0 });
    host.packer = new MixPacker();
    S.bridge?.send?.({ t: 'voice-host', on: false });
    roster();
  }
  /** 20 ms of the mix, encoded. Each encoded frame is stamped as it comes out (a few ms later) with the frame the
   *  commentators are watching: the voice and their frame reports reach this PC about equally late. */
  function mixBlock(pcm) {
    if (!host.enc || host.enc.state !== 'configured' || !host.voices.size) return;
    const ts = host.ts; host.ts += 20000;
    const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: pcm.length, numberOfChannels: 1, timestamp: ts, data: pcm });
    try { host.enc.encode(ad); } catch {}
    ad.close();
  }
  function mixOut(chunk) {
    const stamp = stampFor([...host.voices.values()].map(v => v.report), Date.now());
    const u8 = new Uint8Array(chunk.byteLength); chunk.copyTo(u8);
    const p = host.packer.push(toB64(u8), stamp);
    if (p) S.bridge?.send?.({ t: 'voice-mix', ...p });
  }
  async function onOffer(pid, body) {
    const t = S.tn;
    if (!host.key || !t || !(t.roles?.commentators ?? []).includes(pid) || typeof body?.sdp !== 'string') return;
    const v = voice(pid);
    closePc(v.pc);
    try { v.src?.disconnect(); v.gain?.disconnect(); v.tap?.disconnect(); } catch {}   // a new offer: the old audio path goes
    const pc = v.pc = new RTCPeerConnection({ iceServers: ICE });
    v.ice = [];
    await hostStart();
    if (v.pc !== pc) return;
    pc.onicecandidate = e => { if (e.candidate && v.pc === pc) rtc(pid, 'ice', { c: e.candidate.toJSON() }); };
    pc.ontrack = e => attach(v, e.streams[0] ?? new MediaStream([e.track]));
    pc.ondatachannel = e => { e.channel.onmessage = m => { const r = parseReport(m.data, Date.now()); if (r) v.report = r; }; };
    pc.onconnectionstatechange = () => {
      if (v.pc !== pc) return;
      v.live = pc.connectionState === 'connected';
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') dropVoice(pid);
      roster();
    };
    await pc.setRemoteDescription({ type: 'offer', sdp: body.sdp });
    for (const c of v.ice.splice(0)) pc.addIceCandidate(c).catch(() => {});
    const ans = await pc.createAnswer();
    await pc.setLocalDescription({ type: 'answer', sdp: opusVoice(ans.sdp) });
    rtc(pid, 'answer', { sdp: pc.localDescription.sdp });
    roster();
  }
  function attach(v, stream) {
    // Chromium plays a remote WebRTC stream into Web Audio only while a media element holds it (muted here)
    v.el = new Audio(); v.el.muted = true; v.el.srcObject = stream; v.el.play().catch(() => {});
    v.src = ctx.createMediaStreamSource(stream);
    v.gain = ctx.createGain(); v.gain.gain.value = v.muted ? 0 : 1;
    v.src.connect(v.gain); v.gain.connect(host.mix);
    v.tap = tap(ctx, (pcm, peak) => {
      v.peak = peak;
      const slot = host.slots.get(v.pid);
      if (slot !== undefined && S.bridge?.raw) S.bridge.raw(voicePacket(slot, v.seq++, pcm));
    });
    v.gain.connect(v.tap);
    roster();
  }
  function dropVoice(pid, quiet = false) {
    const v = host.voices.get(pid); if (!v) return;
    closePc(v.pc);
    try { v.src?.disconnect(); v.gain?.disconnect(); v.tap?.disconnect(); } catch {}
    if (v.el) v.el.srcObject = null;
    host.voices.delete(pid);
    if (!quiet) roster();
  }
  /** The voices on air -> slots -> the bridge (OBS plugin, Browser Sources) and the panel. */
  function roster() {
    host.slots = assignSlots(host.slots, [...host.voices.keys()]);
    const t = S.tn;
    const voices = [...host.slots].map(([pid, slot]) => { const v = host.voices.get(pid); return { slot, id: pid, name: t?.names?.[pid] ?? pid, live: !!v?.live, muted: !!v?.muted }; });
    S.bridge?.send?.({ t: 'voice-roster', voices });
    render();
  }

  // ================= Viewer =================
  const view = { on: false, watching: false, gain: null, dec: null, next: 0, ts: 0, got: 0 };
  const vol = () => volumeFrom(ls(LS.vol));
  function viewerGain(c) {
    if (!view.gain) { view.gain = c.createGain(); view.gain.connect(c.destination); }
    view.gain.gain.value = view.on ? vol() / 100 : 0;
    return view.gain;
  }
  function watchStart() {
    view.watching = true;
    view.on = listenDefault(S.tn, ls(LS.on));
    S.bridge?.send?.({ t: 'spec-au', on: view.on });
    if (view.gain) view.gain.gain.value = view.on ? vol() / 100 : 0;
    renderWatch();
  }
  function watchStop() {
    if (!view.watching) return;
    view.watching = false; view.on = false;
    S.bridge?.send?.({ t: 'spec-au', on: false });
    if (view.gain) view.gain.gain.value = 0;
    renderWatch();
  }
  function setListen(on) {
    view.on = on;
    const crew = !listenDefault(S.tn, '1');
    if (!crew) lsSet(LS.on, on ? '1' : '0');            // a viewer's choice is kept; the crew's is for this watch only
    S.bridge?.send?.({ t: 'spec-au', on });
    if (view.gain) view.gain.gain.value = on ? vol() / 100 : 0;
    renderWatch();
  }
  async function onSpecAu(m) {
    if (!view.on || !Array.isArray(m.a) || typeof AudioDecoder !== 'function') return;
    const c = await audio();
    const out = viewerGain(c);
    if (!view.dec || view.dec.state === 'closed') {
      view.dec = new AudioDecoder({ output: ad => playData(c, out, ad), error: e => { console.warn('commentary decoder', e); view.dec = null; } });
      view.dec.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
    }
    for (const b64 of m.a) {
      try { view.dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: view.ts, data: fromB64(b64) })); } catch {}
      view.ts += 20000;
    }
    if (!view.got++) renderWatch();
  }
  function playData(c, out, ad) {
    const n = ad.numberOfFrames, f = new Float32Array(n);
    try { ad.copyTo(f, { planeIndex: 0, format: 'f32-planar' }); } catch { ad.close(); return; }
    ad.close();
    const b = c.createBuffer(1, n, ad.sampleRate ?? 48000); b.copyToChannel(f, 0);
    const s = c.createBufferSource(); s.buffer = b; s.connect(out);
    const now = c.currentTime;
    if (view.next < now + 0.02 || view.next > now + 0.6) view.next = now + 0.06;   // a gap or a drift: a little ahead
    s.start(view.next); view.next += n / (ad.sampleRate ?? 48000);
  }

  // ================= panel and watch column =================
  function meter(sel, peak) { const el = $(sel); if (el) el.style.width = `${meterPct(peak)}%`; }
  /** innerHTML only when it changed: a rebuilt list would take the focus off its buttons (pad navigation). */
  function fill(sel, html) { const el = $(sel); if (el && el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } }
  let meterTimer = null;
  function render() {
    const t = S.tn, r = commentaryRole(t, me());
    const pane = $('#tn-panel-commentary'); if (!pane) return;
    $('#cm-commentator').hidden = !r.commentator;
    $('#cm-tech').hidden = !r.tech;
    if (r.commentator) {
      const tk = talk();
      $('#cm-c-hint').textContent = r.hostId ? `Your voice goes to ${t.names?.[r.hostId] ?? 'the Stream Tech'}'s launcher, then into OBS and to viewers of the set on stream.`
        : 'No Stream Tech is receiving commentary yet. Ask them to turn it on in their Commentary tab.';
      $('#cm-air').textContent = air.on ? 'Go off air' : 'Go on air';
      $('#cm-air').disabled = !air.on && !r.hostId;
      $('#cm-mute').disabled = !air.on;
      $('#cm-mute').textContent = air.muted ? 'Unmute' : 'Mute';
      $('#cm-talk').value = tk.mode;
      $('#cm-bind').hidden = tk.mode === 'open';
      $('#cm-bind').textContent = air.binding ? (tk.mode === 'key' ? 'Press a key…' : 'Press a pad button…') : tk.mode === 'key' ? `Key: ${tk.key.replace(/^Key|^Digit/, '')}` : `Pad button ${tk.pad + 1}`;
      const pcs = air.pc?.connectionState;
      $('#cm-c-state').textContent = !air.on ? '' : pcs === 'connected'
        ? (air.muted ? 'On air, muted.' : tk.mode === 'open' || air.held ? 'On air.' : 'On air. Hold your push-to-talk to speak.')
        : pcs === 'failed' ? 'Could not reach the Stream Tech\'s PC. Trying again… (a strict router on either side can block this)' : 'Connecting to the Stream Tech…';
    }
    if (r.tech) {
      $('#cm-recv').textContent = r.host ? 'Stop receiving commentary' : 'Receive commentary here';
      $('#cm-recv-hint').textContent = r.host ? 'This launcher receives the commentary: keep it open while you stream.'
        : r.hostId ? `${t.names?.[r.hostId] ?? 'Another Stream Tech'} receives the commentary now. Turning it on here takes it over.`
        : 'Turn this on on the PC that runs OBS.';
      const vs = [...host.slots].map(([pid, slot]) => ({ pid, slot, v: host.voices.get(pid) }));
      const inObs = slot => (host.obs?.plugins ?? []).some(p => p.sources.some(s => s.slot === slot && s.active));
      fill('#cm-voices', vs.map(({ pid, slot, v }) => `<li><b>${slot + 1}</b> ${esc(t?.names?.[pid] ?? pid)} <span class="cm-meter"><i data-cm-level="${esc(pid)}"></i></span>`
        + `${v?.live ? '' : ' <span class="hint">connecting</span>'}${inObs(slot) ? ' <span class="tn-tag stream">In OBS</span>' : ''}`
        + ` <button class="btn" data-cm-vmute="${esc(pid)}">${v?.muted ? 'Unmute' : 'Mute'}</button></li>`).join('')
        || `<li class="hint">${r.host ? 'No commentator is on air.' : 'Not receiving on this launcher.'}</li>`);
      const o = host.obs;
      const plugins = o?.plugins ?? [];
      $('#cm-obs-state').textContent = !S.bridge?.live ? 'Start the launcher with the game to connect OBS.'
        : !o?.link ? 'The OBS plugin link could not start on this PC (port in use?). The Browser sources below still work.'
        : plugins.length ? `OBS plugin connected (${plugins.map(p => p.name).join(', ')}).`
        : o.code ? `In OBS: Tools > Conventus: add commentator sources, then type ${o.code} as the Pairing code (works once, for 5 minutes).`
        : o.paired ? 'OBS plugin paired, not connected. Is OBS open?' : 'OBS plugin not paired yet.';
      fill('#cm-pages', o?.pageKey && vs.length
        ? voicePages(location.origin, o.pageKey, vs.map(x => ({ slot: x.slot, name: t?.names?.[x.pid] ?? x.pid }))).map(p => `<li>${esc(p.name)} <code>${esc(p.url)}</code> <button class="btn" data-cm-copy="${esc(p.url)}">Copy</button></li>`).join('')
        : '<li class="hint">Addresses show here once a commentator is on air.</li>');
    }
    clearInterval(meterTimer);
    if (S.tnPanel === 'commentary' && (air.on || host.voices.size)) meterTimer = setInterval(() => {
      if (S.tnPanel !== 'commentary') return clearInterval(meterTimer);
      for (const v of host.voices.values()) { const el = document.querySelector(`[data-cm-level="${CSS.escape(v.pid)}"]`); if (el) el.style.width = `${meterPct(v.peak)}%`; }
    }, 100);
  }
  function renderWatch() {
    const box = $('#w-comm'); if (!box) return;
    box.hidden = !view.watching;
    $('#w-comm-mute').textContent = view.on ? 'Commentary: on' : 'Commentary: off';
    $('#w-comm-mute').setAttribute('aria-pressed', String(view.on));
    $('#w-comm-vol').value = String(vol());
    $('#w-comm-vol').disabled = !view.on;
  }

  // controls
  document.addEventListener('click', e => {
    const b = e.target.closest('#cm-air, #cm-mute, #cm-bind, #cm-recv, #cm-pair, #cm-unpair, [data-cm-vmute], [data-cm-copy], #w-comm-mute');
    if (!b) return;
    const t = S.tn;
    if (b.id === 'cm-air') air.on ? offAir() : goOnAir();
    else if (b.id === 'cm-mute') { air.muted = !air.muted; applyTalk(); render(); }
    else if (b.id === 'cm-bind') { air.binding = true; render(); if (talk().mode === 'pad') bindPad(); }
    else if (b.id === 'cm-recv' && t) send({ t: 'tn.voice', id: t.id, on: !commentaryRole(t, me()).host });
    else if (b.id === 'cm-pair') S.bridge?.live ? S.bridge.send({ t: 'obs-pair' }) : toast('Start the launcher with the game to pair OBS.');
    else if (b.id === 'cm-unpair') S.bridge?.send?.({ t: 'obs-unpair' });
    else if (b.dataset.cmVmute) {
      const v = host.voices.get(b.dataset.cmVmute);
      if (v) { v.muted = !v.muted; if (v.gain) v.gain.gain.value = v.muted ? 0 : 1; roster(); }
    }
    else if (b.dataset.cmCopy) navigator.clipboard?.writeText(b.dataset.cmCopy).then(() => toast('Address copied.'), () => toast(b.dataset.cmCopy));
    else if (b.id === 'w-comm-mute') setListen(!view.on);
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'cm-mic') { lsSet(LS.mic, e.target.value); if (air.on) { offAir(); goOnAir(); } }
    if (e.target.id === 'cm-talk') { lsSet(LS.talk, e.target.value); air.held = false; applyTalk(); padWatch(); render(); }
  });
  document.addEventListener('input', e => {
    if (e.target.id !== 'w-comm-vol') return;
    lsSet(LS.vol, volumeFrom(e.target.value));
    if (view.gain && view.on) view.gain.gain.value = vol() / 100;
  });

  return {
    /** tn.state: follow the receiving launcher and the roles. */
    onState(t) {
      const r = commentaryRole(t, me());
      if (air.on && (!r.commentator || t.id !== air.tid)) offAir(false);
      else if (air.on && r.hostId !== air.host) {             // another Stream Tech took over: reconnect there
        if (air.host) rtc(air.host, 'bye', {});
        air.host = r.hostId;
        if (air.host) connectAir(); else { closePc(air.pc); air.pc = null; }
      }
      if (host.key && (!r.host || t.id !== host.tid)) hostStop();
      if (r.host && !host.key && !host.asked) { host.asked = true; send({ t: 'tn.voice', id: t.id, on: true }); }   // after a reload: a new key
      if (r.tech && S.bridge?.live && !host.obs) S.bridge.send({ t: 'obs-get' });
      render();
    },
    onVoiceKey(m) {
      const t = S.tn;
      if (!t || m.id !== t.id) return;
      host.key = m.key; host.tid = m.id; host.asked = true;
      S.bridge?.send?.({ t: 'voice-host', on: true, me: me(), key: m.key, rendezvous: srvRendezvous() });
      hostStart().then(render);
    },
    onRtc(m) {
      const t = S.tn; if (!t || m.id !== t.id) return;
      if (m.kind === 'offer') return void onOffer(m.from, m.body).catch(e => console.warn('commentary offer', e));
      const v = host.voices.get(m.from);
      if (v && host.key) {                                    // a commentator -> this receiving launcher
        if (m.kind === 'ice' && m.body?.c) { if (v.pc?.remoteDescription) v.pc.addIceCandidate(m.body.c).catch(() => {}); else v.ice.push(m.body.c); }
        if (m.kind === 'bye') dropVoice(m.from);
        return;
      }
      if (air.on && m.from === air.host && air.pc) {          // the receiving launcher -> this commentator
        const pc = air.pc;
        if (m.kind === 'answer' && typeof m.body?.sdp === 'string') pc.setRemoteDescription({ type: 'answer', sdp: m.body.sdp })
          .then(() => { for (const c of air.ice.splice(0)) pc.addIceCandidate(c).catch(() => {}); }).catch(() => {});
        if (m.kind === 'ice' && m.body?.c) { if (pc.remoteDescription) pc.addIceCandidate(m.body.c).catch(() => {}); else air.ice.push(m.body.c); }
        if (m.kind === 'bye') { closePc(air.pc); air.pc = null; render(); }
      }
    },
    onObsStatus(m) { host.obs = m; render(); },
    onSpecFrame, onSpecAu, watchStart, watchStop, render, listMics,
    /** Leaving the tournament / logging out. */
    stop() { offAir(); if (host.key) { const t = S.tn; if (t) send({ t: 'tn.voice', id: t.id, on: false }); hostStop(); } watchStop(); },
  };
}
