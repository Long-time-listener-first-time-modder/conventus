// The burnt foot of the fighters' names on the VS screen: a thin charred edge over the white lettering (style.css .vs-char i, clipped to
// the letters). Below a ragged line each letter is cracked charcoal with a little ember left in it; the line is black ash with a
// narrow brown scorch above. Every letter burns along its own lower end (a g at its tail). Drawn once, here; no picture file.

/** The picture's size in ems of the name, how far down the burnt line runs in it, and how much of the name's height is burnt. */
export const CHAR = { w: 12, h: 0.5, line: 0.12, part: 0.05 };

const hash = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const ease = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = ease(0, 1, x - i), v = ease(0, 1, y - j);
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
}
const rough = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1 + 9, y * 2.1) * 0.28 + noise(x * 4.3, y * 4.3 + 5) * 0.17;
/** Plates of random shape, size 1: how far from the nearest crack (0 = in it), and the plate's own number 0..1. */
function plates(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  let d1 = 9, d2 = 9, id = 0;
  for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
    const dx = a + 0.1 + hash(a, b) * 0.8 - x, dy = b + 0.1 + hash(a + 57, b + 13) * 0.8 - y, d = Math.hypot(dx, dy);
    if (d < d1) { d2 = d1; d1 = d; id = hash(a + 7, b + 91); } else if (d < d2) d2 = d;
  }
  return [d2 - d1, id];
}
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const SOOT = [17, 11, 10], DEEP = [64, 20, 11], EMBER = [124, 40, 14], BRIGHT = [158, 62, 22], SCORCH = [110, 58, 22];

/** One point of it (x, y in ems): [r, g, b, a], a 0..1. */
export function charAt(x, y) {
  const line = CHAR.line + (rough(x * 5, 3) - 0.5) * 0.05 + (rough(x * 22, 8) - 0.5) * 0.03, d = y - line;   // below the line: burnt
  if (d < -0.06) return [0, 0, 0, 0];
  const wx = x + (noise(x * 9, y * 9) - 0.5) * 0.02, wy = y + (noise(x * 9 + 40, y * 9) - 0.5) * 0.02;
  if (d < 0) {                                                      // scorched metal just above it
    const ash = ease(-0.014, -0.002, d), brown = ease(-0.055, 0, d) ** 1.5 * (0.4 + 0.6 * rough(x * 9, y * 9));
    return [...mix(SCORCH, SOOT, ash), Math.max(brown * 0.8, ash)];
  }
  const [gap, id] = plates(wx * 19, wy * 19), patch = rough(x * 2.2 + 70, y * 3);
  const heat = (0.35 + id * 0.65) * ease(0, 0.02, d) * (0.35 + 1.1 * ease(0.3, 0.6, patch)) * (0.7 + 0.5 * ease(0.1, 0.6, gap));
  let c = heat < 0.45 ? mix(DEEP, EMBER, heat / 0.45) : mix(EMBER, BRIGHT, Math.min(1, (heat - 0.45) / 0.45));
  c = mix(SOOT, c, ease(0.0, 0.16, heat));
  return [...mix(SOOT, c, ease(0.05, 0.2, gap)), 1];
}

/** Where the picture starts in one letter (ems from the top of its line), so that the burnt line runs `part` of the name's height above the
 *  letter's lower end. m: the letter's measureText at `size` px; tall: the name's height in ems. */
export function letterBurn(m, size, tall) {
  const up = m.fontBoundingBoxAscent / size, down = m.fontBoundingBoxDescent / size, base = (1 - up - down) / 2 + up;   // the baseline, in a line 1 em high
  return base + m.actualBoundingBoxDescent / size - tall * CHAR.part - CHAR.line;
}
/** Splits a name into its letters, each with its own burnt edge. */
export function burnName(el) {
  const name = el.textContent;
  try {
    const g = document.createElement('canvas').getContext('2d'), c = getComputedStyle(el), size = 100;
    g.font = `${c.fontWeight} ${size}px ${c.fontFamily}`;
    const all = g.measureText(name), tall = (all.actualBoundingBoxAscent + Math.max(0, g.measureText('H').actualBoundingBoxDescent)) / size;
    el.replaceChildren(...[...name].map((ch, k) => {
      const i = document.createElement('i'); i.textContent = ch;
      i.style.setProperty('--at', `${letterBurn(g.measureText(ch), size, tall).toFixed(3)}em`); i.style.setProperty('--from', `${-(k * 1.37 % (CHAR.w - 2)).toFixed(2)}em`);
      return i;
    }));
  } catch { el.textContent = name; }
}

/** Draws it and hands it to the style sheet as --char. px: pixels per em. Without it the names are plain white. */
export function drawChar(root = document.documentElement, px = 200) {
  try {
    const w = Math.round(CHAR.w * px), h = Math.round(CHAR.h * px), cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = cv.getContext('2d'), im = g.createImageData(w, h);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const c = charAt(x / px, y / px);
      im.data[o] = c[0]; im.data[o + 1] = c[1]; im.data[o + 2] = c[2]; im.data[o + 3] = c[3] * 255;
    }
    g.putImageData(im, 0, 0);
    cv.toBlob(b => { if (b) root.style.setProperty('--char', `url("${URL.createObjectURL(b)}")`); });
  } catch {}
}
