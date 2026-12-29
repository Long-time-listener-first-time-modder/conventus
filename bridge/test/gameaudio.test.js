// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeUtf, makeAfs2, makeHcaHeader, makeHcaFrame } from './helpers/gameaudio-fixtures.js';
import { parseUtf } from '../src/gameaudio/utf.js';
import { parseAfs2 } from '../src/gameaudio/afs2.js';
import { parseAcb } from '../src/gameaudio/acb.js';
import { crc16, parseHcaHeader, decodeHca, imdct, findHcaWindow, encodeWav } from '../src/gameaudio/hca.js';

// a power-complementary test window in the stored form (second half negative); the game's own comes from its exe
const WIN = Float64Array.from({ length: 128 }, (_, i) => (i < 64 ? 1 : -1) * Math.sin(Math.PI * (i + 0.5) / 256));
const gain = (sf, maxv) => Math.sqrt(128) * 2 ** ((53 / 128) * (sf - 63)) * (2 / (2 * maxv + 1));

test('parseUtf reads per-row, constant and zero columns of every type', () => {
  const blob = Buffer.from([1, 2, 3]);
  const t = parseUtf(makeUtf('Things', [
    { name: 'A', type: 'u8' }, { name: 'B', type: 's16' }, { name: 'C', type: 'u32', storage: 'const', value: 77 },
    { name: 'D', type: 'str' }, { name: 'E', type: 'data' }, { name: 'F', type: 'f32' }, { name: 'G', type: 'u16', storage: 'zero' },
  ], [{ A: 5, B: -3, D: 'hello', E: blob, F: 1.5 }, { A: 255, B: 300, D: 'x', E: Buffer.alloc(0), F: -2 }]));
  assert.equal(t.name, 'Things');
  assert.equal(t.rows.length, 2);
  assert.deepEqual({ ...t.rows[0], E: [...t.rows[0].E] }, { A: 5, B: -3, C: 77, D: 'hello', E: [1, 2, 3], F: 1.5, G: 0 });
  assert.equal(t.rows[1].A, 255); assert.equal(t.rows[1].B, 300); assert.equal(t.rows[1].D, 'x'); assert.equal(t.rows[1].E.length, 0);
  assert.throws(() => parseUtf(Buffer.from('nope, not a table at all.......')), /not an @UTF/);
});

test('parseAfs2 maps ids to their aligned files', () => {
  const a = Buffer.from('first file'), b = Buffer.alloc(70, 9);
  const files = parseAfs2(makeAfs2([[3, a], [10, b]], 32));
  assert.deepEqual([...files.keys()], [3, 10]);
  assert.deepEqual(files.get(3), a); assert.deepEqual(files.get(10), b);
  assert.throws(() => parseAfs2(Buffer.alloc(20)), /not an AFS2/);
});

