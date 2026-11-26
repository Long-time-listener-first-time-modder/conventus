import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redact, ue4ssLines, collectReport } from '../src/report.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6rep-'));

test('redacts the user name in any case and regex-special names', () => {
  const out = redact('mod at C:\\Users\\a.N+dy\\AppData\\x and /Users/A.n+dy/y', 'A.n+dy');
  assert.equal(out, 'mod at C:\\Users\\%USERNAME%\\AppData\\x and /Users/%USERNAME%/y');
});

test('drops tokens', () => {
  const out = redact('send {"t":"resume","token":"abc123XYZ"} token=QwErTy99 done', 'bob');
  assert.ok(!out.includes('abc123XYZ') && !out.includes('QwErTy99'));
  assert.match(out, /"token":"\[redacted\]"/);
  assert.match(out, /token=\[redacted\]/);
});

test('ue4ssLines keeps only our and error lines', () => {
  const text = ['[x] Found EngineVersion: 4.17', '[x] [Lua] [SC6Probe] direct: Training mode open', '[x] Error: failed to load',
    '[x] some other mod says hi', '[x] Fatal crash in thing'].join('\r\n');
  assert.deepEqual(ue4ssLines(text).split('\n'), ['[x] [Lua] [SC6Probe] direct: Training mode open', '[x] Error: failed to load', '[x] Fatal crash in thing']);
});

function fixture() {
  const root = tmp();
  const logs = path.join(root, 'logs'), mod = path.join(root, 'ue4ss', 'Mods', 'SC6NetplayProbe');
  fs.mkdirSync(logs, { recursive: true }); fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(logs, 'launcher-20261125-100000.log'), 'old session C:\\Users\\Bob\\x');
  fs.writeFileSync(path.join(logs, 'launcher-20261126-100000.log'), 'new session');
  fs.writeFileSync(path.join(logs, 'launcher-20261124-100000.log'), 'oldest session');
  fs.writeFileSync(path.join(mod, 'sc6hook.log'), 'hook ok');
  fs.writeFileSync(path.join(mod, 'secret-notes.txt'), 'DECOY');
  const ue = path.join(root, 'ue4ss', 'UE4SS.log');
  return { root, logs, mod, ue };
}

test('only files from the three sources are included', () => {
  const f = fixture();
  fs.writeFileSync(f.ue, '[SC6Probe] a\r\nother mod\r\n');
  const r = collectReport({ logsDir: f.logs, modDir: f.mod, ue4ssLogPath: f.ue, versions: { launcher: '0.1.0-prealpha' }, sys: { windows: '10.0', gpus: ['GPU'] }, note: 'hi', playerId: 'SC6-AAAA-BBBB', userName: 'bob' });
  assert.deepEqual(r.files.map(x => x.name), ['launcher-20261126-100000.log', 'launcher-20261125-100000.log', 'sc6hook.log', 'UE4SS-filtered.log']);
  assert.ok(!JSON.stringify(r).includes('DECOY'));
  assert.ok(!JSON.stringify(r).includes('oldest session'));
  assert.ok(r.files[1].text.includes('%USERNAME%'));
  assert.equal(r.meta.playerId, 'SC6-AAAA-BBBB');
  assert.equal(r.meta.note, 'hi');
});

test('5 MB UE4SS log -> report text under 1.5 MB total', () => {
  const f = fixture();
  const line = '[x] [Lua] [SC6Probe] ' + 'y'.repeat(100) + '\r\n';
  fs.writeFileSync(f.ue, line.repeat(Math.ceil(5 * 1024 * 1024 / line.length)));
  fs.writeFileSync(path.join(f.mod, 'sc6hook.log'), 'z'.repeat(3 * 1024 * 1024));
  const r = collectReport({ logsDir: f.logs, modDir: f.mod, ue4ssLogPath: f.ue, versions: {}, sys: {}, note: '', playerId: 'P', userName: 'bob' });
  const total = r.files.reduce((s, x) => s + x.text.length, 0);
  assert.ok(total < 1.5 * 1024 * 1024, `total ${total}`);
});

test('missing files are skipped, not fatal', () => {
  const r = collectReport({ logsDir: path.join(tmp(), 'none'), modDir: path.join(tmp(), 'none'), ue4ssLogPath: path.join(tmp(), 'none.log'), versions: {}, sys: {}, note: '', playerId: 'P', userName: 'bob' });
  assert.deepEqual(r.files, []);
});
