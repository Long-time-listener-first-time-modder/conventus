// SPDX-License-Identifier: MIT
// `npm start`: runs the Rust lobby server (rust-server/, binary conventus-server) with this environment.
// The server itself is no longer JavaScript; this file only finds and starts the binary. Build it once with:
//   cd rust-server && cargo build --release -p conventus-server
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(here, '..', '..', 'rust-server', 'target', 'release', process.platform === 'win32' ? 'conventus-server.exe' : 'conventus-server');
if (!fs.existsSync(exe)) {
  console.error(`Lobby server binary not found: ${exe}\nBuild it with:  cd rust-server && cargo build --release -p conventus-server`);
  process.exit(1);
}
const env = { ...process.env };
// the old Node defaults: accounts in server/data, the UI from ../ui (so UI edits show without a rebuild)
env.SC6_DATA ??= path.join(here, '..', 'data', 'accounts.json');
env.SC6_UI ??= path.join(here, '..', '..', 'ui');
env.SC6_EXIT_WITH_PARENT = String(process.pid);   // the binary exits with this wrapper, also when it is killed
const child = spawn(exe, process.argv.slice(2), { env, stdio: "inherit" });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', code => process.exit(code ?? 0));