test('parseAcb follows cue -> sequence -> track -> note-on -> synth -> waveform to the AWB data', () => {
  const u16s = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b; };
  const noteOn = (type, index) => { const b = Buffer.alloc(7); b.writeUInt16BE(2000); b[2] = 4; b.writeUInt16BE(type, 3); b.writeUInt16BE(index, 5); return b; };
  const wav0 = Buffer.from('wave zero'), wav1 = Buffer.from('wave one'), wav2 = Buffer.from('wave two');
  const acb = makeUtf('Header', [
    { name: 'CueNameTable', type: 'data' }, { name: 'CueTable', type: 'data' }, { name: 'SequenceTable', type: 'data' },
    { name: 'TrackTable', type: 'data' }, { name: 'TrackEventTable', type: 'data' }, { name: 'SynthTable', type: 'data' },
    { name: 'WaveformTable', type: 'data' }, { name: 'AwbFile', type: 'data' },
  ], [{
    CueNameTable: makeUtf('CueName', [{ name: 'CueName', type: 'str' }, { name: 'CueIndex', type: 'u16' }], [{ CueName: '001_Menu', CueIndex: 1 }, { CueName: 'Jingle', CueIndex: 0 }]),
    CueTable: makeUtf('Cue', [{ name: 'ReferenceType', type: 'u8' }, { name: 'ReferenceIndex', type: 'u16' }], [{ ReferenceType: 1, ReferenceIndex: 2 }, { ReferenceType: 3, ReferenceIndex: 0 }]),
    SequenceTable: makeUtf('Sequence', [{ name: 'NumTracks', type: 'u16' }, { name: 'TrackIndex', type: 'data' }], [{ NumTracks: 2, TrackIndex: u16s(0, 1) }]),
    TrackTable: makeUtf('Track', [{ name: 'EventIndex', type: 'u16' }], [{ EventIndex: 0 }, { EventIndex: 1 }]),
    TrackEventTable: makeUtf('TrackEvent', [{ name: 'Command', type: 'data' }], [{ Command: Buffer.concat([noteOn(2, 0), Buffer.from([0, 0, 0])]) }, { Command: noteOn(2, 1) }]),
    SynthTable: makeUtf('Synth', [{ name: 'ReferenceItems', type: 'data' }], [{ ReferenceItems: u16s(1, 0) }, { ReferenceItems: u16s(1, 1) }]),
    WaveformTable: makeUtf('Waveform', [{ name: 'EncodeType', type: 'u8' }, { name: 'Streaming', type: 'u8' }, { name: 'MemoryAwbId', type: 'u16' }],
      [{ EncodeType: 2, Streaming: 0, MemoryAwbId: 5 }, { EncodeType: 2, Streaming: 0, MemoryAwbId: 6 }, { EncodeType: 2, Streaming: 0, MemoryAwbId: 7 }]),
    AwbFile: makeAfs2([[5, wav0], [6, wav1], [7, wav2]]),
  }]);
  const { cues } = parseAcb(acb);
  const menu = cues.get('001_Menu');
  assert.deepEqual(menu.map(w => [w.index, w.awbId, w.encodeType, w.data.toString()]), [[0, 5, 2, 'wave zero'], [1, 6, 2, 'wave one']]);
  assert.deepEqual(cues.get('Jingle').map(w => w.data.toString()), ['wave two']);
});

test('crc16 is CRC-16 poly 0x8005 init 0 (check value 0xFEE8)', () => {
  assert.equal(crc16(Buffer.from('123456789')), 0xFEE8);
});

const HDR = { channels: 1, rate: 48000, frames: 2, frameSize: 512, minRes: 1, maxRes: 15, loop: { start: 1, end: 1, startDelay: 10, endPadding: 20 } };

test('parseHcaHeader reads fmt, comp, loop and ciph and checks the checksum', () => {
  const h = parseHcaHeader(makeHcaHeader({ ...HDR, delay: 100, padding: 50, ciph: 56 }));
  assert.equal(h.version, 0x200); assert.equal(h.channels, 1); assert.equal(h.sampleRate, 48000); assert.equal(h.frames, 2);
  assert.equal(h.delay, 100); assert.equal(h.padding, 50); assert.equal(h.frameSize, 512); assert.equal(h.baseBands, 128);
  assert.equal(h.ciph, 56); assert.deepEqual(h.loop, { start: 1, end: 1, startDelay: 10, endPadding: 20 });
  const bad = makeHcaHeader(HDR); bad[12] ^= 1;
  assert.throws(() => parseHcaHeader(bad), /checksum/);
});

test('decodeHca refuses encrypted streams and damaged frames clearly', () => {
  const frame = makeHcaFrame({ channels: 1, frameSize: 512, sf: new Array(128).fill(0), code: () => [0, 0] });
  assert.throws(() => decodeHca(Buffer.concat([makeHcaHeader({ ...HDR, ciph: 56 }), frame, frame]), { window: WIN }), /encrypted HCA \(cipher type 56\)/);
  const bad = Buffer.from(frame); bad[40] ^= 0x10;
  assert.throws(() => decodeHca(Buffer.concat([makeHcaHeader(HDR), frame, bad]), { window: WIN }), /frame 1 is damaged/);
});

/** expected channel output for spectra per subframe, through the same IMDCT (tested on its own below) */
function expected(specs) {
  const prev = new Float64Array(128), out = [];
  for (const s of specs) out.push(...imdct(Float64Array.from(s), prev, WIN));
  return out;
}
const near = (got, want, tol, what) => { for (let i = 0; i < want.length; i++) if (Math.abs(got[i] - want[i]) > tol) assert.fail(`${what}: sample ${i} ${got[i]} != ${want[i]}`); };

