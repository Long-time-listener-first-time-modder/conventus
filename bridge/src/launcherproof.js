// SPDX-License-Identifier: MIT
// The official launcher's proof to the public lobby server. The server sends a random nonce with its hello; the launcher
// answers HMAC-SHA256(key, nonce). The key is not in the public source: installer/build.ps1 puts it into the package as
// launcher.seal, mixed with a hash of the launcher's files, so a launcher whose files were changed gets a wrong key.
// This stops forks and edited launchers from simply connecting; someone who takes an installed launcher apart can still
// find the key, so it can be changed with a release (SC6_LAUNCHER_KEY on the server takes several).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PARTS = ['bridge/src', 'ui', 'server/src', 'hook/out', 'game'];
const sha = (...parts) => { const h = crypto.createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const xor = (a, b) => Buffer.from(a.map((x, i) => x ^ b[i]));

function list(dir, rel) {
  let es = []; try { es = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch {}
  return es.flatMap(e => e.isDirectory() ? list(dir, `${rel}/${e.name}`) : [`${rel}/${e.name}`]);
}
const digest = (dir, files) => sha('conventus-seal\n', ...files.map(f => `${f}\0${sha(fs.readFileSync(path.join(dir, f))).toString('hex')}\n`));

/** The text of launcher.seal for a staged app folder; key = 64 hex digits. */
export function makeSeal(dir, key) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('the launcher key must be 64 hex digits');
  const files = PARTS.flatMap(p => list(dir, p)).sort();
  return JSON.stringify({ files, seal: xor(Buffer.from(key, 'hex'), digest(dir, files)).toString('hex') });
}

/** The key of this launcher: from the package's seal, or a developer's installer/launcher.key; null without either. */
export function launcherKey(dir) {
  try {
    const { files, seal } = JSON.parse(fs.readFileSync(path.join(dir, 'launcher.seal'), 'utf8'));
    return xor(Buffer.from(seal, 'hex'), digest(dir, files)).toString('hex');
  } catch {}
  try { return fs.readFileSync(path.join(dir, 'installer', 'launcher.key'), 'utf8').trim() || null; } catch { return null; }
}

export const proofFor = (nonce, key) => key && /^[\w-]{1,64}$/.test(nonce ?? '')
  ? crypto.createHmac('sha256', key).update('conventus-launcher:' + nonce).digest('hex') : null;
