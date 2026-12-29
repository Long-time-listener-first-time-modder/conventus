// SPDX-License-Identifier: MIT
// Writes docs/theme-template/ (README.md, theme.json, preview.html) from the launcher's own list of themeable values
// (ui/themes.js TOKENS), so the template can never miss one. Run:  node tools/make_theme_template.js
// A test (bridge/test/theme-template.test.js) fails when the committed files are out of date.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOKENS, LIMITS, BUILTIN } from '../ui/themes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = path.join(ROOT, 'docs', 'theme-template');

/** Which part of the launcher each value paints (the "schematic"). */
export const PARTS = {
  panel: 'Frames and panels (every boxed area), dialogs, the top bar',
  button: 'Buttons and menu entries at rest (a fade from this colour to nothing on menu entries)',
  buttonHover: 'Buttons, menu entries and table rows while the mouse is over them',
  selected: 'The selected tab, the gold primary buttons, the keyboard / gamepad focus outline and frame corners',
  selectedText: 'Text on a selected tab and on a primary button',
  highlight: 'Highlighted words: key names and emphasis in hints and messages',
  border: 'Frame lines, table lines, small plates and pills',
  text: 'Normal text and the names on menu entries',
  muted: 'Quiet text: descriptions under menu entries, hints, switches',
  title: 'Screen titles, the SOULCALIBUR title lettering, dialog headings, timers',
  outline: 'The thin outline around all text (keeps it readable on any background)',
  glow: 'A soft glow behind titles; transparent by default',
  font: 'Every piece of text: "game" (the game\'s own title serif, from the player\'s files) or the name of a font installed on the player\'s PC',
  fontFile: 'The font\'s own file inside the theme, so players see it without installing it. The launcher\'s editor adds it for fonts whose maker allows sharing; otherwise pick a file you may share',
  scene: 'The picture behind everything: crimson moon, moonlit campfire, your own picture or plain',
  dim: 'How much the background is darkened (0 = not at all, 0.9 = nearly black)',
  background: 'Your own background picture (used when Background is "My picture")',
  video16: 'A video behind everything, for 16:9 screens (used when Background is "My video"). The launcher plays the one nearest to the window\'s shape, without sound, over and over; it stands still while the game is in front',
  video21: 'The same, for 21:9 screens',
  video48: 'The same, for 48:9 screens',
  panelShape: 'The corners of every panel and dialog',
  panelCorner: 'How big those corners are, in pixels (not for square panels)',
  cornerMarks: 'The gold brackets and studs at the corners of square panels',
  buttonShape: 'The shape of buttons and menu entries',
  buttonCorner: 'How far buttons slant, or how big their corners are, in pixels',
  buttonFinish: 'Plain plates, or brush strokes in the theme\'s own colours like the default look (the shape and border of buttons are then the paint\'s)',
  borderWidth: 'How thick the lines around panels and buttons are, in pixels (0 = none)',
  layout: 'Where the blocks of each screen sit and how big they are. Made with Layout > Arrange screens in the launcher\'s editor',
  music: 'The menu music, instead of the game\'s',
  soundMove: 'Sound when the selection moves',
  soundDecide: 'Sound when you select',
  soundCancel: 'Sound when you go back',
  soundTab: 'Sound when you change tab',
  soundTick: 'Sound of the countdown (character select timer)',
  soundFire: 'Sound of the fire when a challenger is found',
};

const KIND_TEXT = {
  color: 'colour: `#rrggbb`, `#rrggbbaa`, `rgb(r,g,b)` or `rgba(r,g,b,a)`',
  font: 'font: `game` or an installed font\'s name',
  choice: 'one of the choices listed',
  number: 'number',
  file: 'file name of a file in the theme (see "Files")',
  layout: 'layout: made in the launcher (Layout > Arrange screens)',
};

