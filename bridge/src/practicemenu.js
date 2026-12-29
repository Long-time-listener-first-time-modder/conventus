// SPDX-License-Identifier: MIT
// PracticeMenu: the launcher's menu over Practice, in place of the game's own pause menu (whose Character Select and
// Main Menu leave the launcher's flow). It holds nothing new: every row is one of the game's menu, or the after-battle
// menu's fighter and stage lists. Pure state machine like PostBattle: the agent feeds it buttons and the mod's state, and
// gets back the view the DLL draws, the commands for the mod (sc6probe_pm.txt) and once an action:
//   { do: 'resume' } | { do: 'reset' } | { do: 'search' } | { do: 'change', left?, right?, stage? } | { do: 'exit' }
// The game's ranked search page ("Standby Settings") is left out on purpose: official online is never touched.
const LIST_ROWS = 10;
const gauge = [[1, 'Always MAX'], [2, '5%'], [3, '10%'], [4, '20%'], [5, '30%'], [6, '50%'], [7, '100%']];
const soul = [[1, 'Always MAX'], [2, '0%'], [3, '100%'], [4, '200%']];
const guard = [[0, 'Normal'], [1, 'No guard crushes'], [6, 'Just before guard crush']];
const charge = [[0, 'Normal'], [1, 'Always MAX']];
const onOff = [[true, 'On'], [false, 'Off']];
const nums = [[0, 'No. 1'], [1, 'No. 2'], [2, 'No. 3']];

