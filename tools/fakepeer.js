// Fake opponent PC for testing sc6hook.dll netplay in the real game on one machine.
// Stands where the bridge would be (127.0.0.1:PORT), switches the DLL into netplay mode, and answers every INPUT packet
// from the DLL with the "remote player's" inputs for the same frames, taken from a pattern keyed on the frame number:
//   frame gt -> PATTERN[floor(gt / PHASE) % PATTERN.length]
// Usage: node tools/fakepeer.js --mod <mod folder> [--port 7471] [--side 1] [--delay 3] [--seconds 120] [--phase 240]
//
// --as-dll --bridge <port>: instead of standing where the bridge is, stand where the OPPONENT'S GAME DLL is. Registers
// with a bridge agent's DLL socket (HELLO every second), never writes a control file, and answers the inputs that the
// bridges relay from the real game with the pattern. Used for a full single-PC rehearsal: real game + agent A,
// lobby, UDP link, agent B + this fake DLL.
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv;
const opt = (name, def) => { const i = argv.indexOf('--' + name); return i > 0 ? argv[i + 1] : def; };
const modDir = opt('mod', 'E:\\Game Libraries\\SteamLibrary\\steamapps\\common\\SoulcaliburVI\\SoulcaliburVI\\Binaries\\Win64\\ue4ss\\Mods\\SC6NetplayProbe');
const port = Number(opt('port', 7471)), side = Number(opt('side', 1)), delay = Number(opt('delay', 3));
const seconds = Number(opt('seconds', 120)), phase = Number(opt('phase', 240));
const PATTERN = [0x8, 0x400, 0x0];
const remoteBits = gt => PATTERN[Math.floor(gt / phase) % PATTERN.length];

const asDll = argv.includes('--as-dll');
const bridgePort = Number(opt('bridge', 7472));
const ctl = path.join(modDir, 'sc6hook_ctl.txt');
const writeCtl = text => { if (asDll) return; fs.writeFileSync(ctl + '.tmp', text); fs.renameSync(ctl + '.tmp', ctl); };
const stats = { hello: 0, inputPkts: 0, answered: 0, lastRound: null, lastGt: null };
let dll = null;

const sock = dgram.createSocket('udp4');
sock.on('message', (buf, rinfo) => {
  if (buf.length < 4 || buf[0] !== 0x53 || buf[1] !== 0x36 || buf[2] !== 1) return;
  dll = { address: rinfo.address, port: rinfo.port };
  if (buf[3] === 1) { stats.hello++; return; }
  if (buf[3] !== 2 || buf.length < 13) return;
  const round = buf.readInt32LE(4), first = buf.readInt32LE(8), n = buf[12];
  stats.inputPkts++; stats.lastRound = round; stats.lastGt = first + n - 1;
  const out = Buffer.alloc(13 + 4 * n);
  out[0] = 0x53; out[1] = 0x36; out[2] = 1; out[3] = 2;
  out.writeInt32LE(round, 4); out.writeInt32LE(first, 8); out[12] = n;
  for (let i = 0; i < n; i++) out.writeUInt32LE(remoteBits(first + i), 13 + 4 * i);
  sock.send(out, dll.port, dll.address);
  stats.answered++;
});
const patternText = `${PATTERN.map(v => '0x' + v.toString(16)).join('/')} x ${phase} frames`;
if (asDll) {
  sock.bind(0, '127.0.0.1', () => {
    const hello = Buffer.from([0x53, 0x36, 1, 1]);
    const sayHello = () => sock.send(hello, bridgePort, '127.0.0.1');
    sayHello();
    setInterval(sayHello, 1000).unref();
    console.log(`fakepeer: acting as the opponent's game DLL, registered with the bridge on 127.0.0.1:${bridgePort}; ` +
                `answers relayed inputs with ${patternText}`);
  });
} else {
  sock.bind(port, '127.0.0.1', () => {
    writeCtl(`mode=netplay side=${side} delay=${delay} bridge=${port} timeout=3000\n`);
    console.log(`fakepeer: listening 127.0.0.1:${port}; DLL switched to netplay side=${side} delay=${delay}; ` +
                `remote pattern ${patternText}`);
  });
}
const report = setInterval(() => console.log('fakepeer: ' + JSON.stringify(stats)), 10000);
setTimeout(() => {
  clearInterval(report);
  writeCtl('mode=off\n');
  console.log('fakepeer: done, DLL switched back to mode=off; ' + JSON.stringify(stats));
  process.exit(0);
}, seconds * 1000);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { writeCtl('mode=off\n'); process.exit(0); });