function constraint(t) {
  if (t.kind === 'choice') return t.choices.map(([id, l]) => `\`${id}\` (${l})`).join(', ');
  if (t.kind === 'number') return `${t.min} to ${t.max}`;
  if (t.kind === 'file') return { video: 'MP4 (H.264) or WebM, up to 100 MB', font: 'TTF, OTF, WOFF or WOFF2, up to 8 MB', image: 'PNG, JPG or WebP, up to 8 MB', sound: 'OGG, MP3 or WAV, up to 4 MB', music: 'OGG, MP3 or WAV, up to 20 MB' }[t.ext];
  return '';
}

export function templateJson() {
  const values = {};
  for (const t of TOKENS) if (t.kind !== 'file') values[t.key] = t.def;
  return JSON.stringify({ format: 1, name: 'My theme', author: 'Your name', values }, null, 2) + '\n';
}

export function readme() {
  const rows = TOKENS.map(t => `| \`${t.key}\` | ${t.label} | ${KIND_TEXT[t.kind].split(':')[0]} | ${t.def === undefined ? 'none' : `\`${t.def}\``} | ${PARTS[t.key] ?? ''}${constraint(t) ? ` (${constraint(t)})` : ''} |`).join('\n');
  return `# Conventus theme template

A theme changes how the launcher looks and sounds: colours, text, background, music and sounds. It is a single
\`.sc6theme\` file you can share; anyone installs it from **Options > Launcher > Install theme** (or by dropping the file
into \`%LOCALAPPDATA%\\SC6Netplay\\themes\`, which works with a gamepad too).

**Only use art and sound you made or have the right to share. Never put pictures, sounds, music or fonts taken from the
game (or any other game) in a theme.**

> This page is generated from the launcher's own list of settings (\`node tools/make_theme_template.js\`), so it always
> lists every setting the launcher knows. Try colours live in [preview.html](preview.html) (open it in a browser).

## Two ways to make a theme

1. **In the launcher (easiest).** Options > Launcher > Make theme. Change the colours with swatches or by typing,
   pick a background, add your own pictures and sounds, then Export to get the \`.sc6theme\` file.
2. **By hand.** Copy [theme.json](theme.json), change the values, put your own files next to it, and zip them (the zip's
   extension must be \`.sc6theme\`; \`theme.json\` must be at the top of the zip, not inside a folder). Check the result in
   [preview.html](preview.html) first.

## theme.json

\`\`\`json
{ "format": 1, "name": "My theme", "author": "Your name", "values": { "title": "#e6c36f", "scene": "campfire" } }
\`\`\`

- \`format\` is always \`1\`. \`name\` is required (40 characters at most); \`author\` is optional.
- \`values\` only needs the settings you want to change. Everything left out keeps the **Default** theme's value.
- A setting with an unusable value, or one the launcher does not know, is ignored (the rest of the theme still loads).

## Every setting

| Key | Name in the editor | Kind | Default | What it changes |
| --- | --- | --- | --- | --- |
${rows}

Colours accept transparency (\`rgba(…, 0.4)\`). The Default look is see-through panels over the background; the built-in
**Dark** theme (${BUILTIN.dark.name}) is the launcher's older solid look and cannot be changed.

## Files

- A setting of kind *file* names a file inside the theme, e.g. \`"background": "moon.png"\`. File names: letters, digits,
  \`_ . - space\`, up to 64 characters, no folders.
- Limits: pictures ${LIMITS.image >> 20} MB each, videos ${LIMITS.video >> 20} MB each, sounds ${LIMITS.sound >> 20} MB, music ${LIMITS.music >> 20} MB, ${LIMITS.total >> 20} MB for the whole theme.
- To use your picture, set \`"scene": "image"\` and \`"background": "yourfile.png"\`. Use a wide picture (16:9, 1920x1080 is plenty).
  Raise \`dim\` if text is hard to read on it.

## The parts of the launcher

\`\`\`
+-----------------------------------------------------------+
|  top bar (panel, border)                    name · rating |
+-----------------------------------------------------------+
|  TITLE (title, outline, glow)                             |
|  +--------------------------------------+  background     |
|  | panel + border                       |  (scene / dim / |
|  |  [ Menu entry: text on button ]      |   background)   |
|  |    quiet description (muted)         |                 |
|  |  [ Menu entry, pointed at: buttonHover ]               |
|  |  [ Selected tab / primary: selected + selectedText ]   |
|  +--------------------------------------+                 |
+-----------------------------------------------------------+
   all text: font · highlighted words: highlight
   sounds: move / select / back / tab / countdown / fire · music
\`\`\`

## Sharing

Export the \`.sc6theme\` from the launcher (or zip it yourself), and post it where the community shares mods. Players
install it from Options > Launcher > Install theme, or by dropping it in the themes folder. Delete it there to remove it.
`;
}