// where: 't' the training settings, 's' the chosen dummy slot's. def: the game's default.
const V = {
  mode: { label: 'Mode', key: 'ELuxBattleTrainingMode', def: 0, opts: [[0, 'Free'], [1, 'CPU'], [2, 'Command Record'], [3, 'Controller']], help: "What drives the dummy" },
  slot: { label: 'Settings slot', key: 'dummy.slotNo', def: 0, opts: nums, help: 'Three sets of dummy settings' },
  counter: { label: 'Counter hits', where: 's', key: 'counterType', def: 0, opts: [[0, 'None'], [1, 'Attack'], [2, 'Run counter (side)'], [3, 'Run counter (back)'], [4, 'Random']], help: 'Treat your hits as counter hits' },
  ukemi: { label: 'Ukemi', where: 's', key: 'ukemiType', def: 0, opts: [[0, 'None'], [1, 'Forward'], [2, 'Back'], [3, 'Right'], [4, 'Left'], [5, 'Random']], help: 'How the dummy gets up when knocked down' },
  re: { label: 'Reversal Edge', where: 's', key: 'reversalEdgeType', def: 0, opts: [[0, 'Passive'], [1, 'A'], [2, 'B'], [3, 'K'], [4, 'G'], [5, 'Move forward'], [6, 'Move backward'], [7, 'Move right'], [8, 'Move left'], [9, 'Random']], help: "The dummy's choice in a Reversal Edge" },
  aerial: { label: 'Aerial control', where: 's', key: 'aerialControlType', def: 0, opts: [[0, 'None'], [1, 'Forward'], [2, 'Forward + right'], [3, 'Right'], [4, 'Back + right'], [5, 'Back'], [6, 'Back + left'], [7, 'Left'], [8, 'Forward + left'], [9, 'Random']], help: 'Where the dummy steers while it is launched' },
  level: { label: 'Level', key: 'ELuxBattleAIDifficulty', def: 2, opts: [[1, 'Easy'], [2, 'Normal'], [3, 'Hard'], [4, 'Very hard'], [5, 'Legendary']], help: 'How strong the CPU plays' },
  tendency: { label: 'Tendency', key: 'ELuxBattleAITendency', def: 0, opts: [[0, 'Standard'], [1, 'Attack-based'], [2, 'Defense-based'], [3, 'Low attacks and throws'], [4, '8-way run-based']], help: 'What the CPU likes to do' },
  recSlot: { label: 'Recording slot', key: 'trainingMode.recordType.slotNo', def: 0, opts: nums, help: 'Three recordings' },
  recPlay: { label: 'Playback', key: 'trainingMode.recordType.playType', def: 0, opts: [[0, 'Play once'], [1, 'Loop'], [2, 'Random']], help: 'How a recording is played back' },
  area: { label: 'Place', key: 'position.areaSetting', def: 0, opts: [[0, 'Center'], [1, 'Ringside'], [2, 'Wallside']], help: 'Where a position reset puts the fighters' },
  orient: { label: 'Direction', key: 'position.orientationSetting', def: 0, opts: [[0, 'Foreground'], [1, 'Background'], [2, 'Right'], [3, 'Left']], help: 'Which edge of the stage the fighters start at' },
  side: { label: 'Your side', key: 'position.locationSetting', def: 0, opts: [[0, '1P side'], [1, '2P side']], help: 'Which side you start on' },
  keep: { label: 'Soul Charge on reset', key: 'position.chargeSetting', def: 0, opts: [[0, 'Keep'], [1, 'Remove']], help: 'What a position reset does to Soul Charge' },
  delay: { label: 'Network delay', key: 'system.networkDelayEmulation', def: 0, opts: [[0, 'Offline'], [1, '5 bars'], [2, '4 bars'], [3, '3 bars'], [4, '2 bars']], help: "Feel an online match's input delay" },
  dVital: { label: 'Gauges', key: 'displayVitalGauge', def: true, opts: onOff, help: 'Health, soul and guard gauges' },
  dMode: { label: 'Mode and state', key: 'displayModeAndStateInfo', def: true, opts: onOff, help: "The dummy's settings on screen" },
  dDamage: { label: 'Damage', key: 'displayDamageInfo', def: true, opts: onOff, help: 'Damage, total and guard crush' },
  dAttr: { label: 'Attack attributes', key: 'displayAttackAttrInfo', def: true, opts: onOff, help: 'High, mid, low and special attributes of a hit' },
  dInput: { label: 'Command inputs', key: 'displayCommandInput', def: true, opts: onOff, help: 'The buttons you press' },
};
for (const [id, label, key, def, opts, help] of [
  ['life', 'health', 'ELuxBattleLifeType', 1, gauge, 'Health after each hit'],
  ['soul', 'soul gauge', 'ELuxBattleSoulGaugeType', 1, soul, 'Soul gauge after each use'],
  ['charge', 'Soul Charge', 'ELuxBattleSoulChargeTimeType', 0, charge, 'How long Soul Charge lasts'],
  ['guard', 'guard gauge', 'ELuxBattleGuardGaugeType', 0, guard, 'When a guard crush comes']])
  for (const n of [1, 2]) V[id + n] = { label: `${n === 1 ? 'Your' : "Dummy's"} ${label}`, key: `${key}.P${n}`, def, opts, help };

