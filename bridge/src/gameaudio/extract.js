// SPDX-License-Identifier: MIT
// The launcher's menu music and interface sounds, made on this PC from the player's own SOULCALIBUR VI files: the game's main menu cue
// (CriWare HCA in Sound/_resource/BGM/BGM.acb) decoded to a WAV with its loop points. As with the art cache, the pak
// key (and the decoder's IMDCT window) are read from the game's exe each time, kept in memory only and never written.
// Nothing here is uploaded or shipped.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { openPak, pakIndexHead } from '../gameart/pak.js';
import { findKey, artStamp } from '../gameart/extract.js';
import { parseAcb } from './acb.js';
import { ROSTER } from '../../../server/src/roster.js';
import { decodeHca, findHcaWindow, encodeWav } from './hca.js';

const EXE = path.join('Binaries', 'Win64', 'SoulcaliburVI.exe');
const PAKS = path.join('Content', 'Paks');
const BGM = /\/Content\/Sound\/_resource\/BGM\/BGM\.acb$/i;
const SYSTEM = /\/Content\/Sound\/_resource\/SE\/System\/System\.acb$/i;
const STAGE = /\/BG_CMN\.acb$/i;                          // footsteps on grass, left and right, for the ear test (ui/eartest.js)
const STEP_CUES = ['Grass_2_Leather_Walk_L', 'Grass_2_Leather_Walk_R'];
const VOICE = /\/CMN_Voice\/VO_CMN\.acb$/i;                // the announcer, for the VS screen before a match
// the fighters' recordings are named by the game's fighter codes: roster gameId -> code (sc6probe_charcodes.txt, 2026-12-26)
const NAME_CODES = { 0: '001', 1: '002', 2: '003', 3: '004', 4: '005', 5: '006', 6: '007', 7: '00B', 8: '00C', 9: '00D', 10: '00F', 11: '011', 12: '012', 13: '014', 14: '015', 15: '016', 16: '023', 17: '024',
  19: '062', 20: '064', 21: '065', 22: '066', 26: '013', 28: '060', 29: '017', 30: '030', 31: '028', 32: '061', 33: '022', 34: '009' };
const TITLE_CUES = ['NAR_TITLE_02', 'NAR_TITLE_12'];        // "Soul Calibur VI", "The legend will never die": the title screen, in this order
const BYE_VOICE = /\/US\/Story_Voice\/Dramatic_Voice\/E_VO_SV_030_080\.acb$/i, BYE_CUE = 'CHR_030_080_D_20_V064';   // the closing screen's line
const MENU_CUE = /(^|_)Main_Menu$/;
// the launcher's tracks for owners of the DLC they came with (dlc.js musicTrack), and the closing screen's from
// the same DLC. Each file is one cue with two recordings; the launcher plays the first
const DLC_TRACKS = { soulCalibur2: { file: '405_Gallery_BGM_SoulCalibur2', exit: '410_Gallery_BGM_SoulCalibur2' }, soulEdge: { file: '309_Gallery_BGM_SoulEdge' } };
// the launcher's interface sounds: the game's own menu sound effects (cue names in System.acb)
export const SFX_CUES = { move: 'Menu_General_Select_V', decide: 'Menu_General_Decide', cancel: 'Menu_General_Cancel',
  tab: 'Menu_CHR_Select_H', tick: 'Menu_CharaSelect_TimeCount' };
/** Cache stamp: the game files' stamp plus this cache's layout version (v2: + sound effects, v4: + footsteps, v5: + the announcer, v6: + the game's title, v7: + the closing music and line). */
export const musicStamp = (gameDir, track = 'main') => artStamp(gameDir) + '|v7' + (track === 'main' ? '' : '|' + track);

/** A recording's loop in seconds (all of it when it has none). */
const loopOf = r => ({ loopStart: r.loop ? r.loop.start / r.sampleRate : 0, loopEnd: r.loop ? r.loop.end / r.sampleRate : r.pcm.length / r.channels / r.sampleRate });

/** Decodes the menu music (track 'main': the game's main menu theme, or one of DLC_TRACKS) into outDir/menu.wav and the menu sound effects into outDir/sfx/*.wav, + index.json
 *  ({ stamp, file, sampleRate, loopStart, loopEnd (s), exit: { file, loopStart, loopEnd } or null, sfx: { name: 'sfx/name.wav' }, sfxMissing: [names], steps: ['sfx/step0.wav', 'sfx/step1.wav'] or null,
 *  voice: { names: { fighterId: file }, stages: { stageCode: file }, title: [files], bye: file or null } }). */
