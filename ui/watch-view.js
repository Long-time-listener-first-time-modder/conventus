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

/** The names/score bar of the set being watched: names, wins and first-to (ceil(bestOf / 2)). */
export function watchBar(t, setId) {
  const s = (t?.sets ?? []).find(x => x.id === setId);
  const name = id => (id && t?.names?.[id]) ?? id ?? 'TBD';
  return { left: name(s?.a), right: name(s?.b), sl: s?.wins?.[s?.a] ?? 0, sr: s?.wins?.[s?.b] ?? 0, ft: Math.ceil((s?.bestOf ?? 3) / 2) };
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
