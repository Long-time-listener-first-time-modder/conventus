// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redact, ue4ssLines, collectReport, hookLines, crashText } from '../src/report.js';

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

// ---------- agent: Send report upload ----------
import http from 'node:http';
import zlib from 'node:zlib';

async function agentWithServer(handler) {
  const { Agent } = await import('../src/agent.js');
  const srv = http.createServer(handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const f = fixture();
  fs.writeFileSync(f.ue, '[SC6Probe] hi\r\n');
  const ui = [];
  const agent = Object.assign(Object.create(Agent.prototype), {
    lobbyUrl: `ws://127.0.0.1:${srv.address().port}/ws`, modDir: f.mod, logsDir: f.logs, log() {}, toUi: o => ui.push(o),
    sysInfo: async () => ({ windows: 'test', gpus: [] }), crashInfo: async () => [],
  });
  return { agent, ui, close: () => srv.close() };
}

test('agent uploads a report to the lobby /report with the token', async () => {
  let got = null;
  const s = await agentWithServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => { got = { url: req.url, auth: req.headers.authorization, body: JSON.parse(zlib.gunzipSync(Buffer.concat(chunks))) }; res.writeHead(201).end('{"id":"abc123"}'); });
  });
  await s.agent.sendReport({ note: 'it broke', playerId: 'SC6-AAAA-BBBB', token: 'tok' });
  s.close();
  assert.equal(got.url, '/report');
  assert.equal(got.auth, 'Bearer tok');
  assert.equal(got.body.meta.note, 'it broke');
  assert.ok(got.body.files.some(x => x.name === 'sc6hook.log'));
  assert.deepEqual(s.ui.at(-1), { t: 'report', ok: true, id: 'abc123' });
});

test('upload failure answers ok:false with the error', async () => {
  const s = await agentWithServer((req, res) => { req.resume(); res.writeHead(429).end('{"error":"Too many reports today."}'); });
  await s.agent.sendReport({ note: '', playerId: 'P', token: 'tok' });
  s.close();
  assert.deepEqual(s.ui.at(-1), { t: 'report', ok: false, error: 'Too many reports today.' });
});

test('preview lists what would be sent', async () => {
  const s = await agentWithServer((req, res) => res.end());
  await s.agent.reportPreview();
  s.close();
  assert.deepEqual(s.ui.at(-1).files.map(x => x.name), ['launcher-20261126-100000.log', 'launcher-20261125-100000.log', 'sc6hook.log', 'UE4SS-filtered.log']);
});

test('the note is redacted too', () => {
  const r = collectReport({ logsDir: path.join(tmp(), 'none'), modDir: path.join(tmp(), 'none'), ue4ssLogPath: path.join(tmp(), 'none.log'), versions: {}, sys: {}, note: 'see C:\\Users\\Bob\\Desktop', playerId: 'P', userName: 'bob' });
  assert.equal(r.meta.note, 'see C:\\Users\\%USERNAME%\\Desktop');
});

test('redacts the profile folder name too when it differs from the login name', () => {
  const r = redact('C:/Users/John.DESKTOP-AB1/AppData', 'john', ['John.DESKTOP-AB1']);
  assert.equal(r, 'C:/Users/%USERNAME%/AppData');
});

test('agent sends the report to the server the launcher is logged into', async () => {
  let hit = false;
  const other = http.createServer((req, res) => { hit = true; req.resume(); res.writeHead(201).end('{"id":"zz9"}'); });
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  const s = await agentWithServer((req, res) => { req.resume(); res.writeHead(500).end('{}'); });
  await s.agent.sendReport({ note: '', playerId: 'P', token: 'tok', lobby: `ws://127.0.0.1:${other.address().port}/ws` });
  s.close(); other.close();
  assert.ok(hit);
  assert.deepEqual(s.ui.at(-1), { t: 'report', ok: true, id: 'zz9' });
});

// ---------- report data that leads to fixes (design 2026-12-16) ----------
test('IP addresses are removed; this PC (127.x), clock times and Windows versions stay', () => {
  const r = redact('[14:43:19.660] peer SC6-AAAA-BBBB at 203.0.113.9:7470 (lan 192.168.0.12:7470) ::ffff:10.1.2.3 via 127.0.0.1:50433 Windows_NT 10.0.26300', 'bob');
  assert.equal(r, '[14:43:19.660] peer SC6-AAAA-BBBB at [ip]:7470 (lan [lan-ip]:7470) ::ffff:[lan-ip] via 127.0.0.1:50433 Windows_NT 10.0.26300');
});

test('the idle stats lines of the mod log are left out, the GGPO ones stay', () => {
  assert.equal(hookLines('[a] stats: calls p0=1 p1=1\r\n[a] ggpo: frame=163 rollbacks=0\n[a] battle: x'), '[a] ggpo: frame=163 rollbacks=0\n[a] battle: x');
});

const CRASH = [{ time: '2026-12-06 04:06:01', id: 1000, p: ['SoulcaliburVI.exe', '4.17.2.0', '61717836', 'UE4SS.dll', '3.0.1.0', '76c3801a', 'c0000005', '0000000000c81b58', '28228', '1', 'C:\\Users\\Bob\\x.exe', 'C:\\Users\\Bob\\UE4SS.dll'] },
  { time: '2026-12-05 01:02:03', id: 1002, p: ['SoulcaliburVI.exe', '4.17.2.0', '1', '2', '3', 'C:\\Users\\Bob\\x.exe'] }];
test('crash records name the module, code and offset, and no path', () => {
  assert.equal(crashText(CRASH), '[2026-12-06 04:06:01] crash module=UE4SS.dll version=3.0.1.0 code=c0000005 offset=c81b58\n[2026-12-05 01:02:03] hang');
  assert.equal(crashText([]), null);
});

test('crash records and the time zone go into the report', () => {
  const f = fixture();
  const r = collectReport({ logsDir: f.logs, modDir: f.mod, ue4ssLogPath: f.ue, versions: {}, sys: {}, note: '', playerId: 'P', userName: 'bob', crashes: CRASH });
  assert.match(r.files.find(x => x.name === 'game-crashes.txt').text, /module=UE4SS\.dll version=3\.0\.1\.0/);
  assert.equal(r.meta.tz, -new Date().getTimezoneOffset());
});

test('preview lists the crash records when there are some', async () => {
  const s = await agentWithServer((req, res) => res.end());
  s.agent.crashInfo = async () => CRASH;
  await s.agent.reportPreview();
  s.close();
  assert.ok(s.ui.at(-1).files.some(x => x.name === 'game-crashes.txt'));
});