const CMD = {   // rows that act: the game's own lists (page, name of the row in its menu; # = the settings slot), the pickers, and our own
  resume: { label: 'Resume', help: 'Back to practice' },
  search: { label: 'Stop search', help: 'The search for a ranked match waits while this menu is open' },
  moves: { label: 'Move list', open: [0, 'commandList'], help: 'Your moves' },
  moves2: { label: "Dummy's move list", open: [0, 'commandList2'], help: "The dummy's moves" },
  lessons: { label: 'Combat lessons', open: [0, 'tacticsList'], help: 'Tactics for every fighter' },
  replay: { label: 'Instant replay', open: [0, 'trainingShortReplayStart'], run: true, help: 'Watch the last seconds again' },
  reset: { label: 'Reset positions', help: 'Both fighters back to their starting positions' },
  controls: { label: 'Controls', open: [0, 'controllerSetting'], help: 'Button settings' },
  left: { label: 'Your fighter', list: 'left', help: 'Choose another fighter' },
  right: { label: "Dummy's fighter", list: 'right', help: 'Choose another dummy' },
  stage: { label: 'Stage', list: 'stage', help: 'Choose another stage' },
  clearAll: { label: 'Reset all settings', help: 'Every setting on every page back to its default' },
  exit: { label: 'Exit to launcher', help: 'Back to the launcher', sep: true },
  act1: { label: 'Action 1', open: [1, 'dummy_slot#_moveType1'], help: 'What the dummy does' },
  act2: { label: 'Action 2', open: [1, 'dummy_slot#_moveType2'], help: 'What the dummy does next' },
  record: { label: 'Record', help: 'Record your inputs into this slot' },
  play: { label: 'Play', help: 'The dummy plays this slot' },
  erase: { label: 'Erase', help: 'Empty this slot' },
  clear: { label: 'Reset this page', help: "This page's settings back to their defaults", sep: true },
};
const PAGES = [
  ['Training', () => ['resume', 'moves', 'moves2', 'lessons', 'replay', 'reset', 'controls', 'left', 'right', 'stage', 'clearAll', 'exit']],
  ['Dummy', v => ['mode', ...[['slot', 'act1', 'act2', 'counter', 'ukemi', 're', 'aerial'], ['level', 'tendency'], ['recSlot', 'record', 'play', 'erase', 'recPlay'], []][v.mode], 'clear']],
  ['Gauges', () => ['life1', 'life2', 'soul1', 'soul2', 'charge1', 'charge2', 'guard1', 'guard2', 'clear']],
  ['Position', () => ['area', 'orient', 'side', 'keep', 'reset', 'clear']],
  ['Display', () => ['dVital', 'dMode', 'dDamage', 'dAttr', 'dInput', 'delay', 'clear']],
];
// the dummy's actions by the game's numbers (ELuxBattleDummyMoveType)
const MOVES = ['Passive', 'Stand: normal', 'Stand: guard standing', 'Stand: guard all', 'Stand: guard once', 'Stand: guard twice', 'Stand: guard 3 times', 'Stand: guard after 1st hit',
  'Stand: guard after 2nd hit', 'Stand: random guard', 'Stand: random guard all', 'Stand: jump', 'Crouch: normal', 'Crouch: guard crouching', 'Crouch: guard all', 'Crouch: guard once', 'Crouch: guard twice',
  'Crouch: guard 3 times', 'Crouch: guard after 1st hit', 'Crouch: guard after 2nd hit', 'Crouch: random guard', 'Crouch: random guard all', 'Run right', 'Run left', 'Step forward', 'Step back',
  'Step right', 'Step left', 'Attack: A, A', 'Attack: 2A', 'Attack: B, B', 'Attack: 3B', 'Attack: K', 'Attack: 2K', 'Critical Edge', 'Soul Charge', 'Soul Attack', 'Reversal Edge', 'Reversal Edge (max)',
  'Guard Impact', 'Resist Impact', 'Down: face up', 'Down: face down', 'Play recording 1', 'Play recording 2', 'Play recording 3', 'Play a random recording', 'Move from the list', 'Nothing'];

/** Every setting at the game's defaults: { <id>: value } plus one set per dummy slot. */
export function practiceDefaults() {
  const v = { slots: [{}, {}, {}] };
  for (const [id, d] of Object.entries(V)) if (d.where === 's') for (const s of v.slots) s[id] = d.def; else v[id] = d.def;
  return v;
}
const setLine = (id, value, slot) => `set ${V[id].where === 's' ? slot + 1 : 't'} ${V[id].key} ${value}`;

// The game keeps these settings in its own save (found 2026-12-19: a counter setting came back after a restart), so a new
// battle may start with any of them: the launcher keeps its own copy and always sends them all. Only the mode starts Free.
/** The settings for the launcher's own file; and back from it (anything odd is ignored). */
export const practiceKept = ({ mode, ...v }) => v;
export function practiceRestore(v, kept) {
  for (const id of Object.keys(V)) {
    const ok = x => V[id].opts.some(([o]) => o === x);
    if (V[id].where === 's') v.slots.forEach((s, n) => { const x = kept?.slots?.[n]?.[id]; if (ok(x)) s[id] = x; });
    else if (id !== 'mode' && ok(kept?.[id])) v[id] = kept[id];
  }
  return v;
}

