// SPDX-License-Identifier: MIT
// Loads the Rust core (rust-server/node, built by rust-server/build-addon.ps1) for the JS facades.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const native = require('./sc6.node');
