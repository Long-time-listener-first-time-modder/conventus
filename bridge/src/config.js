// Launcher config for installed builds: <app dir>/config.json (written by the installer) holds the lobby server
// address; the version is stamped here by installer/build.ps1. Env vars still win, for development.
import fs from 'node:fs';
import path from 'node:path';

export const VERSION = '0.2.0-alpha';
// Build stamp (version guard): bump with SC6_NETCODE (hook/sc6hook.c), MOD_NETCODE (main.lua) and NETCODE (rust-server
// hub/mod.rs) whenever the netcode, input format, control files or the bridge protocol change. A test checks they agree.
export const NETCODE = 1;
const DEFAULT_LOBBY = 'ws://localhost:7460/ws';

/** @returns {{lobby: string, version: string}} */
export function loadConfig(dir, env = process.env) {
  let file = {};
  // a UTF-8 BOM (Windows PowerShell 5.1 writes one) would break JSON.parse
  try { file = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8').replace(/^﻿/, '')) ?? {}; } catch {}
  const lobby = env.SC6_LOBBY || (typeof file.lobby === 'string' && file.lobby) || DEFAULT_LOBBY;
  return { lobby, version: VERSION };
}