export function extractMusic({ gameDir, outDir, track = 'main' }) {
  const paks = fs.readdirSync(path.join(gameDir, PAKS)).filter(f => /\.pak$/i.test(f)).sort().map(f => path.join(gameDir, PAKS, f));
  if (!paks.length) throw new Error('no pak files in ' + path.join(gameDir, PAKS));
  const exe = fs.readFileSync(path.join(gameDir, EXE));
  let head = null;
  for (const p of paks) { try { head = pakIndexHead(p); break; } catch {} }
  const key = head && findKey(exe, head);
  if (!key) throw new Error('pak key not found in the game exe');
  const file = name => new RegExp(`/${name}\\.acb$`, 'i');
  const found = { bgm: null, system: null, stage: null, voice: null, bye: null }, dlc = DLC_TRACKS[track], bgm = dlc ? file(dlc.file) : BGM;
  if (dlc?.exit) found.exit = null;
  try {
    for (const p of [...paks].reverse()) {                // a later (patch) pak wins
      let pk; try { pk = openPak(p, key); } catch { continue; }
      try {
        for (const [k, re] of [['bgm', bgm], ['system', SYSTEM], ['stage', STAGE], ['voice', VOICE], ['bye', BYE_VOICE], ...(dlc?.exit ? [['exit', file(dlc.exit)]] : [])]) {
          if (found[k]) continue;
          const name = [...pk.entries.keys()].find(n => re.test(n)); if (name) found[k] = pk.read(name);
        }
      } finally { pk.close(); }
      if (Object.values(found).every(Boolean)) break;
    }
  } finally { key.fill(0); }
  if (!found.bgm) throw new Error(`the game files have no ${dlc?.file ?? 'BGM'}.acb`);
  const cue = [...parseAcb(found.bgm).cues].find(([name]) => dlc || MENU_CUE.test(name));
  const wave = cue?.[1].find(w => w.data && w.encodeType === 2);      // the cue's first recording (HCA)
  if (!wave) throw new Error('no main menu music in BGM.acb');
  const window = findHcaWindow(exe);
  if (!window) throw new Error('the HCA decoder tables were not found in the game exe');
  const r = decodeHca(wave.data, { window });
  fs.mkdirSync(path.join(outDir, 'sfx'), { recursive: true });
  fs.writeFileSync(path.join(outDir, 'menu.wav'), encodeWav(r));
  let exit = null;                                       // the closing screen's music; without it the menu track plays on
  try {
    const w = [...parseAcb(found.exit).cues.values()][0].find(x => x.data && x.encodeType === 2), e = decodeHca(w.data, { window });
    fs.writeFileSync(path.join(outDir, 'exit.wav'), encodeWav(e)); exit = { file: 'exit.wav', ...loopOf(e) };
  } catch {}
  // sound effects: one that is missing or can't be decoded only loses that sound (the launcher synthesizes it)
  const sfx = {}, sfxMissing = [];
  let cues = new Map(); try { if (found.system) cues = parseAcb(found.system).cues; } catch {}
  for (const [name, cueName] of Object.entries(SFX_CUES)) {
    try {
      const w = cues.get(cueName)?.find(x => x.data && x.encodeType === 2);
      if (!w) throw new Error('missing');
      fs.writeFileSync(path.join(outDir, 'sfx', name + '.wav'), encodeWav(decodeHca(w.data, { window })));
      sfx[name] = `sfx/${name}.wav`;
    } catch { sfxMissing.push(name); }
  }
  let steps = null;
  try {
    const stage = parseAcb(found.stage).cues;
    steps = STEP_CUES.map((c, i) => { const w = stage.get(c)?.find(x => x.data && x.encodeType === 2), f = `sfx/step${i}.wav`; fs.writeFileSync(path.join(outDir, f), encodeWav(decodeHca(w.data, { window }))); return f; });
  } catch {}                                             // the launcher makes them itself
  // the announcer: every recording that is there and can be read; the VS screen leaves the others out
  const voice = { names: {}, stages: {}, title: [], bye: null };
  try {
    const said = found.voice ? parseAcb(found.voice).cues : new Map(), byCode = new Map(ROSTER.filter(r => NAME_CODES[r.gameId]).map(r => [NAME_CODES[r.gameId], r.id]));
    fs.mkdirSync(path.join(outDir, 'voice'), { recursive: true });
    TITLE_CUES.forEach((cueName, i) => {
      const w = said.get(cueName)?.find(x => x.data && x.encodeType === 2), file = `voice/title${i}.wav`;
      if (w) try { fs.writeFileSync(path.join(outDir, file), encodeWav(decodeHca(w.data, { window }))); voice.title.push(file); } catch {}
    });
    for (const [cueName, waves] of said) {
      const [, what, code] = /^NAR_(CHANAME|STAGEINTRO)_([0-9A-F]{3})$/.exec(cueName) ?? [];
      const w = waves.find(x => x.data && x.encodeType === 2), name = what === 'CHANAME';
      // the stage number as in its code; 1xx = the stage's other version (106 = STG006_R)
      const id = name ? byCode.get(code) : code && `STG0${code.slice(1)}${code[0] === '1' ? '_R' : ''}`;
      if (!w || !id) continue;
      const file = `voice/${name ? 'name' : 'stage'}_${code}.wav`;
      try { fs.writeFileSync(path.join(outDir, file), encodeWav(decodeHca(w.data, { window }))); voice[name ? 'names' : 'stages'][id] = file; } catch {}
    }
  } catch {}
  try {
    const w = parseAcb(found.bye).cues.get(BYE_CUE).find(x => x.data && x.encodeType === 2);
    fs.mkdirSync(path.join(outDir, 'voice'), { recursive: true }); fs.writeFileSync(path.join(outDir, 'voice', 'bye.wav'), encodeWav(decodeHca(w.data, { window }))); voice.bye = 'voice/bye.wav';
  } catch {}
  const manifest = { stamp: musicStamp(gameDir, track), file: 'menu.wav', cue: cue[0], sampleRate: r.sampleRate, ...loopOf(r), exit,
    sfx, sfxMissing, steps, voice };
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(manifest, null, 1));
  return manifest;
}

/** extractMusic on a worker thread, so the bridge keeps serving while it decodes (a few seconds). */
export function extractMusicAsync(opts) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { workerData: opts });
    w.once('message', m => (m.error ? reject(new Error(m.error)) : resolve(m.manifest)));
    w.once('error', reject);
    w.once('exit', code => { if (code) reject(new Error('music worker exited with code ' + code)); });
  });
}
