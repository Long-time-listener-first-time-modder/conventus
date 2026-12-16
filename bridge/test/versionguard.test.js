// Version guard, launcher side (docs/superpowers/specs/2026-12-10-version-guard-design.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dllNetcode, luaNetcode, checkModFiles, MOD_FILES } from '../src/versionguard.js';
import { NETCODE } from '../src/config.js';
import { ROOT } from '../src/practice.js';

const dll = n => Buffer.concat([Buffer.alloc(300, 0x90), Buffer.from(`SC6HOOK-BUILD netcode=${n};\0`), Buffer.alloc(50)]);
const lua = n => `local TAG = "x"\r\nlocal MOD_NETCODE = ${n}\r\nprint(1)\r\n`;

function dirs({ disk = 5, bundle = 5 } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6vg-'));
  const modDir = path.join(base, 'mod'), bundleDir = path.join(base, 'app');
  const put = (root, n, stampDll = n) => {
    for (const [k, rel] of Object.entries(MOD_FILES)) {
      const f = path.join(root, k === 'dll' ? rel.bundle : rel.bundle);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, k === 'dll' ? dll(stampDll) : lua(n));
    }
  };
  if (bundle != null) put(bundleDir, bundle);
  fs.mkdirSync(path.join(modDir, 'Scripts'), { recursive: true });
  if (disk != null) { fs.writeFileSync(path.join(modDir, MOD_FILES.dll.mod), dll(disk)); fs.writeFileSync(path.join(modDir, MOD_FILES.lua.mod), lua(disk)); }
  return { modDir, bundleDir };
}

test('the stamp reads from a DLL and from main.lua; missing = 0', () => {
  assert.equal(dllNetcode(dll(7)), 7);
  assert.equal(dllNetcode(Buffer.alloc(100)), 0);
  assert.equal(luaNetcode(lua(12)), 12);
  assert.equal(luaNetcode('print(1)'), 0);
});

test('the repo stamps agree: hook/out/sc6hook.dll, main.lua, bridge NETCODE and the Rust hub NETCODE', () => {
  assert.equal(dllNetcode(fs.readFileSync(path.join(ROOT, 'hook/out/sc6hook.dll'))), NETCODE, 'rebuild hook/out/sc6hook.dll');
  assert.equal(luaNetcode(fs.readFileSync(path.join(ROOT, 'game/ue4ss/SC6NetplayProbe/Scripts/main.lua'), 'utf8')), NETCODE);
  const rs = fs.readFileSync(path.join(ROOT, 'rust-server/core/src/hub/mod.rs'), 'utf8');
  assert.equal(Number(/pub const NETCODE: i64 = (\d+);/.exec(rs)[1]), NETCODE);
  assert.match(fs.readFileSync(path.join(ROOT, 'hook/sc6hook.c'), 'utf8'), new RegExp(`#define SC6_NETCODE ${NETCODE}\\r?\\n`));
});

test('matching files: ok, nothing copied', () => {
  const d = dirs();
  const r = checkModFiles({ ...d, netcode: 5 });
  assert.equal(r.state, 'ok');
  assert.deepEqual(r.repaired, []);
});

test('game closed, old files in the game folder: repaired from the launcher copy', () => {
  const d = dirs({ disk: 4 });
  const r = checkModFiles({ ...d, netcode: 5 });
  assert.equal(r.state, 'ok');
  assert.deepEqual(r.repaired.sort(), ['dll', 'lua']);
  assert.equal(dllNetcode(fs.readFileSync(path.join(d.modDir, MOD_FILES.dll.mod))), 5);
  assert.equal(luaNetcode(fs.readFileSync(path.join(d.modDir, MOD_FILES.lua.mod), 'utf8')), 5);
});

test('old files and no usable launcher copy: mismatch (online off)', () => {
  const d = dirs({ disk: 4, bundle: 3 });
  const r = checkModFiles({ ...d, netcode: 5 });
  assert.equal(r.state, 'mismatch');
  assert.match(r.message, /GitHub/);
  assert.equal(dllNetcode(fs.readFileSync(path.join(d.modDir, MOD_FILES.dll.mod))), 4, 'a wrong bundle is never copied');
});

test('game running with an old build loaded: restart asked, files on disk still repaired', () => {
  const d = dirs({ disk: 4 });
  fs.writeFileSync(path.join(d.modDir, 'sc6hook_info.txt'), 'netcode=4\nhooks=ok\npid=1\n');
  const r = checkModFiles({ ...d, netcode: 5, game: { startMs: Date.now() - 60_000 } });
  assert.equal(r.state, 'restart');
  assert.match(r.message, /Restart SOULCALIBUR VI/);
  assert.equal(dllNetcode(fs.readFileSync(path.join(d.modDir, MOD_FILES.dll.mod))), 5);
});

