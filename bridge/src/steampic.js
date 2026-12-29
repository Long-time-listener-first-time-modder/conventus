// SPDX-License-Identifier: MIT
// steampic.js - the signed-in Steam user's profile picture from Steam's own cache on this PC (no Steam web request):
// HKCU\Software\Valve\Steam\ActiveProcess ActiveUser = account id; Steam ID = 76561197960265728 + it;
// <SteamPath>\config\avatarcache\<steamid>.png (184x184). Only the picture is used: never the Steam name or ID.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function regValue(key, name) {
  try {
    const out = execFileSync('reg', ['query', key, '/v', name], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const m = out.match(new RegExp(name + '\\s+REG_\\w+\\s+(.+)')); return m ? m[1].trim() : null;
  } catch { return null; }
}
const defaultUser = () => { const v = regValue('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser'); return v ? Number(v) : 0; };
const defaultDir = () => regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath');

/** The picture's path, or null (Steam not installed, nobody signed in, no cached picture). Reads the user each call. */
export function steamPicturePath({ readActiveUser = defaultUser, steamDir = defaultDir, exists = fs.existsSync } = {}) {
  let acc = 0; try { acc = Number(readActiveUser()) || 0; } catch {}
  if (acc <= 0) return null;
  const dir = typeof steamDir === 'function' ? steamDir() : steamDir; if (!dir) return null;
  const p = path.join(dir, 'config', 'avatarcache', (76561197960265728n + BigInt(acc)).toString() + '.png');
  return exists(p) ? p : null;
}

/** POST / DELETE <lobby origin>/avatar with the session token. Returns { ok, avatar } or { ok: false, error }. */
export async function avatarRequest({ lobby, token, data = null, fetchFn = fetch }) {
  try {
    const origin = new URL(lobby.replace(/^ws/, 'http')).origin;
    const res = await fetchFn(origin + '/avatar', { method: data ? 'POST' : 'DELETE', headers: { Authorization: 'Bearer ' + token },
      body: data ? Buffer.from(data, 'base64') : undefined, signal: AbortSignal.timeout(15000) });
    const b = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, avatar: b.avatar ?? null } : { ok: false, error: b.error ?? 'The server answered ' + res.status + '.' };
  } catch (e) { return { ok: false, error: e.message }; }
}
