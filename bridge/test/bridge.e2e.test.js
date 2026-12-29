// SPDX-License-Identifier: MIT
// End to end without the game: real lobby server + two bridge agents (fake mod folders) + two simulated UIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { VERSION, NETCODE } from '../src/config.js';
import dgram from 'node:dgram';
import { Agent, overrideText, toInt32, parseResult, directSetting } from '../src/agent.js';
import { resolveLooks, looksOf } from '../../ui/looks.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverMain = path.join(here, '..', '..', 'server', 'src', 'index.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('override text maps roster ids to fight styles and the seed to int32', () => {
  const t = overrideText({ seed: 4294967295, players: [{ side: 1, char: 'nightmare' }, { side: 2, char: '2b' }] });
  assert.equal(t, 'left=11\nright=28\nseed=-1\n');
  assert.equal(toInt32(2147483648), -2147483648);
  assert.throws(() => overrideText({ seed: 1, players: [{ side: 1, char: 'nobody' }, { side: 2, char: 'taki' }] }), /no fight style/);
  assert.equal(overrideText({ seed: 1, players: [{ side: 1, char: 'haohmaru' }, { side: 2, char: 'taki' }] }), 'left=32\nright=2\nseed=1\n');
  assert.deepEqual(parseResult('winnerIndex=1\nroundWinner=1\nresultType=1\ntime=1795415753\n'),
    { winnerIndex: 1, roundWinner: 1, resultType: 1, time: 1795415753 });
});

test('colour and weapon: override lines, the setup JSON, range checks and the mirror rule', () => {
  const players = resolveLooks([{ side: 1, char: 'kilik', color: 2, weapon: 6 }, { side: 2, char: 'kilik', color: 2, weapon: 7 }]);
  assert.deepEqual(players.map(p => [p.color, p.weapon]), [[2, 6], [3, undefined]]);   // Kilik has 7 weapons; same colour -> next
  assert.equal(overrideText({ seed: 1, players }), 'left=8\nright=8\nseed=1\nleftColor=2\nleftWeapon=6\nrightColor=3\n');
  const o = JSON.parse(directSetting({ players }));
  assert.deepEqual([o.PlayerLeft[0].CharaColor, o.PlayerLeft[0].WeaponSetting.variation, o.PlayerRight[0].CharaColor], [2, 'EWV_06', 3]);
  // fewer colours (Geralt: 2) wrap; a mirror with no colour chosen stays as before; Random has none
  assert.equal(resolveLooks([{ side: 1, char: 'geralt', color: 1 }, { side: 2, char: 'geralt', color: 1 }])[1].color, 0);
  assert.deepEqual(resolveLooks([{ side: 1, char: 'taki' }, { side: 2, char: 'taki' }]).map(p => p.color), [undefined, undefined]);
  assert.deepEqual(looksOf('inferno'), { colors: 2, weapons: 1 });
  assert.deepEqual(looksOf('random'), { colors: 0, weapons: 0 });
  assert.equal(overrideText({ seed: 1, players: [{ side: 1, char: 'taki' }, { side: 2, char: 'voldo' }] }), 'left=2\nright=4\nseed=1\n');
});

test("the setup JSON carries each fighter's own weapon style (the HUD's weapon icon), not the template's Kilik / Groh", () => {
  const styles = players => { const o = JSON.parse(directSetting({ players })); return [o.PlayerLeft[0].WeaponSetting.style, o.PlayerRight[0].WeaponSetting.style]; };
  assert.deepEqual(styles([{ side: 1, char: 'taki' }, { side: 2, char: 'sophitia' }]), ['EFS_TAKI', 'EFS_SOPHITIA']);
  assert.deepEqual(styles([{ side: 2, char: '2b' }, { side: 1, char: 'haohmaru' }]), ['EFS_RAKSHA', 'EFS_2B']);
  assert.deepEqual(styles([]), ['EFS_KILIK', 'EFS_GROH'], 'the template stays when there is no fighter');
});

