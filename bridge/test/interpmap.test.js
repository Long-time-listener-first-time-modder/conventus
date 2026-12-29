// SPDX-License-Identifier: MIT
// The list of fight objects main.lua writes for frame interpolation must fit the buffer the DLL reads it into, also with the
// longest names: a cut-off list has no "end" and the DLL would leave Smoother motion off.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8');

test('interpolation: the longest object list fits the DLL', () => {
  const lua = read('game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), c = read('hook/interp.inc.c');
  const word = Number(lua.match(/local function word\(s\).*:sub\(1, (\d+)\)/)[1]), most = Number(lua.match(/n >= (\d+) then left = left \+ 1/)[1]);
  const buf = Number(c.match(/static char \*fi_file\(const wchar_t \*name\) \{\s+static char buf\[(\d+)\]/)[1]);
  const line = 'skin '.length + 16 + 1 + word + 1 + word + 1;           // a 64-bit address, two names, a newline
  assert.ok(most * line + 1024 < buf, `${most} lines of ${line} and the head in ${buf}`);
});

// UE4SS hands out an object with address 0 for an empty property: 0 is true in Lua, and asking such an object for its class
// takes the whole game down (pcall cannot catch it). At the end of every fight the battle's input log is empty (2026-12-25).
test('interpolation: the input log is checked before it is asked for its class', () => {
  const lua = read('game/ue4ss/SC6NetplayProbe/Scripts/main.lua');
  assert.doesNotMatch(lua, /BattleFrameInputLog:GetClass\(\)/);
  const at = lua.indexOf('local ilog = safe(function() return bm.BattleFrameInputLog end)\r\n      if not valid(ilog) then drop() return end');
  assert.ok(at > 0 && at < lua.indexOf('ilog:GetClass()'));
});
