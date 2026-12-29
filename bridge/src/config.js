// SPDX-License-Identifier: MIT
// Launcher config for installed builds: <app dir>/config.json (written by the installer) holds the lobby server
// address; the version is stamped here by installer/build.ps1. Env vars still win, for development.
import fs from 'node:fs';
import path from 'node:path';

export const VERSION = '0.3.20-alpha';
// Build stamp (version guard): bump with SC6_NETCODE (hook/sc6hook.c), MOD_NETCODE (main.lua) and NETCODE (rust-server
// hub/mod.rs) whenever the netcode, input format, control files or the bridge protocol change. A test checks they agree.
export const NETCODE = 1;
// the public Conventus lobby (DigitalOcean droplet); set SC6_LOBBY=ws://localhost:7460/ws to use a local dev server
export const DEFAULT_LOBBY = 'wss://conventus-sc6.duckdns.org/ws';
// The same lobby's old unencrypted address (0.3.11 and older): passwords and session tokens crossed the internet in
// plain text there, so a saved copy of it is read as the encrypted address (security review 2026-12-21).
export const OLD_LOBBY = 'ws://159.89.53.1:7460/ws';
export const upgradeLobby = url => url === OLD_LOBBY ? DEFAULT_LOBBY : url;

/** @returns {{lobby: string, version: string}} */
export function loadConfig(dir, env = process.env) {
  let file = {};
  // a UTF-8 BOM (Windows PowerShell 5.1 writes one) would break JSON.parse
  try { file = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8').replace(/^﻿/, '')) ?? {}; } catch {}
  const lobby = env.SC6_LOBBY || upgradeLobby(typeof file.lobby === 'string' && file.lobby) || DEFAULT_LOBBY;
  return { lobby, version: VERSION };
}
