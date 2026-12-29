// SPDX-License-Identifier: MIT
// Controllers that are not Xbox-type (XInput): their button numbers turned into the Xbox layout the launcher and the mod
// use. One setup serves both: ui/app.js reads the browser's raw numbers, hook/pads.inc.c reads the same numbers from
// Windows (HID button usage - 1, axis usage - 0x30: how Chromium numbers a controller it does not know).
// A source: b3 = button 3 · a4~ = axis 4 as a trigger (rests at one end) · a4+ / a4- = half of axis 4 · h9u/h9r/h9d/h9l =
// a direction of the hat on axis 9 · sticks: a0, or -a0 when it runs the other way.

export const BUTTONS = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'ls', 'rs', 'up', 'down', 'left', 'right'];
const STICKS = ['lx', 'ly', 'rx', 'ry'];
export const CONTROLS = [...BUTTONS, ...STICKS];
const DPAD = 'up=h9u down=h9d left=h9l right=h9r ', LSTICK = 'lx=a0 ly=a1 ', STICK2 = LSTICK + 'rx=a2 ry=a5';
const PS = 'a=b1 b=b2 x=b0 y=b3 lb=b4 rb=b5 lt=a3~ rt=a4~ back=b8 start=b9 ls=b10 rs=b11 ' + DPAD + STICK2;
const PLAIN = PS.replace('a3~', 'b6').replace('a4~', 'b7');
const BT = (lt, rt, back, start) => `a=b0 b=b1 x=b3 y=b4 lb=b6 rb=b7 lt=${lt} rt=${rt} ${back ? `back=${back} ` : ''}${start ? `start=${start} ` : ''}ls=b13 rs=b14 ` + DPAD + STICK2;
// Switch controllers are read by position (bottom button = A), as the browser gives them; the mod numbers their report the same way
const SWITCH = 'a=b0 b=b1 x=b2 y=b3 lb=b4 rb=b5 lt=b6 rt=b7 back=b8 start=b9 ls=b10 rs=b11 up=b12 down=b13 left=b14 right=b15 lx=a0 ly=a1 rx=a2 ry=a3';
const parse = line => Object.fromEntries(line.trim().split(' ').map(p => p.split('=')));

/** Controllers known without a setup: the numbers are those of Chromium's own table (device/gamepad, BSD licence). */
export const KNOWN = Object.fromEntries(Object.entries({
  '054c:05c4': PS, '054c:09cc': PS, '054c:0ba0': PS, '054c:0ce6': PS, '054c:0df2': PS, '054c:0e5f': PS, '2e95:7725': PS,
  '046d:c216': PLAIN, '046d:c218': PLAIN, '046d:c219': PLAIN, '0f0d:00c1': PLAIN,
  '045e:0b20': BT('a3~', 'a4~', 'b10', 'b11'), '045e:0b21': BT('a3~', 'a4~', 'b10', 'b11'), '045e:0b22': BT('a3~', 'a4~', 'b10', 'b11'),
  '1532:0900': BT('a4~', 'a3~', 'b10', 'b11'), '18d1:9400': BT('a4~', 'a3~', 'b10', 'b11'), '0955:7214': BT('a4~', 'a3~', 'b8', 'b5'),
  '0583:2060': 'a=b1 b=b0 x=b3 y=b2 lt=b4 rt=b5 back=b6 start=b7 up=a1- down=a1+ left=a0- right=a0+',
  '057e:2009': SWITCH, '057e:200e': SWITCH,
}).map(([id, line]) => [id, parse(line)]));

