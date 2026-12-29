// SPDX-License-Identifier: MIT
// Button bindings (Options > Controls) and the lobby's Button check: which game button each controller button presses.
// Pure (no DOM): the launcher's Options and Button check use it, the bridge checks what it writes for the DLL with it
// (bridge/src/binds.js -> sc6hook_binds.txt -> hook/binds.inc.c, which builds the fighter's input from it).
//
// Game buttons are the bits of the game's input word (MODLOG 2026-11-23): A 0x1 (horizontal), B 0x2 (vertical),
// K 0x4 (kick), G 0x8 (guard). A binding is the mask the button presses, so A+B is 0x3.

export const GAME_BITS = { A: 1, B: 2, K: 4, G: 8 };

/** What a button can press, in the order the Options list shows them. 0 = nothing. B+G is the game's own RB
 *  (Reversal Edge), so the game's layout can be kept. */
export const ACTIONS = [
  [0, 'Nothing'], [1, 'A'], [2, 'B'], [4, 'K'], [8, 'G'],
  [3, 'A+B'], [6, 'B+K'], [5, 'A+K'], [7, 'A+B+K'], [9, 'G+A'], [12, 'G+K'], [10, 'B+G'],
];
const MASKS = new Set(ACTIONS.map(a => a[0]));

/** The controller buttons that can be bound: key (also the DLL file's key, lower case), the standard Gamepad API button
 *  index, and the XInput bit (triggers have none: hook/binds.inc.c reads them as BIND_LT / BIND_RT). Order matters: the
 *  DLL keeps the actions packed in this order, 4 bits each. */
export const PHYS = [
  { key: 'X', pad: 2 }, { key: 'Y', pad: 3 }, { key: 'A', pad: 0 }, { key: 'B', pad: 1 },
  { key: 'LT', pad: 6 }, { key: 'LB', pad: 4 }, { key: 'RT', pad: 7 }, { key: 'RB', pad: 5 },
];

/** A fightstick's eight buttons as they sit on an Xbox-layout stick: top row X Y RB LB, bottom row A B RT LT. */
export const STICK_ROWS = [['X', 'Y', 'RB', 'LB'], ['A', 'B', 'RT', 'LT']];

/** The game's own layout on an Xbox controller (horizontal X, vertical Y, kick B, guard A; LB Break Attack A+B,
 *  RB Reversal Edge B+G, LT throw A+G, RT Critical Edge A+B+K), with the left stick moving the fighter. */
export const DEFAULT_BINDS = Object.freeze({
  on: false, stick: true,
  map: Object.freeze({ X: 1, Y: 2, B: 4, A: 8, LB: 3, RB: 10, LT: 9, RT: 7 }),
});

/** A saved or sent value made valid: unknown keys dropped, a bad or missing binding takes the game's layout. */
export function normalizeBinds(v) {
  const src = v && typeof v === 'object' ? v : {};
  const map = {};
  for (const { key } of PHYS) {
    const m = src.map?.[key];
    map[key] = Number.isInteger(m) && MASKS.has(m) ? m : DEFAULT_BINDS.map[key];
  }
  return { on: typeof src.on === 'boolean' ? src.on : DEFAULT_BINDS.on, stick: typeof src.stick === 'boolean' ? src.stick : DEFAULT_BINDS.stick, map };
}

/** The game's layout, as a fresh copy. */
export const defaultBinds = () => normalizeBinds(DEFAULT_BINDS);

/** 'A+B' for 3, '' for nothing: the Options list's name, else the letters in the game's order A B K G. */
export function maskLabel(m) {
  if (!m) return '';
  return ACTIONS.find(a => a[0] === m)?.[1] ?? Object.entries(GAME_BITS).filter(([, b]) => m & b).map(([k]) => k).join('+');
}

/** The DLL's line: on=1 stick=1 x=1 y=2 a=8 b=4 lt=9 lb=3 rt=7 rb=10 (hook/binds.inc.c binds_parse). */
export function bindsLine(v) {
  const b = normalizeBinds(v);
  return [`on=${b.on ? 1 : 0}`, `stick=${b.stick ? 1 : 0}`, ...PHYS.map(({ key }) => `${key.toLowerCase()}=${b.map[key]}`)].join(' ');
}

const pressed = btn => !!btn && (btn.pressed || (btn.value ?? 0) > 0.5);
const STICK_DEAD = 0.5;

/** One controller (a Gamepad, standard mapping) through the bindings: which buttons are down, the game buttons they press
 *  and the direction held. The d-pad always moves; the left stick only while `stick` is on, as in a fight. */
export function padState(gp, v) {
  const b = normalizeBinds(v);
  const down = {};
  let game = 0;
  for (const { key, pad } of PHYS) {
    if (!pressed(gp?.buttons?.[pad])) continue;
    down[key] = true;
    game |= b.map[key];
  }
  const btn = i => pressed(gp?.buttons?.[i]);
  const [x = 0, y = 0] = gp?.axes ?? [];
  const stick = b.stick && Math.hypot(x, y) > STICK_DEAD;
  const dir = {
    up: btn(12) || (stick && y < -STICK_DEAD),
    down: btn(13) || (stick && y > STICK_DEAD),
    left: btn(14) || (stick && x < -STICK_DEAD),
    right: btn(15) || (stick && x > STICK_DEAD),
  };
  if (dir.up && dir.down) dir.up = dir.down = false;         // a lever can't hold both; a d-pad that reports both cancels
  if (dir.left && dir.right) dir.left = dir.right = false;
  return { down, game, dir, stickMoved: !b.stick && Math.hypot(x, y) > STICK_DEAD };
}

/** Every connected controller at once, as the DLL reads them in a fight (one player per PC). */
export function padsState(pads, v) {
  const out = { down: {}, game: 0, dir: { up: false, down: false, left: false, right: false }, stickMoved: false, connected: 0 };
  for (const gp of pads ?? []) {
    if (!gp) continue;
    out.connected++;
    const s = padState(gp, v);
    Object.assign(out.down, s.down);
    out.game |= s.game;
    for (const k of Object.keys(out.dir)) out.dir[k] ||= s.dir[k];
    out.stickMoved ||= s.stickMoved;
  }
  if (out.dir.up && out.dir.down) out.dir.up = out.dir.down = false;
  if (out.dir.left && out.dir.right) out.dir.left = out.dir.right = false;
  return out;
}

/** Numpad notation of a direction (5 = neutral), for the lever's label. */
export function numpad(dir) {
  const h = dir.left ? 0 : dir.right ? 2 : 1, vrt = dir.down ? 0 : dir.up ? 2 : 1;
  return String(1 + h + vrt * 3);
}
