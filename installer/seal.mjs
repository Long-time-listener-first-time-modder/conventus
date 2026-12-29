// SPDX-License-Identifier: MIT
// node seal.mjs <staged app folder> <key file>: writes launcher.seal (bridge/src/launcherproof.js) and checks it.
import fs from 'node:fs';
import path from 'node:path';
import { launcherKey, makeSeal } from '../bridge/src/launcherproof.js';
const [dir, keyFile] = process.argv.slice(2), key = fs.readFileSync(keyFile, 'utf8').trim();
fs.writeFileSync(path.join(dir, 'launcher.seal'), makeSeal(dir, key));
if (launcherKey(dir) !== key) throw new Error('the seal does not give the key back');
console.log('launcher sealed');
