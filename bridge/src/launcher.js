// SC6 Netplay launcher: the bridge agent + the launcher UI in an Edge app window + the game preloaded in the background.
//   npm run launcher        (SC6_LOBBY=ws://host:7460/ws, SC6_MOD_DIR, SC6_BRIDGE_PORT as for the bridge)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Agent, DEFAULT_MOD_DIR, gameProcess, launchGame } from './agent.js';
import { ROOT, spawnPractice } from './practice.js';

const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'];
const PROFILE = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'launcher');

const modDir = process.env.SC6_MOD_DIR ?? DEFAULT_MOD_DIR;
const agent = new Agent({
  modDir,
  wsPort: Number(process.env.SC6_BRIDGE_PORT ?? 7462),
  dllPort: Number(process.env.SC6_DLL_PORT ?? 7471),
  netcode: process.env.SC6_NETCODE === 'lockstep' ? 'lockstep' : 'ggpo',
  direct: true,
  launch: launchGame,
  uiDir: path.join(ROOT, 'ui'),
  lobbyUrl: process.env.SC6_LOBBY ?? 'ws://localhost:7460/ws',
  gameProcess,
  windowControl: true,
  spawnPractice,
});

await agent.listen();
const url = `http://127.0.0.1:${agent.wsPort}/`;

// preload: the mod parks the game on its main menu; the DLL keeps the window hidden until a battle starts
// SC6_NO_GAME=1: UI only (no game launch, no Edge window) - for working on the launcher screens
const noGame = process.env.SC6_NO_GAME === '1';
if (noGame) {
  agent.log('bridge: SC6_NO_GAME=1 - not starting the game');
} else if (fs.existsSync(modDir)) {
  agent.setWindow('hide');
  if (!(await gameProcess())) fs.writeFileSync(path.join(modDir, 'sc6probe_park.txt'), 'park\n');
  await launchGame(agent.log);
} else {
  agent.log(`bridge: mod folder not found (${modDir}) - the launcher runs without the game`);
}

// SC6_NO_EDGE=1: no Edge window (the UI is opened elsewhere, e.g. for automated tests)
const edge = noGame || process.env.SC6_NO_EDGE === '1' ? null : EDGE.find(p => fs.existsSync(p));
if (edge) {
  fs.mkdirSync(PROFILE, { recursive: true });
  spawn(edge, [`--app=${url}`, `--user-data-dir=${PROFILE}`, '--window-size=1280,760', '--no-first-run'], { detached: true, stdio: 'ignore' }).unref();
} else {
  agent.log(noGame || process.env.SC6_NO_EDGE === '1' ? `bridge: no launcher window - open ${url} in a browser`
    : `bridge: Microsoft Edge not found - open ${url} in a browser`);
}
agent.log(`launcher: ${url}`);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => agent.close().then(() => process.exit(0)));