test('decodeHca dequantizes sign-magnitude codes (resolution 8-15) with the scalefactor gain', () => {
  // noise level 0 -> every band with a scalefactor gets resolution 15 (12-bit codes, 11 for zero)
  const sf = new Array(128).fill(0); sf[3] = 40; sf[20] = 50;
  const vals = s => ({ 3: s + 1, 20: -(2 * s + 3) });
  const code = (s, i) => { if (!sf[i]) return [0, 0]; const v = vals(s)[i]; return v ? [(Math.abs(v) << 1) | (v < 0 ? 1 : 0), 12] : [0, 11]; };
  const fr = makeHcaFrame({ channels: 1, frameSize: 512, sf, code });
  const r = decodeHca(Buffer.concat([makeHcaHeader({ ...HDR, frames: 1, loop: null }), fr]), { window: WIN });
  assert.equal(r.pcm.length, 1024);
  const specs = Array.from({ length: 8 }, (_, s) => { const a = new Array(128).fill(0); a[3] = gain(40, 2047) * vals(s)[3]; a[20] = gain(50, 2047) * vals(s)[20]; return a; });
  near(Array.from(r.pcm, v => v / 32768), expected(specs), 2 / 32768, 'res 15');
});

test('decodeHca reads the short prefix codes of resolutions 1-7', () => {
  // noise level L: curve position = L + 1 - (5*sf >> 1); L 62, sf 2: 58 -> resolution 0 -> clamped to min 1
  // (codes 0 -> 0, 10 -> +1, 11 -> -1);
  // L 47, sf 2: pos 43 -> resolution 7 (codes 000 -> 0, 0010 -> +1, 0011 -> -1 ... 1111 -> -7)
  for (const [L, s, res, maxv, enc] of [
    [62, 2, 1, 1, v => (v === 0 ? [0, 1] : [v > 0 ? 2 : 3, 2])],
    [47, 2, 7, 7, v => (v === 0 ? [0, 3] : [(Math.abs(v) * 2 + (v < 0 ? 1 : 0)), 4])],
  ]) {
    const sf = new Array(128).fill(0); sf[5] = s; sf[6] = s;
    const pick = (sub, i) => (i === 5 ? [0, 1, -1, maxv, -maxv, 0, 1, -1][sub] : -[0, 1, -1, maxv, -maxv, 0, 1, -1][sub]);
    const fr = makeHcaFrame({ channels: 1, frameSize: 512, sf, noise: L, code: (sub, i) => (sf[i] ? enc(pick(sub, i)) : [0, 0]) });
    const r = decodeHca(Buffer.concat([makeHcaHeader({ ...HDR, frames: 1, loop: null }), fr]), { window: WIN });
    const specs = Array.from({ length: 8 }, (_, sub) => { const a = new Array(128).fill(0); a[5] = gain(s, maxv) * pick(sub, 5); a[6] = gain(s, maxv) * pick(sub, 6); return a; });
    near(Array.from(r.pcm, v => v / 32768), expected(specs), 2 / 32768, 'res ' + res);
  }
});

test('decodeHca trims the encoder delay/padding, interleaves channels and reports the loop in samples', () => {
  const sf = new Array(128).fill(0); sf[1] = 45;
  const fr = makeHcaFrame({ channels: 2, frameSize: 600, sf, code: (s, i) => (sf[i] ? [(s + 1) << 1, 12] : [0, 0]) });
  const r = decodeHca(Buffer.concat([makeHcaHeader({ ...HDR, channels: 2, frameSize: 600, frames: 2, delay: 100, padding: 10 }), fr, fr]), { window: WIN });
  assert.equal(r.channels, 2); assert.equal(r.sampleRate, 48000);
  assert.equal(r.pcm.length, (2048 - 110) * 2);
  for (let i = 0; i < r.pcm.length; i += 2) assert.equal(r.pcm[i], r.pcm[i + 1]);
  assert.deepEqual(r.loop, { start: 1024 + 10 - 100, end: 1024 + 1024 - 20 - 100 });
});

