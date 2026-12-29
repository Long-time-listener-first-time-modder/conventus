// SPDX-License-Identifier: MIT
// The fonts installed on this PC, for the theme editor's Font list (GET /fonts.json) and for packing the chosen one into a
// theme (GET /fonts/file?name=). Windows is asked once per launcher run. Symbol fonts (no a / A in them) are left out: the
// launcher could not be read in them. A font may be packed only when its own licence flag says "installable" (its maker lets
// anyone pass it on) and it is a single TTF / OTF file; most fonts that come with Windows are not.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FONT_NAME, LIMITS } from '../../ui/themes.js';

const PS = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName PresentationCore
foreach ($f in [Windows.Media.Fonts]::SystemFontFamilies) { try { $best = $null
  foreach ($t in $f.GetTypefaces()) { $g = $null
    if (-not $t.TryGetGlyphTypeface([ref]$g)) { continue }
    $plain = "$($t.Style)" -eq 'Normal' -and "$($t.Weight)" -eq 'Normal' -and "$($t.Stretch)" -eq 'Normal'
    if ($plain -or -not $best) { $best = $g }
    if ($plain) { break } }
  if ($best -and $best.CharacterToGlyphMap.ContainsKey(65) -and $best.CharacterToGlyphMap.ContainsKey(97)) {
    "$($f.Source)\`t$($best.EmbeddingRights)\`t$($best.FontUri.LocalPath)" } } catch {} }`;

/** Windows' answer, "name, tab, licence flag, tab, file" per line -> sorted [{ name, share, file }], each name once. */
export function parseFonts(text) {
  const seen = new Map();
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const [name = '', rights = '', file = ''] = line.split('\t').map(s => s.trim());
    if (FONT_NAME.test(name) && !seen.has(name)) seen.set(name, { name, share: /^Installable(ButNoSubsetting)?$/.test(rights) && /\.(ttf|otf)$/i.test(file), file });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

let asked = null;
/** -> Promise of the fonts; [] when Windows gave none (asked again next time). */
export function installedFonts(run = execFile) {
  asked ??= new Promise(res => run('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')],
    { timeout: 20000, windowsHide: true, maxBuffer: 4 << 20, encoding: 'utf8' }, (err, out) => res(parseFonts(out))))
    .then(list => { if (!list.length) asked = null; return list; });
  return asked;
}

/** GET /fonts.json: [{ name, share }]. GET /fonts/file?name=: the font's file, only one that may be shared. */
export async function serveFonts(res, url, fonts = installedFonts) {
  const list = await fonts();
  if (url.pathname === '/fonts.json') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(list.map(({ name, share }) => ({ name, share }))));
  }
  const f = list.find(x => x.share && x.name === url.searchParams.get('name'));
  try {
    if (!f || fs.statSync(f.file).size > LIMITS.font) throw new Error('not shareable');
    const data = fs.readFileSync(f.file);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Font-Ext': path.extname(f.file).slice(1).toLowerCase(), 'Cache-Control': 'no-store' });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
}