function client(url) {
  const ws = new WebSocket(url);
  const inbox = [];
  const waiters = [];
  ws.on('message', d => {
    const m = JSON.parse(d.toString());
    inbox.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
  });
  return {
    ws, inbox,
    open: () => new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); }),
    send: m => ws.send(JSON.stringify(m)),
    wait: (t, ms = 8000) => {
      const hit = inbox.find(m => m.t === t);
      if (hit) { inbox.splice(inbox.indexOf(hit), 1); return Promise.resolve(hit); }
      return new Promise((res, rej) => {
        const w = { pred: m => m.t === t, res: m => { inbox.splice(inbox.indexOf(m), 1); clearTimeout(timer); res(m); } };
        const timer = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); rej(new Error(`timeout waiting for ${t}`)); }, ms);
        waiters.push(w);
      });
    },
    close: () => ws.close(),
  };
}

for (const netcode of ['lockstep', 'ggpo'])
test(`full flow (${netcode}): matchmaking -> override files -> UDP link -> mod result -> server result`, { timeout: 60000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6bridge-'));
  const port = 17460 + Math.floor(Math.random() * 400), udpPort = port + 1;
  const srv = spawn(process.execPath, [serverMain], {
    env: { ...process.env, SC6_PORT: String(port), SC6_UDP_PORT: String(udpPort), SC6_DATA: path.join(tmp, 'accounts.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvOut = '';
  srv.stdout.on('data', d => { srvOut += d; });
  srv.stderr.on('data', d => { srvOut += d; });
  const agents = [];
  const clients = [];
  const dlls = [];
  try {
    for (let i = 0; i < 50 && !srvOut.includes('SC6 Netplay server'); i++) await sleep(100);
    assert.match(srvOut, /SC6 Netplay server/);

    const mk = async (name, pick) => {
      const modDir = path.join(tmp, name); fs.mkdirSync(modDir);
      // fake GGPO session socket of the DLL (ggpo netcode): records what the bridge delivers and from where
      const ggpoSock = dgram.createSocket('udp4');
      const ggpoInbox = [];
      ggpoSock.on('message', (buf, rinfo) => ggpoInbox.push({ buf: Buffer.from(buf), port: rinfo.port }));
      await new Promise(res => ggpoSock.bind(0, '127.0.0.1', res));
      dlls.push(ggpoSock);
      const agent = await new Agent({ modDir, wsPort: 0, dllPort: 0, pollMs: 50, netcode, ggpoPort: ggpoSock.address().port,
                                      log: () => {} }).listen();
      agents.push(agent);
      const lobby = client(`ws://127.0.0.1:${port}/ws`); clients.push(lobby); await lobby.open();
      const bridge = client(`ws://127.0.0.1:${agent.wsPort}`); clients.push(bridge); await bridge.open();
      lobby.send({ t: 'register', username: name, password: 'testpass1', version: VERSION, netcode: NETCODE });   // as the launcher does (version guard)
      const me = (await lobby.wait('welcome')).player;
      // fake in-game sc6hook.dll: registers with HELLO like the real one and records what the bridge relays to it
      const dll = dgram.createSocket('udp4');
      const dllInbox = [];
      dll.on('message', buf => dllInbox.push(Buffer.from(buf)));
      await new Promise(res => dll.bind(0, '127.0.0.1', res));
      dlls.push(dll);
      dll.send(Buffer.from([0x53, 0x36, 1, 1]), agent.dllPort, '127.0.0.1');
      return { name, pick, modDir, agent, lobby, bridge, me, dll, dllInbox, ggpoSock, ggpoInbox };
    };
    const a = await mk('BridgeA', 'nightmare');
    const b = await mk('BridgeB', 'astaroth');

    a.lobby.send({ t: 'mm.queue', mode: 'ranked', ctype: 'wired', hubRtt: 1 });
    b.lobby.send({ t: 'mm.queue', mode: 'ranked', ctype: 'wired', hubRtt: 1 });
    // ranked: what the UI does with the hub's test link and match offer - real probe between the two bridges
    for (const p of [a, b]) {
      const pr = await p.lobby.wait('mm.probe');
      p.bridge.send({ ...pr, t: 'probe', me: p.me.id, rendezvous: { host: '127.0.0.1', port: udpPort } });
    }
    for (const p of [a, b]) {
      const r = await p.bridge.wait('probe_result');
      assert.ok(!r.failed && r.ping < 50, `test link ${JSON.stringify(r)}`);
      p.lobby.send({ ...r, t: 'mm.probe_result' });
    }
    for (const p of [a, b]) {
      const o = await p.lobby.wait('mm.offer');
      assert.equal(o.bars, 4);
      p.lobby.send({ t: 'mm.answer', offerId: o.offerId, accept: true });
    }
    const fa = await a.lobby.wait('mm.found'), fb = await b.lobby.wait('mm.found');
    assert.equal(fa.matchId, fb.matchId);
    for (const p of [a, b]) p.lobby.send({ t: 'cs.lock', matchId: fa.matchId, charId: p.pick });
    const sa = await a.lobby.wait('match.start'), sb = await b.lobby.wait('match.start');

    // what the UI does on match.start: hand it to the local bridge
    for (const [p, s] of [[a, sa], [b, sb]]) {
      p.bridge.send({ ...s, t: 'start', me: p.me.id, rendezvous: { host: '127.0.0.1', port: udpPort } });
    }
    for (const p of [a, b]) {
      const st = await p.bridge.wait('status');
      assert.match(st.text, /Characters and seed set/);
    }
    // both PCs get the same override: left = side 1's pick, right = side 2's pick, same seed
    const leftChar = sa.players.find(x => x.side === 1).char, rightChar = sa.players.find(x => x.side === 2).char;
    const want = overrideText({ seed: sa.seed, players: [{ side: 1, char: leftChar }, { side: 2, char: rightChar }] });
    for (const p of [a, b]) assert.equal(fs.readFileSync(path.join(p.modDir, 'override.txt'), 'utf8'), want);
    assert.match(want, /left=(11|12)\nright=(11|12)\nseed=-?\d+\n/);

    // UI forwards the server's match.peer; the bridges punch and link
    for (const p of [a, b]) {
      const peer = await p.lobby.wait('match.peer');
      p.bridge.send({ ...peer, t: 'peer' });
    }
    for (const p of [a, b]) {
      const l = await p.bridge.wait('linked', 15000);
      assert.ok(l.ping >= 0 && l.ping < 2000, 'ping measured');
      if (netcode === 'ggpo') assert.ok(l.delay >= 1 && l.delay <= 3, 'GGPO frame delay chosen from ping');
      else assert.ok(l.delay >= 2 && l.delay <= 8, 'delay chosen from ping');
      p.lobby.send({ t: 'match.ready', matchId: sa.matchId });
    }
    await a.lobby.wait('match.playing');

    // each bridge switched its game DLL into netplay for its own side, pointing at its own DLL socket
    for (const [p, s] of [[a, sa], [b, sb]]) {
      const ctl = fs.readFileSync(path.join(p.modDir, 'sc6hook_ctl.txt'), 'utf8');
      if (netcode === 'ggpo') assert.match(ctl, new RegExp(` mid=${sa.matchId}\\n$`), 'the mod log gets the match id');
      if (netcode === 'ggpo')
        assert.match(ctl, new RegExp(`^mode=ggpo side=${s.side} gport=${p.ggpoSock.address().port} gremote=${p.agent.dllPort} gdelay=\\d gpdelay=\\d `));
      else assert.match(ctl, new RegExp(`^mode=netplay side=${s.side} delay=\\d bridge=${p.agent.dllPort} `));
    }
    if (netcode === 'ggpo') {
      // GGPO datagrams (any bytes) cross DLL GGPO port -> bridge -> peer bridge -> peer DLL GGPO port unchanged, and
      // arrive from the peer's DLL socket: the address its GGPO session was told is the remote player
      const ga = Buffer.from([0x12, 0x34, 0x00, 0x01, 0x02, 0xAA, 0x55]), gb = Buffer.from([0x53, 0x36, 0x01, 0x02, 0x99]);
      a.ggpoSock.send(ga, a.agent.dllPort, '127.0.0.1');
      b.ggpoSock.send(gb, b.agent.dllPort, '127.0.0.1');   // starts like 'S6' INPUT: must still be treated as GGPO
      for (let i = 0; i < 50 && !(a.ggpoInbox.length && b.ggpoInbox.length); i++) await sleep(20);
      assert.ok(b.ggpoInbox.some(x => x.buf.equals(ga) && x.port === b.agent.dllPort), "A's GGPO datagram reached B's session from B's DLL socket");
      assert.ok(a.ggpoInbox.some(x => x.buf.equals(gb) && x.port === a.agent.dllPort), "B's GGPO datagram reached A's session from A's DLL socket");
      assert.equal(a.dllInbox.length + b.dllInbox.length, 0, 'GGPO traffic is not handed to the lockstep path');
    } else {
    // game input packets are relayed DLL -> bridge -> peer bridge -> peer DLL, byte for byte, both ways
    const pkt = (round, first, bits) => {
      const buf = Buffer.alloc(13 + 4 * bits.length);
      buf.write('S6', 0, 'latin1'); buf[2] = 1; buf[3] = 2;
      buf.writeInt32LE(round, 4); buf.writeInt32LE(first, 8); buf[12] = bits.length;
      bits.forEach((v, i) => buf.writeUInt32LE(v, 13 + 4 * i));
      return buf;
    };
    const fromA = pkt(0, 40, [0x8, 0x400, 0x1]), fromB = pkt(0, 40, [0x2, 0x1000, 0x0]);
    a.dll.send(fromA, a.agent.dllPort, '127.0.0.1');
    b.dll.send(fromB, b.agent.dllPort, '127.0.0.1');
    for (let i = 0; i < 50 && !(b.dllInbox.length && a.dllInbox.length); i++) await sleep(20);
    assert.ok(b.dllInbox.some(x => x.equals(fromA)), "A's input reached B's DLL unchanged");
    assert.ok(a.dllInbox.some(x => x.equals(fromB)), "B's input reached A's DLL unchanged");
    }

    // the in-game mod latches the winner (left side) into result.txt on both PCs
    const t = Math.floor(Date.now() / 1000);
    for (const p of [a, b]) fs.writeFileSync(path.join(p.modDir, 'result.txt'), `winnerIndex=0\nroundWinner=0\nresultType=1\ntime=${t}\n`);
    for (const p of [a, b]) {
      const r = await p.bridge.wait('result');
      assert.equal(r.winnerSide, 1);
      const winnerId = sa.players.find(x => x.side === r.winnerSide).id;
      p.lobby.send({ t: 'match.report', matchId: sa.matchId, winner: winnerId });
    }
    const res = await a.lobby.wait('match.result');
    assert.equal(res.winner, sa.players.find(x => x.side === 1).id);
    assert.equal(res.reason, 'reported');
    assert.ok(res.deltas, 'ranked rating changed');

    // override is removed and netplay switched off after the result, so normal play is untouched
    for (const p of [a, b]) {
      assert.equal(fs.existsSync(path.join(p.modDir, 'override.txt')), false);
      assert.equal(fs.readFileSync(path.join(p.modDir, 'sc6hook_ctl.txt'), 'utf8'), 'mode=off\n');
    }
  } finally {
    for (const d of dlls) d.close();
    for (const c of clients) c.close();
    for (const ag of agents) await ag.close();
    // wait for the lobby server to exit before removing its folder: it can still be writing there (ENOTEMPTY on CI)
    if (srv.exitCode === null && srv.signalCode === null) await new Promise(r => { srv.once('exit', r); srv.kill(); });
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('a stale result from an earlier match is ignored', { timeout: 15000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6bridge-'));
  const agent = await new Agent({ modDir: tmp, wsPort: 0, dllPort: 0, pollMs: 50, log: () => {} }).listen();
  const ui = client(`ws://127.0.0.1:${agent.wsPort}`); await ui.open();
  try {
    fs.writeFileSync(path.join(tmp, 'result.txt'), `winnerIndex=1\ntime=${Math.floor(Date.now() / 1000) - 3600}\n`);
    ui.send({ t: 'start', matchId: 'm1', key: 'k', me: 'SC6-AAAA-BBBB', seed: 7, side: 1,
      players: [{ id: 'SC6-AAAA-BBBB', side: 1, char: 'taki' }, { id: 'SC6-CCCC-DDDD', side: 2, char: 'voldo' }] });
    await ui.wait('status');
    await sleep(400);
    assert.equal(ui.inbox.some(m => m.t === 'result'), false, 'old result not reported');
    assert.equal(fs.readFileSync(path.join(tmp, 'override.txt'), 'utf8'), 'left=2\nright=4\nseed=7\n');
    ui.send({ t: 'end' });
    await sleep(200);
    assert.equal(fs.existsSync(path.join(tmp, 'override.txt')), false, 'end removes override');
  } finally {
    ui.close(); await agent.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('direct mode writes the battle setting and the trigger, launches the game, and cleans up', { timeout: 15000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6bridge-'));
  let launches = 0;
  const agent = await new Agent({ modDir: tmp, wsPort: 0, dllPort: 0, pollMs: 50, log: () => {}, direct: true,
    launch: async () => { launches++; } }).listen();
  const ui = client(`ws://127.0.0.1:${agent.wsPort}`); await ui.open();
  try {
    ui.send({ t: 'start', matchId: 'm2', key: 'k', me: 'SC6-AAAA-BBBB', seed: 9, side: 1, stage: 'STG003',
      players: [{ id: 'SC6-AAAA-BBBB', side: 1, char: 'taki' }, { id: 'SC6-CCCC-DDDD', side: 2, char: 'voldo' }] });
    const st = await ui.wait('status');
    assert.match(st.text, /straight into the battle/);
    const setting = JSON.parse(fs.readFileSync(path.join(tmp, 'direct_versus.json'), 'utf8'));
    assert.equal(setting.StageSetting.StageCode, 'STG003');
    assert.equal(setting.BattleRule.VersusType, 'PvP');
    assert.equal(fs.readFileSync(path.join(tmp, 'sc6probe_direct.txt'), 'utf8'), 'match=m2\n');
    assert.equal(fs.readFileSync(path.join(tmp, 'override.txt'), 'utf8'), 'left=2\nright=4\nseed=9\n');
    assert.equal(launches, 1);
    ui.send({ t: 'end' });
    await sleep(200);
    assert.equal(fs.existsSync(path.join(tmp, 'sc6probe_direct.txt')), false, 'end removes an unclaimed trigger');
  } finally {
    ui.close(); await agent.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('direct setting keeps the recorded stage unless a valid stage code is given', () => {
  assert.equal(JSON.parse(directSetting({})).StageSetting.StageCode, 'STG018');
  assert.equal(JSON.parse(directSetting({ stage: 'x; rm' })).StageSetting.StageCode, 'STG018');
});

test('a match that never links is logged with the reason', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6nolink-')), lines = [];
  const agent = await new Agent({ modDir: tmp, wsPort: 0, dllPort: 0, pollMs: 50, linkTimeoutMs: 300, log: l => lines.push(l) }).listen();
  try {
    const start = id => agent.start({ t: 'start', matchId: id, key: 'k', me: 'A', side: 1, seed: 1, players: [{ id: 'A', side: 1, char: 'mitsurugi' }, { id: 'B', side: 2, char: 'mitsurugi' }], rendezvous: { host: '127.0.0.1', port: 9 } });
    await start('nolink1'); await sleep(1200);
    assert.ok(lines.some(l => l.includes('match nolink1: no link after 0 s (the lobby did not introduce the opponent)')), lines.join('\n'));
    agent.end('test');
    await start('nolink2'); agent.setPeer({ address: '127.0.0.1', port: 9 }, 'B'); await sleep(1200);
    assert.ok(lines.some(l => l.includes('match nolink2: no link after 0 s (the opponent did not answer)')), lines.join('\n'));
  } finally { agent.end('test'); await agent.close(); }
});