export function previewHtml() {
  const tokens = TOKENS.map(({ key, kind, label, def, choices, min, max }) => ({ key, kind, label, def, choices, min, max }));
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Conventus theme preview</title>
<style>
  body { margin: 0; font: 16px/1.4 Georgia, serif; background: #0c0a10; color: #ddd; }
  header { padding: 14px 20px; background: #15121c; border-bottom: 1px solid #333; display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  header h1 { font-size: 18px; margin: 0; flex: 1; }
  textarea { width: 100%; height: 180px; background: #0c0a10; color: #cfe; border: 1px solid #444; font: 13px monospace; box-sizing: border-box; }
  .wrap { display: grid; grid-template-columns: 340px 1fr; min-height: calc(100vh - 56px); }
  aside { padding: 14px; background: #15121c; border-right: 1px solid #333; }
  #msg { font-size: 13px; color: #e9a; min-height: 2.6em; }
  #stage { position: relative; padding: 28px; overflow: hidden; background: radial-gradient(900px 500px at 70% 20%, #7a1414, #1a0b16 55%, #07050a); }
  #stage::after { content: ''; position: absolute; inset: 0; background: rgba(0,0,0,var(--t-dim)); pointer-events: none; }
  #stage > * { position: relative; z-index: 1; }
  #stage, #stage * { font-family: var(--t-font); text-shadow: 1px 0 0 var(--t-outline), -1px 0 0 var(--t-outline), 0 1px 0 var(--t-outline), 0 -1px 0 var(--t-outline); }
  .bar { background: var(--t-panel); border-bottom: 3px double var(--t-border); padding: 8px 14px; margin: -28px -28px 20px; color: var(--t-text); display: flex; justify-content: space-between; }
  .ttl { color: var(--t-title); font-size: 44px; font-weight: 700; letter-spacing: .08em; margin: 0 0 14px; text-shadow: 0 0 14px var(--t-glow), 1px 1px 0 var(--t-outline); }
  .panel { background: var(--t-panel); border: 3px double var(--t-border); padding: 16px; max-width: 520px; margin-bottom: 18px; color: var(--t-text); }
  .panel h2 { color: var(--t-title); margin: 0 0 10px; font-size: 22px; }
  .item { display: block; width: 100%; text-align: left; padding: 10px 14px; margin: 6px 0; border: 0; color: var(--t-text); background: linear-gradient(90deg, var(--t-button), transparent); font-size: 18px; }
  .item.hover { background: linear-gradient(90deg, var(--t-buttonHover), transparent); }
  .item small { display: block; color: var(--t-muted); font-size: 14px; }
  .tabs { display: flex; gap: 6px; margin: 10px 0; }
  .tab { padding: 6px 14px; border: 1px solid var(--t-border); background: var(--t-button); color: var(--t-text); }
  .tab.on { background: var(--t-selected); color: var(--t-selectedText); text-shadow: none; }
  .btn { padding: 7px 16px; border: 1px solid var(--t-border); background: var(--t-button); color: var(--t-text); }
  .btn.gilt { border-color: var(--t-selected); background: var(--t-selected); color: var(--t-selectedText); text-shadow: none; }
  .hl { color: var(--t-highlight); }
  .muted { color: var(--t-muted); }
  .tag { position: absolute; right: 8px; top: 8px; font: 11px monospace; color: #fff; background: rgba(0,0,0,.6); padding: 1px 5px; text-shadow: none; }
  .p { position: relative; }
</style></head>
<body>
<header><h1>Conventus theme preview</h1><span>Paste a theme.json below, or open one:</span><input type="file" id="file" accept=".json,application/json"></header>
<div class="wrap">
  <aside>
    <textarea id="json" spellcheck="false"></textarea>
    <p id="msg"></p>
    <p class="muted" style="font-size:13px">Shows the colours, text outline, glow, darkening and font. The background scene, your own picture, music and sounds are only seen in the launcher itself.</p>
  </aside>
  <div id="stage">
    <div class="bar"><span>Conventus</span><span>Fighter · 1500 Gold</span></div>
    <div class="ttl">SOULCALIBUR</div>
    <div class="panel p"><span class="tag">panel + border</span>
      <h2>Menu <span class="muted" style="font-size:14px">(title)</span></h2>
      <button class="item p"><span class="tag">button · text</span>Casual<small>Quick matches, lobbies, practice. (muted)</small></button>
      <button class="item hover p"><span class="tag">buttonHover</span>Ranked<small>Rated games, pointed at.</small></button>
      <div class="tabs"><span class="tab on p"><span class="tag">selected</span>Purist</span><span class="tab">No Holds Barred</span></div>
      <p>Press <span class="hl">A</span> to select, <span class="hl">B</span> to go back. <span class="muted">Quiet hint text.</span></p>
      <button class="btn">Cancel</button> <button class="btn gilt">Join the queue</button>
    </div>
  </div>
</div>
<script>
const TOKENS = ${JSON.stringify(tokens)};
const GAME_FONT = "Georgia, 'Times New Roman', serif";
const $ = s => document.querySelector(s);
const def = Object.fromEntries(TOKENS.filter(t => t.def !== undefined).map(t => [t.key, t.def]));
function apply(text) {
  let j; try { j = JSON.parse(text); } catch (e) { $('#msg').textContent = 'Not valid JSON: ' + e.message; return; }
  const notes = [], v = { ...def };
  if (!j.name) notes.push('the theme has no name');
  for (const [k, val] of Object.entries(j.values || {})) {
    const t = TOKENS.find(x => x.key === k);
    if (!t) { notes.push('unknown setting "' + k + '" is ignored'); continue; }
    if (t.kind === 'file' || t.kind === 'layout') continue;
    const ok = t.kind === 'color' ? CSS.supports('color', val) : t.kind === 'number' ? typeof val === 'number' && val >= t.min && val <= t.max
      : t.kind === 'choice' ? t.choices.some(c => c[0] === val) : typeof val === 'string';
    if (!ok) { notes.push('setting "' + k + '" has an unusable value and is ignored'); continue; }
    v[k] = val;
  }
  const s = $('#stage').style;
  for (const t of TOKENS) if (t.kind === 'color') s.setProperty('--t-' + t.key, v[t.key]);
  s.setProperty('--t-font', v.font === 'game' ? GAME_FONT : "'" + v.font + "', " + GAME_FONT);
  s.setProperty('--t-dim', v.dim);
  $('#msg').textContent = notes.length ? notes.join('; ') : 'Looks fine.';
}
const start = ${JSON.stringify(templateJson())};
$('#json').value = start; apply(start);
$('#json').addEventListener('input', e => apply(e.target.value));
$('#file').addEventListener('change', async e => { const f = e.target.files[0]; if (f) { const t = await f.text(); $('#json').value = t; apply(t); } });
</script></body></html>
`;
}

export const FILES = () => ({ 'README.md': readme(), 'theme.json': templateJson(), 'preview.html': previewHtml() });

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, text] of Object.entries(FILES())) fs.writeFileSync(path.join(OUT, name), text);
  console.log('wrote', Object.keys(FILES()).join(', '), 'to', OUT);
}