/** The mod commands that bring a new Practice battle to these settings. */
export function practiceSetup(v) {
  const out = [];
  for (const id of Object.keys(V)) {
    if (V[id].where === 's') v.slots.forEach((s, n) => out.push(setLine(id, s[id], n)));
    else out.push(setLine(id, v[id]));
  }
  return [...out, 'apply'];
}

export class PracticeMenu {
  constructor({ fighters, stages, cur, values = practiceDefaults() }) {
    Object.assign(this, { fighters, stages, cur: { ...cur }, values });
    this.page = 0; this.rows = PAGES.map(() => 0);
    this.list = null;                       // null | 'left' | 'right' | 'stage'
    this.pick = 0;
    this.search = null;                     // a ranked search runs in this Practice: { on, note? } (practice-agent.js)
    this.game = { state: 'idle', m1: 1, m2: 0, replay: 1 };
  }

  entries() { const r = PAGES[this.page][1](this.values); return this.page === 0 && this.search ? [r[0], 'search', ...r.slice(1)] : r; }
  _get(id) { return V[id].where === 's' ? this.values.slots[this.values.slot][id] : this.values[id]; }
  _set(id, value) { if (V[id].where === 's') this.values.slots[this.values.slot][id] = value; else this.values[id] = value; return setLine(id, value, this.values.slot); }
  _options(list) { return list === 'stage' ? this.stages.map(s => ({ v: s.code, label: s.name })) : this.fighters.map(f => ({ v: f.id, label: f.name })); }

  /** One button: { cmds: [mod command lines], action?, list?: the game's own list is opening }. */
  input(btn) {
    if (this.list) return this._pick(btn);
    const rows = this.entries(), n = rows.length, i = Math.min(this.rows[this.page], n - 1), id = rows[i];
    if (btn === 'up' || btn === 'down') this.rows[this.page] = (i + (btn === 'up' ? n - 1 : 1)) % n;
    else if (btn === 'lb' || btn === 'rb') this.page = (this.page + (btn === 'lb' ? PAGES.length - 1 : 1)) % PAGES.length;
    else if (btn === 'b' || btn === 'menu') return { cmds: [], action: { do: 'resume' } };
    else if (V[id] && ['left', 'right', 'a'].includes(btn)) {
      const o = V[id].opts, k = o.findIndex(([v]) => v === this._get(id));
      return { cmds: [this._set(id, o[(k + (btn === 'left' ? o.length - 1 : 1)) % o.length][0]), 'apply'] };
    } else if (btn === 'a') return this._act(id);
    return { cmds: [] };
  }

  _act(id) {
    const c = CMD[id];
    if (c.open) {
      if (id === 'replay' && !this.game.replay) return { cmds: [] };
      return { cmds: [`${c.run ? 'run' : 'open'} ${c.open.join(' ').replace('#', this.values.slot + 1)}`], ...(c.run ? { action: { do: 'run' } } : { list: true }) };
    }
    if (c.list) { this.list = c.list; this.pick = Math.max(0, this._options(c.list).findIndex(o => o.v === this.cur[c.list])); return { cmds: [] }; }
    if (id === 'record' || id === 'play') return { cmds: [id], action: { do: 'run' } };
    if (id === 'erase') return { cmds: [`erase ${this.values.recSlot}`] };
    if (id === 'clear' || id === 'clearAll') return { cmds: this._clear(id === 'clearAll') };
    return { cmds: [], action: { do: id } };                              // resume, reset, exit
  }

  /** Back to the defaults: this page's settings (the mode stays, as in the game), or everything. */
  _clear(all) {
    const d = practiceDefaults(), out = [];
    const ids = all ? Object.keys(V) : this.entries().filter(id => V[id] && !['mode', 'slot', 'recSlot'].includes(id));
    for (const id of ids) {
      if (V[id].where !== 's') { out.push(setLine(id, this.values[id] = d[id])); continue; }
      for (const n of all ? [0, 1, 2] : [this.values.slot]) out.push(setLine(id, this.values.slots[n][id] = d.slots[n][id], n));
    }
    // the actions live in the game (its own list sets them)
    for (const n of all ? [0, 1, 2] : this.page === 1 && this.values.mode === 0 ? [this.values.slot] : []) out.push(...['moveType1 1', 'moveType2 0', 'ui.moveType1.category 1', 'ui.moveType2.category 0'].map(x => `set ${n + 1} ${x}`));
    return [...out, 'apply'];
  }