test('game running, loaded build matches: ok; an info file older than the game process is ignored', () => {
  const d = dirs();
  const info = path.join(d.modDir, 'sc6hook_info.txt');
  fs.writeFileSync(info, 'netcode=5\nhooks=ok\n');
  assert.equal(checkModFiles({ ...d, netcode: 5, game: { startMs: Date.now() - 60_000 } }).state, 'ok');
  fs.writeFileSync(info, 'netcode=4\nhooks=refused\n');
  const old = new Date(Date.now() - 120_000); fs.utimesSync(info, old, old);
  assert.equal(checkModFiles({ ...d, netcode: 5, game: { startMs: Date.now() - 60_000 } }).state, 'ok');
});

test('the hook refused the game code: game-updated', () => {
  const d = dirs();
  fs.writeFileSync(path.join(d.modDir, 'sc6hook_info.txt'), 'netcode=5\nhooks=refused\n');
  const r = checkModFiles({ ...d, netcode: 5, game: { startMs: Date.now() - 60_000 } });
  assert.equal(r.state, 'game-updated');
  assert.match(r.message, /SOULCALIBUR VI was updated/);
});

// ---------- the bridge backstop ----------
import { Agent } from '../src/agent.js';

async function rig(opts = {}) {
  const d = dirs(opts.files ?? {});
  fs.writeFileSync(path.join(d.modDir, 'direct_versus.json'), '{}');
  const agent = await new Agent({ modDir: d.modDir, wsPort: 0, dllPort: 0, pollMs: 50, log: () => {}, ...(opts.agent ?? {}) }).listen();
  const ui = []; agent.toUi = m => ui.push(m);
  return { ...d, agent, ui, done: () => agent.close() };
}
const P = (side, char) => ({ id: 'P' + side, side, username: 'U' + side, char });
const startMsg = extra => ({ t: 'start', matchId: 'm1', key: 'k1', me: 'P1', seed: 7, side: 1, mode: 'casual',
  rendezvous: { host: '127.0.0.1', port: 9 }, players: [P(1, 'taki'), P(2, 'kilik')], ...extra });

test('start refuses a match whose server netcode is not this build\'s; equal or absent is fine', { timeout: 10000 }, async () => {
  const r = await rig();
  try {
    await assert.rejects(r.agent.start(startMsg({ netcode: NETCODE + 1 })), /GitHub/);
    assert.equal(r.agent.match, null);
    assert.equal(fs.existsSync(path.join(r.modDir, 'override.txt')), false);
    await r.agent.start(startMsg({ netcode: NETCODE }));
    assert.ok(r.agent.match);
    await r.agent.start(startMsg({ matchId: 'm2' }));
    assert.equal(r.agent.match.id, 'm2');
  } finally { await r.done(); }
});

test('guard check: old mod files are repaired; a wrong state blocks start and is sent to the UI', { timeout: 10000 }, async () => {
  const r = await rig({ files: { disk: NETCODE + 9, bundle: NETCODE + 7 }, agent: {} });
  try {
    r.agent.versionGuard = { bundleDir: r.bundleDir };
    const g = await r.agent.checkVersionGuard();
    assert.equal(g.state, 'mismatch');
    assert.deepEqual(r.ui.at(-1), { t: 'version-guard', state: 'mismatch', message: g.message });
    await assert.rejects(r.agent.start(startMsg({ netcode: NETCODE })), /GitHub/);
    // the launcher's copy is fixed (a new install): the next check repairs and clears the warning
    fs.writeFileSync(path.join(r.bundleDir, MOD_FILES.dll.bundle), dll(NETCODE));
    fs.writeFileSync(path.join(r.bundleDir, MOD_FILES.lua.bundle), lua(NETCODE));
    assert.equal((await r.agent.checkVersionGuard()).state, 'ok');
    assert.deepEqual(r.ui.at(-1), { t: 'version-guard', state: 'ok', message: null });
    await r.agent.start(startMsg({ netcode: NETCODE }));
    assert.ok(r.agent.match);
  } finally { await r.done(); }
});

test('the two-launcher test script logs in with the launcher\'s version and netcode (else the lobby matches no one)', () => {
  const s = fs.readFileSync(path.join(ROOT, 'tools/two_launchers.js'), 'utf8');
  assert.match(s, /import \{ VERSION, NETCODE \} from '\.\.\/bridge\/src\/config\.js'/);
  assert.match(s, /build = \{ version: VERSION, netcode: NETCODE \}/);
  for (const t of ['login', 'register']) assert.match(s, new RegExp(`t: '${t}', \\.\\.\\.acc\\[side\\], \\.\\.\\.build \\}`), t);
});
