// SPDX-License-Identifier: MIT
// Builds the test-only Node add-on (crate sc6-node) and copies it to server/src/sc6.node, where the JS facades
// (server/src/*.js) load it. Run by `npm test` in server/ and bridge/ (pretest). Needs Rust: https://rustup.rs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cargo = path.join(os.homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo');
try {
  execFileSync(fs.existsSync(cargo) ? cargo : 'cargo', ['build', '-p', 'sc6-node', '--release', '--quiet'], { cwd: here, stdio: 'inherit' });
} catch {
  console.error('Building the Rust core failed. Is Rust installed? See https://rustup.rs');
  process.exit(1);
}
const lib = { win32: 'sc6_node.dll', darwin: 'libsc6_node.dylib' }[process.platform] ?? 'libsc6_node.so';
fs.copyFileSync(path.join(here, 'target', 'release', lib), path.join(here, '..', 'server', 'src', 'sc6.node'));
