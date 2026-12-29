// SPDX-License-Identifier: MIT
// Options > Advanced > Lighting > Fighter lighting per stage: the numbers, the file for the mod, the pictures and the screen's wiring.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { OWN, SUGGESTED, STAGE_CODES, STAGE_NAMES, normalizeStageLight, stageLightOf, withStageLight, picsOf, mixOf, mixLight } from '../../ui/stage-light.js';
const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

test('stage light: the game\'s own look is 100 / 100 and is never stored; numbers are kept in range', () => {
  assert.deepEqual(OWN, { fighters: 100, stage: 100 });
  const s = normalizeStageLight({ STG002: { fighters: 25, stage: 160 }, STG004: { fighters: 100, stage: 100 }, STG005: { fighters: -5, stage: 999 }, STG006: { fighters: 'x' }, nope: { fighters: 20, stage: 100 }, STG099: { fighters: 20 } });
  assert.deepEqual(s, { STG002: { fighters: 25, stage: 160 }, STG005: { fighters: 0, stage: 200 } });
  for (const bad of [null, undefined, [], 'x', 4]) assert.deepEqual(normalizeStageLight(bad), {});
  assert.deepEqual(stageLightOf(s, 'STG002'), { fighters: 25, stage: 160 }); assert.deepEqual(stageLightOf(s, 'STG001'), OWN);
  const t = withStageLight(s, 'STG002', { fighters: 100, stage: 100 });
  assert.deepEqual(t, { STG005: { fighters: 0, stage: 200 } }); assert.ok(s.STG002, 'the old one is not changed');
});
test('stage light: the stage\'s colour is a third value: only true counts, kept at 100 / 100 too, and part of every suggestion', () => {
  assert.deepEqual(normalizeStageLight({ STG002: { fighters: 100, stage: 100, tint: true }, STG005: { fighters: 100, stage: 100, tint: 'yes' }, STG006: { fighters: 50, stage: 100, tint: false } }),
    { STG002: { fighters: 100, stage: 100, tint: true }, STG006: { fighters: 50, stage: 100 } });
  for (const c of STAGE_CODES) assert.equal(SUGGESTED[c].tint, true, c);
  assert.equal(OWN.tint, undefined, 'the default stays the game\'s own lighting');
  assert.deepEqual(withStageLight({ STG002: SUGGESTED.STG002 }, 'STG002', OWN), {}, 'a reset takes the colour away too');
});
test('stage light: every stage has a suggestion and its pictures, together under 9 MB', () => {
  assert.equal(STAGE_CODES.length, 24); assert.deepEqual(Object.keys(STAGE_NAMES).sort(), [...STAGE_CODES].sort(), 'every stage has a name'); let bytes = 0;
  for (const c of STAGE_CODES) { const v = SUGGESTED[c]; assert.ok(v && v.fighters >= 0 && v.fighters <= 100 && v.stage >= 100 && v.stage <= 200, c);
    for (const p of Object.values(picsOf(c))) bytes += fs.statSync(new URL('../../ui/' + p, import.meta.url)).size; }
  assert.ok(bytes < 9e6, bytes + ' bytes');
});
test('stage light: the picture is mixed from the stage\'s own pictures and is one of them at the ends of the sliders', () => {
  assert.deepEqual(mixOf('STG002', { tint: false }), ['dark', 'own', 'sun'].map(k => `stage-light/STG002-${k}.webp`)); assert.deepEqual(mixOf('STG002', { tint: true }), ['dark', 'tint', 'sun'].map(k => `stage-light/STG002-${k}.webp`));
  assert.deepEqual(mixOf('STG004', { tint: true }), ['tint-dark', 'tint', 'tint-sun'].map(k => `stage-light/STG004-${k}.webp`)); assert.deepEqual(mixOf('STG004', { tint: false })[0], 'stage-light/STG004-dark.webp');
  const px = (...v) => Uint8ClampedArray.from([...v, 255]), dark = px(10, 40, 0), lit = px(200, 90, 255), sun = px(60, 40, 128), near = (a, b, why) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= 1, `${why}: ${[...a]} / ${[...b]}`));
  const mix = (fighters, stage) => mixLight(dark, lit, sun, { fighters, stage }, new Uint8ClampedArray(4));
  near(mix(0, 100), dark, 'lights off'); near(mix(100, 100), lit, 'lights on'); near(mix(0, 200), sun, 'stage light doubled');
  const half = mix(50, 100); assert.ok(half[0] > 105 && half[0] < 200, 'half the light, not half the number'); assert.equal(mix(100, 200)[2], 255, 'never past white'); assert.equal(half[3], 255);
});
test('Agent: stage light goes to the mod\'s file, known stages and numbers only; a reset takes the lines out', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6sl-')), a = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi() {} });
  const file = () => fs.readFileSync(path.join(dir, 'sc6probe_gfx.txt'), 'utf8');
  a.setGameAa('steady');
  await a.onUi({ t: 'stage-light', stages: { STG002: { fighters: 25, stage: 160 }, STG017_V: { fighters: 50, stage: 100 }, 'STG001\nblur 0': { fighters: 1, stage: 100 }, STG004: { fighters: '5\nblur 0', stage: 100 }, STG005: { fighters: 400, stage: 100 } } });
  assert.match(file(), /^fit STG002 25 160$/m); assert.match(file(), /^fit STG017_V 50 100$/m); assert.match(file(), /^aa steady$/m);
  assert.doesNotMatch(file(), /blur|STG001|STG004|STG005/);
  await a.onUi({ t: 'stage-light', stages: { STG002: { fighters: 25, stage: 160, tint: true }, STG005: { fighters: 35, stage: 100, tint: 'x' } } });
  assert.match(file(), /^fit STG002 25 160 tint$/m); assert.match(file(), /^fit STG005 35 100$/m);
  await a.onUi({ t: 'stage-light', stages: null }); assert.match(file(), /^fit STG002/m, 'not an object: unchanged');
  await a.onUi({ t: 'stage-light', stages: {} }); assert.doesNotMatch(file(), /^fit/m);
  const b = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi() {} });
  await b.onUi({ t: 'stage-light', stages: { STG002: { fighters: 25, stage: 100 } } }); await b.onUi({ t: 'stage-light', stages: {} });
  assert.doesNotMatch(file(), /^fit/m, 'the last line goes too');
});
test('stage light screen: opened from Lighting, sent on connect and on change, back to its button', () => {
  const html = read('../../ui/index.html'), app = read('../../ui/app.js');
  const p = html.slice(html.indexOf('data-panel="lighting"'), html.indexOf('data-panel="bars"')); assert.match(p, /id="stage-light-open"/);
  const d = html.slice(html.indexOf('id="stage-light"'), html.indexOf('</dialog>', html.indexOf('id="stage-light"')));
  for (const id of ['sl-stage', 'sl-own', 'sl-now', 'sl-fighters', 'sl-light', 'sl-tint', 'sl-suggested', 'sl-reset', 'sl-reset-all', 'sl-done']) assert.match(d, new RegExp(`id="${id}"`), id);
  assert.match(app, /S\.bridge\.send\(\{ t: 'stage-light', stages: stageLight\(\) \}\)/, 'on connect'); assert.match(app, /S\.bridge\?\.send\?\.\(\{ t: 'stage-light'/, 'on change');
  assert.match(app, /slDlg\.addEventListener\('close', [^\n]*#stage-light-open/);
});
test('glow: the mod makes glowing parts three times as bright, again for every new fighter, and puts the game\'s own colours back', () => {
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf('-- Glowing eyes and weapons (launcher Options > Advanced > Lighting)'); assert.ok(at > 0);
  const b = lua.slice(at, lua.indexOf('\n-- Faraway Meadow (STG015)', at));
  assert.match(b, /local SOFT = 3\b/); assert.match(b, /\\nglow \(\[01\]\)/); assert.match(b, /NotifyOnNewObject, "\/Script\/LuxorGame\.LuxBattleChara"/);
  for (const p of ['EmissionColor1', 'EmissionColor4', 'IrisEmission', 'EvilIrisEmission']) assert.ok(b.includes(`"${p}"`), p);
  assert.doesNotMatch(read('../src/agent.js'), /g\.ground/, 'nothing left of Ground detail');
});
test('firelight: the mod turns Astral Chaos\' own lights to fire, on that stage only, together with the per-stage numbers, and puts the colours back', () => {
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf('-- Fighter lighting per stage (launcher Options > Advanced > Lighting)'); assert.ok(at > 0);
  const b = lua.slice(at, lua.indexOf('\n-- Glowing eyes and weapons', at));
  assert.match(b, /\\nfire \(\[01\]\)/); assert.match(b, /fire and code == "STG004"/);
  for (const l of ['MainLight', 'CharaLight01', 'CharaLight03']) assert.match(b, new RegExp(`${l} = \\{`), l);
  assert.match(b, /own\[key\] = own\[key\] or \{ i = o\.Intensity, r = o\.LightColor\.R/, 'the game\'s own colour is kept');
  assert.match(b, /if want ~= "" or fire then dirtyAt/, 'also set for a stage loaded later');
});
test('stage colours: the mod has two colours for every stage but Astral Chaos (firelight), sets them on the fighter lights only and evens out the brightness', () => {
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf('-- Fighter lighting per stage (launcher Options > Advanced > Lighting)');
  const b = lua.slice(at, lua.indexOf('\n-- Glowing eyes and weapons', at)), t = b.slice(b.indexOf('local TINT = {'), b.indexOf('\n  }', b.indexOf('local TINT = {')));
  for (const c of STAGE_CODES) assert.equal(new RegExp(`\\b${c} = \\{ \\{ \\d+, \\d+, \\d+ \\}, \\{ \\d+, \\d+, \\d+ \\} \\}`).test(t), c !== 'STG004', c);
  assert.match(b, /lum\(w\.r, w\.g, w\.b\) \/ lum\(/, 'same brightness as the game\'s own colour');
});
test('stage colours: on Astral Chaos the switch in the menu is the Firelight switch', () => {
  const app = read('../../ui/app.js'); assert.match(app, /FIRE_STAGE = 'STG004'/); assert.match(app, /setFirelight\(/);
});
test('floor light: with the stage colours the weaker fighter lights take the floor\'s colour and shine up from below, and are turned back afterwards', () => {
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf('-- Fighter lighting per stage (launcher Options > Advanced > Lighting)');
  const b = lua.slice(at, lua.indexOf('\n-- Glowing eyes and weapons', at));
  assert.match(b, /local UP, PITCH = [\d.]+, 65\b/); assert.match(b, /mob = o\.Mobility/, 'how the game placed it is kept');
  assert.match(b, /o\.Mobility = 2/, 'a stationary light cannot be turned'); assert.match(b, /o\.Mobility = w\.mob/, 'put back');
});
test('lighter shadows: a slider on Options > Advanced > Lighting, 0 by default; sent on connect and on change', () => {
  const html = read('../../ui/index.html'), app = read('../../ui/app.js'), p = html.slice(html.indexOf('data-panel="lighting"'), html.indexOf('data-panel="bars"'));
  assert.match(p, /Lighter shadows[^\n]*<input type="range" id="lit-shade" min="0" max="100" step="10">/); assert.match(p, /<small>Only for players without HDR\. It does nothing while HDR output is on\.<\/small>/, 'the note on the slider');
  assert.match(app, /S\.bridge\.send\(\{ t: 'game-shade', value: gameShade\(\) \}\)/, 'on connect'); assert.match(app, /\$\('#lit-shade'\)\.oninput = [^\n]*sendPicture\('shade'/, 'on change');
  assert.match(p, /<input type="range" id="lit-bright" min="40" max="130" step="5">/);
});
test('lighter shadows: whole percents only reach the mod, which uses them without HDR and puts the game\'s own numbers back', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6sh-')), a = Object.assign(Object.create(Agent.prototype), { modDir: dir, hdrFile: path.join(dir, 'hdr.json'), log() {}, toUi() {} });
  const file = () => fs.readFileSync(path.join(dir, 'sc6probe_gfx.txt'), 'utf8');
  await a.onUi({ t: 'game-shade', value: 60 }); assert.equal(file(), 'shade 60\n');
  for (const bad of ['60', 1.5, -10, 101, null, '5\nblur 0']) await a.onUi({ t: 'game-shade', value: bad });
  assert.equal(file(), 'shade 60\n'); await a.onUi({ t: 'game-shade', value: 0 }); assert.equal(file(), 'shade 0\n');
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf('-- Brightness and lighter shadows (launcher'); assert.ok(at > 0);
  const b = lua.slice(at, lua.indexOf('\n-- Fighter lighting per stage', at));
  assert.match(b, /\\nshade \(%d\+\)/); assert.match(b, /hdr\.on\(\)/); for (const k of ['ColorContrastShadows', 'ColorCorrectionShadowsMax']) assert.ok(b.includes(k), k);
});
test('Faraway Meadow: its tile is searched for on that stage only (a failed search costs 17 ms, once a second in every fight)', () => {
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf('-- Faraway Meadow (STG015)'), b = lua.slice(at, lua.indexOf('-- Pad warm-up', at));
  const gate = b.indexOf('if not onMeadow() then'), find = b.indexOf('StaticFindObject(SPARE)');
  assert.ok(gate > 0 && gate < find, 'the stage is asked before the search');
  assert.match(b, /== "STG015"/); assert.match(b, /InitScene/, 'never asked during the boot logos');
});
test('Ruins of the Creators: day, evening and night by round number, other stages and Practice left alone', () => {
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf('-- Ruins of the Creators (STG013'); assert.ok(at > 0);
  const b = lua.slice(at, lua.indexOf('-- ---------- test bots', at)), gate = b.indexOf('~= "STG013"');
  assert.ok(gate > 0 && gate < b.indexOf('sets = find()'), 'the stage is asked before the search');
  assert.match(b, /TIMES, PARTS = \{ "Day", "Eve", "Ngt" \}/); assert.match(b, /round % #TIMES \+ 1/); assert.match(b, /find\("\^Training"\)/);
  assert.match(b, /mode == 6 or mode == 7/); for (const k of ['STG013_Eve', 'STG013_Ngt']) assert.ok(lua.includes(`${k} = { {`), k);
});

test('Ruins of the Creators: the seagulls only come out on that stage, and not at night', () => {
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf("-- Gairyu Isle's seagulls"); assert.ok(at > 0);
  const b = lua.slice(at, lua.indexOf('-- ---------- test bots', at)), gate = b.indexOf('~= "STG013"');
  assert.ok(gate > 0 && gate < b.indexOf('LoadAsset(p)'), 'the stage is checked before anything is loaded');
  assert.match(b, /if lastRound and not dark then putOut\(bm\) end/); assert.match(b, /SetActorHiddenInGame\(dark\)/);
  assert.doesNotMatch(b, /:RoundStart\(/);   // the gulls' own RoundStart sent them to 0,0,0
});

test('Ruins of the Creators: a new seagull takes the old one\'s place in the game\'s stage list before the old one goes', () => {
  // an empty place in StageActorList stops the game at the next wall hit (MODLOG 2026-12-27)
  const lua = read('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), at = lua.indexOf('local function putOut(bm)'), f = lua.slice(at, lua.indexOf('gameLoop(500', at));
  assert.ok(at > 0 && !/living\(cls\)|"BP_Seagull_C"[^\n]*K2_DestroyActor/.test(f), 'gulls are not simply destroyed');
  const swap = f.indexOf('list[k] = new[i]'), gone = f.indexOf('if clear then o:K2_DestroyActor()');
  assert.ok(f.includes('.StageActorList') && swap > 0 && gone > swap);
});
