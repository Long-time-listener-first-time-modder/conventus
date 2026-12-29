// SPDX-License-Identifier: MIT
// Worker thread for extractMusic (see extract.js).
import { parentPort, workerData } from 'node:worker_threads';
import { extractMusic } from './extract.js';

try { parentPort.postMessage({ manifest: extractMusic(workerData) }); } catch (e) { parentPort.postMessage({ error: e.message }); }