  _pick(btn) {
    const o = this._options(this.list), n = o.length;
    if (btn === 'up') this.pick = (this.pick + n - 1) % n;
    else if (btn === 'down') this.pick = (this.pick + 1) % n;
    else if (btn === 'lb' || btn === 'left') this.pick = Math.max(0, this.pick - LIST_ROWS);
    else if (btn === 'rb' || btn === 'right') this.pick = Math.min(n - 1, this.pick + LIST_ROWS);
    else if (btn === 'b') this.list = null;
    else if (btn === 'menu') { this.list = null; return { cmds: [], action: { do: 'resume' } }; }
    else if (btn === 'a' && o[this.pick]) {
      const which = this.list, v = o[this.pick].v;
      this.list = null;
      if (v !== this.cur[which]) return { cmds: [], action: { do: 'change', [which]: v } };
    }
    return { cmds: [] };
  }

  view() {
    if (this.list) {
      const o = this._options(this.list), start = Math.min(Math.max(0, this.pick - LIST_ROWS / 2), Math.max(0, o.length - LIST_ROWS));
      return { title: { left: 'YOUR FIGHTER', right: "DUMMY'S FIGHTER", stage: 'STAGE' }[this.list], menu: true, list: true, timer: 0,
        items: o.slice(start, start + LIST_ROWS).map((e, i) => ({ label: e.label, sel: start + i === this.pick, mark: e.v === this.cur[this.list] })),
        lines: ['Practice starts again with your choice'], keys: ['a:Select', 'b:Back'] };
    }
    const rows = this.entries(), cur = Math.min(this.rows[this.page], rows.length - 1);
    const name = id => this.fighters.find(f => f.id === id)?.name ?? (id === 'creation' ? 'Created fighter' : id);
    const hint = { left: () => name(this.cur.left), right: () => name(this.cur.right), stage: () => this.stages.find(s => s.code === this.cur.stage)?.name ?? this.cur.stage,
      act1: () => MOVES[this.game.m1] ?? '', act2: () => (this.game.m2 ? MOVES[this.game.m2] ?? '' : 'Continue Action 1'), replay: () => (this.game.replay ? '' : 'Nothing yet') };
    const items = rows.map((id, i) => {
      const it = { sel: i === cur };
      if (V[id]) return { ...it, label: V[id].label, hint: V[id].opts.find(([v]) => v === this._get(id))?.[1] ?? '', val: true };
      if (id === 'search') return { ...it, label: this.search.on ? 'Stop search' : 'Start search', hint: this.search.on ? 'Paused' : 'Off' };
      return { ...it, label: CMD[id].label, hint: hint[id]?.() ?? '', ...(CMD[id].sep ? { sep: true } : {}), ...(id === 'replay' && !this.game.replay ? { dim: true } : {}) };
    });
    const sel = rows[cur];
    return { title: 'PRACTICE', menu: true, list: false, timer: 0, tabs: PAGES.map(p => p[0]), tab: this.page, items, lines: [sel === 'search' && !this.search.on ? this.search.note ?? 'Search for a ranked match while you practice' : (V[sel] ?? CMD[sel]).help],
      keys: [...(V[sel] ? ['lr:Change'] : ['a:Select']), 'pages:Page', 'b:Resume'] };
  }
}

/** The mod's answer file (sc6probe_pmstate.txt). */
export function parsePmState(text) {
  const o = Object.fromEntries([...String(text ?? '').matchAll(/(\w+)=(\w+)/g)].map(m => [m[1], m[2]]));
  if (!/^\d+$/.test(o.seq ?? '')) return null;
  return { seq: Number(o.seq), state: o.state, m1: Number(o.m1), m2: Number(o.m2), replay: Number(o.replay) };
}
