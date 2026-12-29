// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SOUND_DEFAULTS, PRESETS, normalizeSound, withPreset, withLevel, soundLine } from '../../ui/sound.js';
import { Agent } from '../src/agent.js';
import { writeSoundFile, readSoundState, SOUND_FILE, EARS_FILE, STATE_FILE } from '../src/sound.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'conventus-sound-'));
const ears = () => { const d = tmp(); fs.writeFileSync(path.join(d, 'irc_1002.mhr'), 'ears 1002'); fs.writeFileSync(path.join(d, 'irc_1005.mhr'), 'ears 1005'); return d; };

test('sound settings: missing or bad values fall back to the defaults', () => {
  for (const v of [undefined, null, 5, 'x', {}, { music: 'loud', delay: 'fast', spread: NaN, preset: 'nope', hrtf: 'yes', profile: 7 }]) assert.deepEqual(normalizeSound(v), SOUND_DEFAULTS);
  const s = normalizeSound({ music: 999, effects: -4, voices: 52, spread: 1000, distance: 101, delay: 'low', preset: 'custom' });
  assert.deepEqual([s.music, s.effects, s.voices, s.spread, s.distance, s.delay], [150, 0, 50, 200, 100, 'low'], 'limited, and to steps of 5');
});

test('sound settings: a profile is a name from the list, never a path; no 3D sound without one', () => {
  for (const p of ['../irc_1002', 'irc_1002.mhr', 'irc_10022', 'C:\\x', '', 'IRC_1002']) assert.equal(normalizeSound({ hrtf: true, profile: p }).profile, null, p);
  assert.equal(normalizeSound({ hrtf: true, profile: null }).hrtf, false);
  assert.deepEqual([normalizeSound({ hrtf: true, profile: 'irc_1002' }).hrtf, normalizeSound({ hrtf: false, profile: 'irc_1002' }).profile], [true, 'irc_1002']);
});

test('a preset sets exactly its four levels; moving one level makes it Custom', () => {
  const mine = normalizeSound({ delay: 'lowest', hrtf: true, profile: 'irc_1005', spread: 80, distance: 10 });
  const c = withPreset(mine, 'competitive');
  assert.deepEqual([c.music, c.effects, c.voices, c.announcer, c.preset], [50, 120, 110, 80, 'competitive']);
  for (const k of ['delay', 'hrtf', 'profile', 'spread', 'distance']) assert.equal(c[k], mine[k], k);
  const m = withLevel(c, 'music', 70); assert.deepEqual([m.music, m.effects, m.preset], [70, 120, 'custom']);
  assert.equal(withPreset(m, 'custom').music, 70, 'Custom keeps the levels');
  assert.deepEqual(Object.keys(PRESETS), ['game', 'competitive', 'music']);
  assert.equal(normalizeSound({ preset: 'competitive', music: 95 }).preset, 'custom', 'a preset whose levels do not match is Custom');
});

test('the line for the DLL', () => {
  assert.equal(soundLine(SOUND_DEFAULTS), 'delay=0 hrtf=0 spread=100 distance=30 music=100 effects=100 voices=100 announcer=100 profile=0');
  assert.equal(soundLine({ ...withPreset(SOUND_DEFAULTS, 'music'), delay: 'low', hrtf: true, profile: 'irc_1002' }), 'delay=33 hrtf=1 spread=100 distance=30 music=130 effects=85 voices=100 announcer=100 profile=1002');
});

test('the bridge puts the profile in place before the line changes, and leaves no half-written files', () => {
  const mod = tmp(), dir = ears(), order = [], rename = fs.renameSync;
  fs.renameSync = (a, b) => { order.push(path.basename(b)); return rename(a, b); };
  try { writeSoundFile(mod, dir, { delay: 'low', hrtf: true, profile: 'irc_1002' }); } finally { fs.renameSync = rename; }
  assert.deepEqual(order, [EARS_FILE, SOUND_FILE]);
  assert.equal(fs.readFileSync(path.join(mod, EARS_FILE), 'utf8'), 'ears 1002');
  assert.match(fs.readFileSync(path.join(mod, SOUND_FILE), 'utf8'), /^delay=33 hrtf=1 .* profile=1002\n$/);
  assert.match(writeSoundFile(mod, dir, { hrtf: true, profile: 'irc_1005' }), /profile=1005$/);
  assert.equal(fs.readFileSync(path.join(mod, EARS_FILE), 'utf8'), 'ears 1005');
  assert.deepEqual(fs.readdirSync(mod).sort(), [EARS_FILE, SOUND_FILE].sort());
});

test('a profile that is not there: 3D sound is written as off', () => {
  const mod = tmp();
  assert.match(writeSoundFile(mod, ears(), { hrtf: true, profile: 'irc_1059', music: 80 }), /hrtf=0 .*music=80 .*profile=0$/);
  assert.equal(fs.existsSync(path.join(mod, EARS_FILE)), false);
});

test('what the DLL answers', () => {
  const mod = tmp(); assert.equal(readSoundState(mod), null);
  const w = t => fs.writeFileSync(path.join(mod, STATE_FILE), t);
  w('state=ok delay=33 slower=0\n'); assert.deepEqual(readSoundState(mod), { state: 'ok', delay: 33, slower: false });
  w('state=surround delay=67 slower=1\n'); assert.deepEqual(readSoundState(mod), { state: 'surround', delay: 67, slower: true });
  for (const st of ['off', 'unsupported', 'noprofile']) { w(`state=${st} delay=67 slower=0\n`); assert.equal(readSoundState(mod).state, st); }
  w('state=evil delay=1'); assert.equal(readSoundState(mod), null); w(''); assert.equal(readSoundState(mod), null);
});

test('the bridge: settings from the launcher reach the file; the DLL\'s answer reaches the launcher once per change', () => {
  const mod = tmp(), ui = tmp(), sent = [], log = []; fs.mkdirSync(path.join(ui, 'ears')); fs.writeFileSync(path.join(ui, 'ears', 'irc_1002.mhr'), 'e');
  const a = { modDir: mod, uiDir: ui, log: x => log.push(x), toUi: m => sent.push(m) }, P = Agent.prototype;
  P.setSound.call(a, { hrtf: true, profile: 'irc_1002', delay: 'low' }); P.setSound.call(a, { hrtf: true, profile: 'irc_1002', delay: 'low' });
  assert.match(fs.readFileSync(path.join(mod, SOUND_FILE), 'utf8'), /^delay=33 hrtf=1 /); assert.equal(log.length, 1, 'one log line per change');
  P.setSound.call(a, 'nonsense'); assert.match(fs.readFileSync(path.join(mod, SOUND_FILE), 'utf8'), /^delay=0 hrtf=0 /);
  P.pollSoundState.call(a); assert.equal(sent.length, 0);
  fs.writeFileSync(path.join(mod, STATE_FILE), 'state=surround delay=33 slower=0\n'); P.pollSoundState.call(a); P.pollSoundState.call(a);
  assert.deepEqual(sent, [{ t: 'sound-state', state: 'surround', delay: 33, slower: false }]);
  P.setSound.call({ ...a, modDir: path.join(mod, 'gone') }, {}); assert.match(log.at(-1), /could not write the sound file/);
});
