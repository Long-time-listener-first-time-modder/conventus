// SPDX-License-Identifier: MIT
// avatar.js - player pictures (the Steam picture each launcher uploads to the lobby): the framed picture or a letter
// crest beside names, the id -> hash cache, the player's own upload, and the in-game copies (40x40 BGRA) for the DLL.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const known = new Map();                       // player id -> picture hash (null = none)
let origin = '';                               // the lobby's http(s) origin

export function setAvatarLobby(wsUrl) { try { origin = new URL(String(wsUrl).replace(/^ws/, 'http')).origin; } catch { origin = ''; } }
/** The lobby's http(s) origin (tournament icons, the public bracket address). */
export const lobbyOrigin = () => origin;
export function avatarUrl(id, hash) { return `${origin}/avatar/${encodeURIComponent(id)}?v=${encodeURIComponent(hash)}`; }
/** Remembers the pictures of any member / profile records seen (lobby lists, profiles, match players). */
export function noteAvatars(list) { for (const p of [].concat(list ?? [])) if (p?.id) known.set(p.id, p.avatar ?? null); }
export function avatarOf(id) { return known.get(id) ?? null; }

/** The framed picture, or the letter crest (no picture, or it fails to load). cls: 'sm' (lists, chat), 'md', 'lg'. */
export function avatarHtml(p, cls = 'sm') {
  const hash = p?.avatar !== undefined ? p.avatar : avatarOf(p?.id);
  const letter = esc((String(p?.username ?? p?.name ?? '?').trim()[0] ?? '?').toUpperCase());
  const img = hash && p?.id ? `<img src="${esc(avatarUrl(p.id, hash))}" alt="" loading="lazy" data-gone-on-error>` : '';
  return `<span class="av av-${cls}" aria-hidden="true"><b>${letter}</b>${img}</span>`;
}

/** FNV-1a 64 (16 hex) - the lobby's hash of a stored picture. */
export function picHash(bytes) {
  let h = 0xcbf29ce484222325n;
  for (const b of bytes) { h ^= BigInt(b); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, '0');
}
export const steamPictureOn = () => localStorage.getItem('sc6.steamPicture') !== '0';
export function setSteamPicture(on) { localStorage.setItem('sc6.steamPicture', on ? '1' : '0'); }

/** What to send for the player's own picture: null (nothing), {t:'avatar-delete'} or {t:'avatar-upload', data}. */
export function pictureAction({ on, mine, bytes }) {
  if (!on || !bytes) return mine ? { t: 'avatar-delete' } : null;
  return picHash(bytes) === mine ? null : { t: 'avatar-upload', data: btoa(String.fromCharCode(...bytes)) };
}

async function loadImage(src) { const i = new Image(); i.crossOrigin = 'anonymous'; i.src = src; await i.decode(); return i; }
/** The Steam picture as a 96x96 WebP (bytes), or null. */
async function steamWebp() {
  try {
    const img = await loadImage('/steam-picture?t=' + Date.now());
    const c = Object.assign(document.createElement('canvas'), { width: 96, height: 96 });
    c.getContext('2d').drawImage(img, 0, 0, 96, 96);
    const blob = await new Promise(r => c.toBlob(r, 'image/webp', 0.85));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch { return null; }
}
/** Uploads / deletes the player's own picture when needed (after login, on the Options switch). */
export async function syncMyPicture(S, lobby) {
  if (!S.me || !S.token || !S.bridge?.send) return;
  const on = steamPictureOn(), bytes = on ? await steamWebp() : null;
  const a = pictureAction({ on, mine: S.me.avatar ?? null, bytes });
  if (a) S.bridge.send({ ...a, token: S.token, lobby });
}
/** A player's picture as 40x40 BGRA, base64 (for the in-game overlay), or null. */
export async function pictureBgra(id) {
  const hash = avatarOf(id); if (!hash) return null;
  try {
    const img = await loadImage(avatarUrl(id, hash));
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 40 }), g = c.getContext('2d');
    g.drawImage(img, 0, 0, 40, 40);
    const d = g.getImageData(0, 0, 40, 40).data, out = new Uint8Array(d.length);
    for (let i = 0; i < d.length; i += 4) { out[i] = d[i + 2]; out[i + 1] = d[i + 1]; out[i + 2] = d[i]; out[i + 3] = d[i + 3]; }
    let s = ''; for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
    return btoa(s);
  } catch { return null; }
}
