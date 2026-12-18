// Spectator watch view helpers (pure): the dock layout shared with the DLL (hook/dock.inc.c, same formula and table).
import { padIcon } from './pad-icons.js';

/** Side by side on a W x H screen (physical px): the game as the largest 16:9 at the left edge, vertically centred,
 *  and the chat column filling the rest (at least max(26% of W, 360 px) wide). */
export function dockLayout(W, H) {
  const minCol = Math.max(Math.floor(W * 26 / 100), 360);
  let gw = W - minCol, gh = Math.floor(gw * 9 / 16);
  if (gh > H) { gh = H; gw = Math.floor(H * 16 / 9); }
  return { game: { x: 0, y: Math.floor((H - gh) / 2), w: gw, h: gh }, col: { x: gw, w: W - gw } };
}

/** HDR tuning on a W x H screen (physical px): like dockLayout, but the game is set in by max(3% of H, 24 px) so the
 *  launcher can frame it, and the tuning panel fills the rest. Same formula as hook/dock.inc.c tune_rect(). */
export function tuneLayout(W, H) {
  const m = Math.max(Math.floor(H * 3 / 100), 24), minCol = Math.max(Math.floor(W * 26 / 100), 360);
  const aw = W - minCol - 2 * m, ah = H - 2 * m;
  let gw = aw, gh = Math.floor(gw * 9 / 16);
  if (gh > ah) { gh = ah; gw = Math.floor(ah * 16 / 9); }
  const colX = m + gw + m;
  return { margin: m, game: { x: m, y: Math.floor((H - gh) / 2), w: gw, h: gh }, col: { x: colX, w: W - colX } };
}

/** tuneLayout in CSS px (physical px / devicePixelRatio / zoom, like columnCss). */
export function tuneCss(W, H, dpr, zoom) {
  const L = tuneLayout(W, H), k = dpr * (zoom || 1);
  return { margin: L.margin / k, game: { left: L.game.x / k, top: L.game.y / k, width: L.game.w / k, height: L.game.h / k },
    col: { left: L.col.x / k, width: L.col.w / k } };
}

/** The chat column's place in CSS px on a W x H screen (physical px): the launcher page is zoomed (app.js fitScreen), so
 *  physical px / devicePixelRatio / zoom, or the column lands to the right of the game and runs off the screen. */
export function columnCss(W, H, dpr, zoom) {
  const L = dockLayout(W, H), k = dpr * (zoom || 1);
  return { left: L.col.x / k, width: L.col.w / k, height: H / k };
}

/** The strips above and below the game when side by side (CSS px, like columnCss): the launcher fills them with the
 *  name plate (top) and the other fights + button hints (bottom). Heights are 0 where the game takes the full height. */
export function stripsCss(W, H, dpr, zoom) {
  const L = dockLayout(W, H), k = dpr * (zoom || 1);
  return { width: L.game.w / k, top: L.game.y / k, bottomAt: (L.game.y + L.game.h) / k, bottom: (H - L.game.y - L.game.h) / k };
}

/** The names/score bar of the set being watched: names, wins and first-to (ceil(bestOf / 2)). */
export function watchBar(t, setId) {
  const s = (t?.sets ?? []).find(x => x.id === setId);
  const name = id => (id && t?.names?.[id]) ?? id ?? 'TBD';
  return { left: name(s?.a), right: name(s?.b), sl: s?.wins?.[s?.a] ?? 0, sr: s?.wins?.[s?.b] ?? 0, ft: Math.ceil((s?.bestOf ?? 3) / 2) };
}

/** The names/score bar of a watched lobby game (sp.start): side 1 left; the set's score and length (no "First to" for
 *  single games). */
export function lobbyWatchBar(sp) {
  const ps = [...(sp?.players ?? [])].sort((a, b) => a.side - b.side);
  const name = p => p?.username ?? p?.name ?? '?', wins = p => sp?.set?.wins?.[p?.id] ?? 0, ft = sp?.set?.firstTo ?? 1;
  return { left: name(ps[0]), right: name(ps[1]), sl: wins(ps[0]), sr: wins(ps[1]), ft: ft > 1 ? ft : 0 };
}

/** The fights to watch, in order: the replay runs behind the players (it loads longer, more so after a rematch), so the
 *  next fight of the same pair waits until the one on screen has played out (the bridge's spec-done). */
export function fightQueue() {
  let cur = null, next = [];
  return {
    /** a fight started (sp.start). follows = the same pair / set as the one on screen -> 'play' now or 'wait' */
    offer(id, msg, follows) {
      if (cur && follows && id !== cur.id) { if (!next.some(x => x.id === id)) next.push({ id, msg, over: false }); return 'wait'; }
      cur = { id, msg, over: false }; next = [];
      return 'play';
    },
    /** a fight is over for its players (sp.end): true = the one on screen; one that waits remembers it (over) */
    end(id) { for (const x of [cur, ...next]) if (x?.id === id) x.over = true; return cur?.id === id; },
    /** the one on screen has played out: the next one, now on screen, or null */
    take() { cur = next.shift() ?? null; return cur && { ...cur }; },
    holds: id => [cur, ...next].some(x => x?.id === id),
    last: () => (next.at(-1) ?? cur)?.id ?? null,
    clear() { cur = null; next = []; },
  };
}

/** Is this lobby line the result of a fight between these two ("A defeats B!", "A defeats B 3-1!")? */
export function isResultOf(text, a, b) {
  return [[a, b], [b, a]].some(([w, l]) => [' ', '!'].some(end => String(text ?? '').startsWith(`${w} defeats ${l}${end}`)));
}

/** What the watch view offers me: a Stream is a clean feed (fullscreen only, no widget unless the Stream Tech turned its
 *  chat on); everyone else gets side by side and the widget. */
export function watchFor(t, myId) {
  if ((t?.me?.roles ?? []).includes('stream')) return { widget: (t.streamChat ?? []).includes(myId), allowSide: false };
  return { widget: true, allowSide: true };
}

/** A key in the watch view: Tab toggles side <-> full, Esc in fullscreen goes back to side by side. The pad's Back is
 *  read by the game mod (it works whichever window has the focus), so the launcher never acts on it. */
export function watchKeys(view, key) {
  if (key === 'Tab') return 'toggle';
  if (key === 'Escape' && view === 'full') return 'side';
  if ((key === 'h' || key === 'H') && view === 'full') return 'score';   // hide / show the names/score bar (pad Y is read by the mod)
  return null;
}

/** The chat's emoji picker: 23 emoji and "GG". */
export const EMOJI = ['😂', '😮', '😱', '🔥', '👏', '💪', '🙏', '😎', '😭', '😤', '🤯', '🥶', '💀', '👀', '⚔️', '🛡️', '🏆', '🎉', '❤️', '👍', '👎', '🤝', '😅', 'GG'];

/** `s` put into a text field's value at [start, end) (the cursor or a selection); unchanged when it would pass `max`. */
export function insertAt(value, start, end, s, max = 240) {
  const v = value.slice(0, start) + s + value.slice(end);
  return v.length > max ? { value, caret: start } : { value: v, caret: start + s.length };
}

/** The watch column's button hints (the column covers the launcher's bottom-right hints): the pad's A and View while the
 *  pad is in use (body.pad-nav), else the keyboard's Tab as a keycap. */
export function watchHintHtml(pad, typing) {
  if (pad) return `<span>${padIcon('A')}${typing ? 'Type' : 'Select'}</span><span>${padIcon('VIEW')}Fullscreen</span>`;
  return '<span><i class="pb">Tab</i>Fullscreen</span>';
}