test('imdct with overlap-add reconstructs a signal from its MDCT (TDAC)', () => {
  const N = 128, C = (n, k) => Math.sqrt(2 / N) * Math.cos(Math.PI / N * (n + 0.5) * (k + 0.5));
  const full = n => Math.abs(n < 128 ? WIN[n] : WIN[255 - n]);
  const x = Array.from({ length: 128 * 8 }, (_, n) => Math.sin(n * 0.05) * 0.5 + Math.cos(n * 0.31) * 0.2);
  const pad = [...new Array(128).fill(0), ...x, ...new Array(256).fill(0)];
  const prev = new Float64Array(128), out = [];
  for (let b = 0; b + 256 <= pad.length; b += 128) {
    const z = Array.from({ length: 256 }, (_, n) => pad[b + n] * full(n)), v = new Array(128).fill(0);
    for (let i = 0; i < 64; i++) { v[i + 64] += z[i]; v[127 - i] -= z[i + 64]; v[63 - i] -= z[i + 128]; v[i] -= z[i + 192]; }
    const spec = Array.from({ length: N }, (_, k) => v.reduce((s, vv, n) => s + C(n, k) * vv, 0));
    out.push(...imdct(Float64Array.from(spec), prev, WIN));
  }
  near(out.slice(128, 128 + x.length), x, 1e-9, 'TDAC');
});

test('findHcaWindow finds the stored window near the resolution table, else null', () => {
  const exe = Buffer.alloc(0x3000, 0x55);
  WIN.forEach((v, i) => exe.writeFloatLE(v, 0x1000 + i * 4));
  [0, 2 / 3, 2 / 5, 2 / 7].forEach((v, i) => exe.writeFloatLE(v, 0x1400 + i * 4));
  const w = findHcaWindow(exe);
  assert.ok(w); assert.equal(w.length, 128); assert.ok(Math.abs(w[5] - WIN[5]) < 1e-7 && Math.abs(w[100] - WIN[100]) < 1e-7);
  assert.equal(findHcaWindow(Buffer.alloc(0x3000, 0x55)), null);
});

test('encodeWav writes a 16-bit PCM RIFF header', () => {
  const w = encodeWav({ sampleRate: 48000, channels: 2, pcm: Int16Array.from([1, -1, 2, -2]) });
  assert.equal(w.toString('latin1', 0, 4), 'RIFF'); assert.equal(w.toString('latin1', 8, 16), 'WAVEfmt ');
  assert.equal(w.readUInt16LE(22), 2); assert.equal(w.readUInt32LE(24), 48000); assert.equal(w.readUInt16LE(34), 16);
  assert.equal(w.readUInt32LE(40), 8); assert.equal(w.readInt16LE(46), -1);
});