/** 'vvvv:pppp' of a browser gamepad's name (Chromium and Firefox write it differently), or null (an XInput pad). */
export function padId(name) {
  const m = /Vendor: ([0-9a-f]{4}) Product: ([0-9a-f]{4})/i.exec(name ?? '') ?? /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i.exec(name ?? '');
  return m ? `${m[1].padStart(4, '0')}:${m[2].padStart(4, '0')}`.toLowerCase() : null;
}
// what is printed on the buttons, by vendor: Sony, Scuf's PlayStation pads, Nintendo; Xbox letters on these other makes
const FAMILY = { '054c': 'ps', '2e95': 'ps', '057e': 'ns', '045e': 'xbox', '046d': 'xbox', '1532': 'xbox', '18d1': 'xbox', '0955': 'xbox' };
export const FAMILIES = ['auto', 'xbox', 'ps', 'ns', 'any'];
/** Whose icons a controller's prompts show: xbox, ps, ns, or any (by position) for a make whose labels are unknown. */
export function padFamily(name) { const id = padId(name); return id ? FAMILY[id.slice(0, 4)] ?? 'any' : 'xbox'; }
/** The controller's own name, without the numbers. */
export const padName = name => String(name ?? '').replace(/\s*\((STANDARD GAMEPAD )?Vendor:.*$/i, '').replace(/^[0-9a-f]{1,4}-[0-9a-f]{1,4}-/i, '').trim() || 'Controller';

const isButtonSource = s => /^(b\d{1,2}|a\d{1,2}[~+-]|h\d{1,2}[urdl])$/.test(s), isStickSource = s => /^-?a\d{1,2}$/.test(s);
/** Saved or sent setups made valid: unknown controls and anything that is not a source are dropped, empty ones too. */
export function normalizeMaps(v) {
  const out = {};
  for (const [id, m] of Object.entries(v && typeof v === 'object' ? v : {}).slice(0, 64)) {
    if (!/^[0-9a-f]{4}:[0-9a-f]{4}$/.test(id) || !m || typeof m !== 'object') continue;
    const map = {};
    for (const k of CONTROLS) if (typeof m[k] === 'string' && (STICKS.includes(k) ? isStickSource : isButtonSource)(m[k])) map[k] = m[k];
    if (Object.keys(map).length) out[id] = map;
  }
  return out;
}

/** Hat directions held: -1 = up, on clockwise to 1 = up-left; anything outside means let go. */
function hatDirs(v) {
  if (!(v >= -1.01 && v <= 1.01)) return '';
  return ['u', 'ur', 'r', 'dr', 'd', 'dl', 'l', 'ul'][Math.round((v + 1) * 3.5)] ?? '';
}
function sourceValue(gp, src) {
  const n = parseInt(src.slice(1), 10);
  if (src[0] === 'b') { const b = gp.buttons[n]; return b ? (b.pressed ? Math.max(b.value || 0, 0.51) : b.value || 0) : 0; }
  const v = gp.axes[n]; if (v === undefined) return 0;
  if (src[0] === 'h') return hatDirs(v).includes(src.at(-1)) ? 1 : 0;
  return Math.min(1, Math.max(0, src.at(-1) === '~' ? (v + 1) / 2 : src.at(-1) === '-' ? -v : v));
}
/** A raw controller through its setup: the same shape as a browser gamepad with the standard mapping. */
export function readPad(gp, map) {
  const buttons = [...BUTTONS.map(k => { const value = map[k] ? sourceValue(gp, map[k]) : 0; return { pressed: value > 0.5, touched: value > 0, value }; }), { pressed: false, touched: false, value: 0 }];
  const axes = STICKS.map(k => { const s = map[k]; if (!s) return 0; const v = gp.axes[parseInt(s.replace('-a', '').replace('a', ''), 10)] ?? 0; return s[0] === '-' ? -v : v; });
  return { index: gp.index, id: gp.id, connected: gp.connected, mapping: 'standard', buttons, axes };
}
// the built-in numbers are Chromium's; Firefox counts in its own way, so there a controller is always set up by hand
const mapOf = (gp, maps) => { const id = padId(gp.id); return id ? maps?.[id] ?? (/Vendor:/.test(gp.id) ? KNOWN[id] : undefined) : undefined; };
/** Every connected controller in the Xbox layout; one the launcher does not know is left out (its buttons would be wrong). */
export const livePads = (pads, maps) => [...(pads ?? [])].filter(Boolean).flatMap(gp => gp.mapping === 'standard' ? [gp] : mapOf(gp, maps) ? [readPad(gp, mapOf(gp, maps))] : []);
/** Connected controllers that need a setup first. */
export const unknownPads = (pads, maps) => [...(pads ?? [])].filter(gp => gp && gp.mapping !== 'standard' && !mapOf(gp, maps));
/** Any button down, or the hat: how an unknown controller says it is there. */
export const padBusy = gp => gp.buttons.some(b => b.pressed) || !!hatDirs(gp.axes[9]);

/** What the mod reads (sc6hook_pads.txt): one line per controller, the player's own setup over the built-in one. */
// seen: the controller last used in the launcher. Steam shows the game a PlayStation or Switch controller as an Xbox one;
// the mod then takes its icons from here
export function padsFile(saved, icons = 'auto', seen = 'xbox') {
  return `icons=${FAMILIES.includes(icons) ? icons : 'auto'}\nseen=${FAMILIES.includes(seen) && seen !== 'auto' ? seen : 'xbox'}\n` + Object.entries({ ...KNOWN, ...normalizeMaps(saved) }).map(([id, m]) => `${id} icons=${FAMILY[id.slice(0, 4)] ?? 'any'} ${CONTROLS.filter(k => m[k]).map(k => `${k}=${m[k]}`).join(' ')}\n`).join('');
}

/** The launcher's live controllers, with this PC's saved setups (one place for every screen that reads a controller). */
let saved = null;
export function savedMaps() {
  if (!saved) { let v; try { v = JSON.parse(localStorage.getItem('sc6.pads') ?? 'null'); } catch {} saved = normalizeMaps(v); }
  return saved;
}
export function saveMap(id, map) { saved = normalizeMaps({ ...savedMaps(), [id]: map }); localStorage.setItem('sc6.pads', JSON.stringify(saved)); }
export const rawGamepads = () => [...(navigator.getGamepads?.() ?? [])].filter(Boolean);
export const gamepads = () => livePads(rawGamepads(), savedMaps());

/** What the setup screen asks for, in the order of CONTROLS: [picture, title, where it is]. */
export const ASK = {
  a: ['A', 'Press A', 'The bottom button (Cross)'], b: ['B', 'Press B', 'The right button (Circle)'],
  x: ['X', 'Press X', 'The left button (Square)'], y: ['Y', 'Press Y', 'The top button (Triangle)'],
  lb: ['LB', 'Press LB', 'The left shoulder button (L1)'], rb: ['RB', 'Press RB', 'The right shoulder button (R1)'],
  lt: ['LT', 'Press LT', 'The left trigger (L2), all the way'], rt: ['RT', 'Press RT', 'The right trigger (R2), all the way'],
  back: ['VIEW', 'Press View', 'The small button on the left (Share, Select)'], start: ['MENU', 'Press Menu', 'The small button on the right (Options, Start)'],
  ls: [null, 'Press the left stick in', 'Until it clicks (L3)'], rs: [null, 'Press the right stick in', 'Until it clicks (R3)'],
  up: [null, 'Press up', 'On the d-pad or the lever'], down: [null, 'Press down', 'On the d-pad or the lever'],
  left: [null, 'Press left', 'On the d-pad or the lever'], right: [null, 'Press right', 'On the d-pad or the lever'],
  lx: [null, 'Push the left stick right', 'All the way'], ly: [null, 'Pull the left stick down', 'All the way'],
  rx: [null, 'Push the right stick right', 'All the way'], ry: [null, 'Pull the right stick down', 'All the way'],
};

const HOLD_SKIP_MS = 1000, SETTLE_MS = 40;
/** Press-each-button setup of one raw controller. feed(gp, ms) with every reading; step() = the control asked for, null = done. */
export function createSetup(first) {
  let at = 0, map = {}, clash = null, busy = padBusy(first), wait = busy, cand = null, hold = null;   // wait: until what is held is let go
  const rest = [...first.axes];
  const activeSources = (gp, stick) => {
    const out = [];
    if (!stick) gp.buttons.forEach((b, i) => { if (b.pressed) out.push('b' + i); });
    gp.axes.forEach((v, i) => {
      const r = rest[i] ?? 0, hat = i === 9 || Math.abs(r) > 1.01;
      if (hat) { if (!stick) for (const d of hatDirs(v)) out.push(`h${i}${d}`); return; }
      if (Math.abs(v - r) < 0.6) return;
      if (stick) { if (Math.abs(r) < 0.5) out.push((v > r ? '' : '-') + 'a' + i); }
      else out.push(r < -0.8 ? `a${i}~` : `a${i}${v > r ? '+' : '-'}`);
    });
    return out;
  };
  const next = () => { at++; clash = null; cand = null; wait = busy; };
  return {
    step: () => CONTROLS[at] ?? null,
    index: () => at,
    taken: () => clash,
    map: () => ({ ...map }),
    usable: () => ['a', 'b', 'up', 'down', 'left', 'right'].every(k => map[k]) || !!(map.a && map.b && map.lx && map.ly),
    skip() { if (at < CONTROLS.length) next(); },
    restart() { at = 0; map = {}; clash = null; wait = busy; cand = null; hold = null; },
    feed(gp, now) {
      const key = CONTROLS[at]; if (!key) return;
      const stick = STICKS.includes(key), act = activeSources(gp, stick), any = activeSources(gp, false);
      busy = any.length > 0;
      if (!any.length) {                                       // let go: a short press seen in one reading counts too
        hold = null; wait = false;
        if (cand) { map[key] = cand.src; next(); }
        return;
      }
      if (wait) return;
      const known = k => Object.keys(map).find(c => map[c] === k);
      const used = any.map(known).find(Boolean);
      if (used && !cand) {                                     // a button it already has: say so; held a second, skip this step
        clash = used; hold ??= now;
        if (now - hold >= HOLD_SKIP_MS) { hold = null; next(); }
        return;
      }
      const src = act.find(s => s[0] === 'b') ?? act[0];
      if (!src) return;
      if (!cand) { cand = { src, at: now }; clash = null; }
      else if (src[0] === 'b') cand.src = src;                 // a trigger's axis moves before its button clicks
      if (now - cand.at >= SETTLE_MS && cand.src[0] === 'b') { map[key] = cand.src; next(); }
    },
  };
}