test('extractMusic decodes the main menu cue from a (synthetic) game install into menu.wav + loop points', async () => {
  const fs = (await import('node:fs')).default, os = (await import('node:os')).default, path = (await import('node:path')).default, crypto = (await import('node:crypto')).default;
  const { makePak } = await import('./helpers/gameart-fixtures.js');
  const { extractMusic, extractMusicAsync, musicStamp } = await import('../src/gameaudio/extract.js');
  const KEY = crypto.createHash('sha256').update('music key').digest();
  const sf = new Array(128).fill(0); sf[2] = 45;
  const fr = makeHcaFrame({ channels: 2, frameSize: 600, sf, code: (s, i) => (sf[i] ? [(s + 1) << 1, 12] : [0, 0]) });
  const hca = Buffer.concat([makeHcaHeader({ ...HDR, channels: 2, frameSize: 600, frames: 3, loop: { start: 1, end: 2 } }), fr, fr, fr]);
  const u16s = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b; };
  const acb = makeUtf('Header', [{ name: 'CueNameTable', type: 'data' }, { name: 'CueTable', type: 'data' }, { name: 'SynthTable', type: 'data' }, { name: 'WaveformTable', type: 'data' }, { name: 'AwbFile', type: 'data' }], [{
    CueNameTable: makeUtf('CueName', [{ name: 'CueName', type: 'str' }, { name: 'CueIndex', type: 'u16' }], [{ CueName: '000_Title', CueIndex: 0 }, { CueName: '001_Main_Menu', CueIndex: 1 }]),
    CueTable: makeUtf('Cue', [{ name: 'ReferenceType', type: 'u8' }, { name: 'ReferenceIndex', type: 'u16' }], [{ ReferenceType: 1, ReferenceIndex: 0 }, { ReferenceType: 2, ReferenceIndex: 0 }]),
    SynthTable: makeUtf('Synth', [{ name: 'ReferenceItems', type: 'data' }], [{ ReferenceItems: u16s(1, 1) }]),
    WaveformTable: makeUtf('Waveform', [{ name: 'EncodeType', type: 'u8' }, { name: 'MemoryAwbId', type: 'u16' }], [{ EncodeType: 2, MemoryAwbId: 0 }, { EncodeType: 2, MemoryAwbId: 1 }]),
    AwbFile: makeAfs2([[0, Buffer.from('not this one')], [1, hca]]),
  }]);
  const gameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6music-'));
  fs.mkdirSync(path.join(gameDir, 'Content', 'Paks'), { recursive: true }); fs.mkdirSync(path.join(gameDir, 'Binaries', 'Win64'), { recursive: true });
  const sys = makeUtf('Header', [{ name: 'CueNameTable', type: 'data' }, { name: 'CueTable', type: 'data' }, { name: 'WaveformTable', type: 'data' }, { name: 'AwbFile', type: 'data' }], [{
    CueNameTable: makeUtf('CueName', [{ name: 'CueName', type: 'str' }, { name: 'CueIndex', type: 'u16' }], [{ CueName: 'Menu_General_Select_V', CueIndex: 0 }, { CueName: 'Menu_General_Decide', CueIndex: 1 }]),
    CueTable: makeUtf('Cue', [{ name: 'ReferenceType', type: 'u8' }, { name: 'ReferenceIndex', type: 'u16' }], [{ ReferenceType: 1, ReferenceIndex: 0 }, { ReferenceType: 1, ReferenceIndex: 1 }]),
    WaveformTable: makeUtf('Waveform', [{ name: 'EncodeType', type: 'u8' }, { name: 'MemoryAwbId', type: 'u16' }], [{ EncodeType: 2, MemoryAwbId: 0 }, { EncodeType: 2, MemoryAwbId: 1 }]),
    AwbFile: makeAfs2([[0, hca], [1, Buffer.from('damaged, not HCA')]]),
  }]);
  const stage = makeUtf('Header', [{ name: 'CueNameTable', type: 'data' }, { name: 'CueTable', type: 'data' }, { name: 'WaveformTable', type: 'data' }, { name: 'AwbFile', type: 'data' }], [{
    CueNameTable: makeUtf('CueName', [{ name: 'CueName', type: 'str' }, { name: 'CueIndex', type: 'u16' }], [{ CueName: 'Grass_2_Leather_Walk_L', CueIndex: 0 }, { CueName: 'Grass_2_Leather_Walk_R', CueIndex: 0 }]),
    CueTable: makeUtf('Cue', [{ name: 'ReferenceType', type: 'u8' }, { name: 'ReferenceIndex', type: 'u16' }], [{ ReferenceType: 1, ReferenceIndex: 0 }]),
    WaveformTable: makeUtf('Waveform', [{ name: 'EncodeType', type: 'u8' }, { name: 'MemoryAwbId', type: 'u16' }], [{ EncodeType: 2, MemoryAwbId: 0 }]),
    AwbFile: makeAfs2([[0, hca]]),
  }]);
  // the announcer: Mitsurugi (001), Inferno (013, damaged), a stage and a mirrored stage, the game's title
  const VO = ['NAR_CHANAME_001', 'NAR_CHANAME_013', 'NAR_STAGEINTRO_003', 'NAR_STAGEINTRO_106', 'NAR_STAGEINTRO_13', 'NAR_TITLE_02', 'NAR_TITLE_12'];
  const voiceFile = VO => makeUtf('Header', [{ name: 'CueNameTable', type: 'data' }, { name: 'CueTable', type: 'data' }, { name: 'WaveformTable', type: 'data' }, { name: 'AwbFile', type: 'data' }], [{
    CueNameTable: makeUtf('CueName', [{ name: 'CueName', type: 'str' }, { name: 'CueIndex', type: 'u16' }], VO.map((CueName, i) => ({ CueName, CueIndex: i === 1 ? 1 : 0 }))),
    CueTable: makeUtf('Cue', [{ name: 'ReferenceType', type: 'u8' }, { name: 'ReferenceIndex', type: 'u16' }], [{ ReferenceType: 1, ReferenceIndex: 0 }, { ReferenceType: 1, ReferenceIndex: 1 }]),
    WaveformTable: makeUtf('Waveform', [{ name: 'EncodeType', type: 'u8' }, { name: 'MemoryAwbId', type: 'u16' }], [{ EncodeType: 2, MemoryAwbId: 0 }, { EncodeType: 2, MemoryAwbId: 1 }]),
    AwbFile: makeAfs2([[0, hca], [1, Buffer.from('damaged, not HCA')]]),
  }]);
  const voice = voiceFile(VO), byeLine = voiceFile(['CHR_030_080_D_10_V030', 'x', 'CHR_030_080_D_20_V064']);
  // the Soul Edge track: a cue with two recordings, the first is the launcher's (the second has another loop here)
  const hca2 = Buffer.concat([makeHcaHeader({ ...HDR, channels: 2, frameSize: 600, frames: 3, loop: { start: 0, end: 1 } }), fr, fr, fr]);
  const se = makeUtf('Header', [{ name: 'CueNameTable', type: 'data' }, { name: 'CueTable', type: 'data' }, { name: 'SynthTable', type: 'data' }, { name: 'WaveformTable', type: 'data' }, { name: 'AwbFile', type: 'data' }], [{
    CueNameTable: makeUtf('CueName', [{ name: 'CueName', type: 'str' }, { name: 'CueIndex', type: 'u16' }], [{ CueName: '309_Gallery_BGM_SoulEdge', CueIndex: 0 }]),
    CueTable: makeUtf('Cue', [{ name: 'ReferenceType', type: 'u8' }, { name: 'ReferenceIndex', type: 'u16' }], [{ ReferenceType: 2, ReferenceIndex: 0 }]),
    SynthTable: makeUtf('Synth', [{ name: 'ReferenceItems', type: 'data' }], [{ ReferenceItems: u16s(1, 0, 1, 1) }]),
    WaveformTable: makeUtf('Waveform', [{ name: 'EncodeType', type: 'u8' }, { name: 'MemoryAwbId', type: 'u16' }], [{ EncodeType: 2, MemoryAwbId: 0 }, { EncodeType: 2, MemoryAwbId: 1 }]),
    AwbFile: makeAfs2([[0, hca], [1, hca2]]),
  }]);
  // the SoulCalibur 2 tracks: the launcher's, and the closing screen's (named like the Soul Edge one)
  const sc2 = Buffer.from(se.toString('latin1').replaceAll('309_Gallery_BGM_SoulEdge', '405_Gallery_BGM_SoulCali'), 'latin1');
  makePak(path.join(gameDir, 'Content', 'Paks', 'pakchunk0-WindowsNoEditor.pak'), { 'SoulcaliburVI/Content/DLC/05/Sound/_resource/BGM/BGM_DLC_SC2/405_Gallery_BGM_SoulCalibur2.acb': { data: sc2, zlib: true }, 'SoulcaliburVI/Content/DLC/05/Sound/_resource/BGM/BGM_DLC_SC2/410_Gallery_BGM_SoulCalibur2.acb': { data: sc2, zlib: true }, 'SoulcaliburVI/Content/DLC/03/Sound/_resource/BGM/BGM_DLC_SE/309_Gallery_BGM_SoulEdge.acb': { data: se, zlib: true }, 'SoulcaliburVI/Content/Sound/_resource/BGM/BGM.acb': { data: acb, zlib: true },
    'SoulcaliburVI/Content/Sound/_resource/SE/System/System.acb': sys, 'SoulcaliburVI/Content/Sound/_resource/SE/BG/BG_CMN.acb': stage, 'SoulcaliburVI/Content/Sound/_resource/Voice/CMN_Voice/VO_CMN.acb': voice, 'SoulcaliburVI/Content/DLC/04/Sound/_resource/Voice/US/Story_Voice/Dramatic_Voice/E_VO_SV_030_080.acb': byeLine }, KEY);
  const tables = Buffer.alloc(0x600, 0x55);
  WIN.forEach((v, i) => tables.writeFloatLE(v, 0x100 + i * 4)); [0, 2 / 3, 2 / 5, 2 / 7].forEach((v, i) => tables.writeFloatLE(v, 0x400 + i * 4));
  fs.writeFileSync(path.join(gameDir, 'Binaries', 'Win64', 'SoulcaliburVI.exe'), Buffer.concat([crypto.randomBytes(3000), Buffer.from('\0' + KEY.toString('hex') + '\0', 'latin1'), tables]));
  const outDir = path.join(gameDir, 'out');
  const m = extractMusic({ gameDir, outDir });
  assert.equal(m.cue, '001_Main_Menu'); assert.equal(m.file, 'menu.wav'); assert.equal(m.sampleRate, 48000);
  assert.equal(m.loopStart, (1024 + 0) / 48000); assert.equal(m.loopEnd, (3072 - 0) / 48000);
  assert.deepEqual(m.sfx, { move: 'sfx/move.wav' });                       // decide is damaged, the rest missing: synthesized
  assert.deepEqual(m.sfxMissing, ['decide', 'cancel', 'tab', 'tick']);
  assert.equal(fs.readFileSync(path.join(outDir, 'sfx', 'move.wav')).readUInt32LE(40), 3072 * 2 * 2);
  assert.match(m.stamp, /\|v7$/);
  assert.deepEqual(m.voice, { names: { mitsurugi: 'voice/name_001.wav' }, stages: { STG003: 'voice/stage_003.wav', STG006_R: 'voice/stage_106.wav' }, title: ['voice/title0.wav', 'voice/title1.wav'], bye: 'voice/bye.wav' });   // a damaged one is left out
  assert.equal(fs.readFileSync(path.join(outDir, m.voice.stages.STG006_R)).readUInt32LE(40), 3072 * 2 * 2);
  for (const f of m.voice.title) assert.equal(fs.readFileSync(path.join(outDir, f)).readUInt32LE(40), 3072 * 2 * 2);
  assert.deepEqual(m.steps, ['sfx/step0.wav', 'sfx/step1.wav']); for (const f of m.steps) assert.equal(fs.readFileSync(path.join(outDir, f)).readUInt32LE(40), 3072 * 2 * 2);
  const wav = fs.readFileSync(path.join(outDir, 'menu.wav'));
  assert.equal(wav.readUInt32LE(40), 3072 * 2 * 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8')), m);
  assert.ok(!fs.readFileSync(path.join(outDir, 'index.json'), 'utf8').includes(KEY.toString('hex')));
  assert.deepEqual(await extractMusicAsync({ gameDir, outDir: path.join(gameDir, 'out2') }), m);
  const owner = extractMusic({ gameDir, outDir: path.join(gameDir, 'out3'), track: 'soulEdge' });
  assert.equal(owner.cue, '309_Gallery_BGM_SoulEdge'); assert.equal(owner.loopEnd, m.loopEnd, 'the first recording');
  assert.match(owner.stamp, /\|v7\|soulEdge$/); assert.equal(owner.stamp, musicStamp(gameDir, 'soulEdge')); assert.deepEqual(owner.sfx, m.sfx);
  const two = extractMusic({ gameDir, outDir: path.join(gameDir, 'out4'), track: 'soulCalibur2' });
  assert.match(two.cue, /^405_/); assert.equal(two.loopEnd, m.loopEnd, 'the first recording'); assert.deepEqual(two.exit, { file: 'exit.wav', loopStart: m.loopStart, loopEnd: m.loopEnd }); assert.equal(fs.readFileSync(path.join(gameDir, 'out4', 'exit.wav')).readUInt32LE(40), 3072 * 2 * 2); assert.equal(m.exit, null); assert.equal(two.stamp, musicStamp(gameDir, 'soulCalibur2')); assert.deepEqual(two.sfx, m.sfx);
  await assert.rejects(extractMusicAsync({ gameDir: path.join(gameDir, 'nope'), outDir }), /ENOENT/);
});
