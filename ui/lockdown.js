// SPDX-License-Identifier: MIT
// The launcher is an app window, not a web page: browser functions that could break it (zoom, find, print, view source,
// save, reload, full-screen toggle, developer tools, back / forward, the context menu, dragging text or files) are
// blocked here. The window's own flags (bridge/src/appwindow.js APP_FLAGS) cover what a page cannot block.

const CTRL_KEYS = new Set(['+', '=', '-', '_', '0', 'f', 'g', 'p', 'u', 's', 'r', 'o', 'h', 'j', 'd', 'n', 't', 'l', 'e', 'k']);
const DEVTOOLS_SHIFT = new Set(['i', 'j', 'c', 'k', 'm', 'delete', 'r', 'n', 't']);

/** Is this key press one of the browser's own shortcuts that the launcher blocks? Typing, arrows, Enter, Esc, Tab and
 *  the clipboard keys (Ctrl+A / C / V / X / Z / Y) still reach the page. inTab: the launcher is an ordinary browser tab
 *  (no Chromium browser on this PC), where F11 is the way to full screen. */
export function blockedKey(e, inTab = false) {
  const k = String(e.key ?? '').toLowerCase();
  const ctrl = !!(e.ctrlKey || e.metaKey);
  if (k === 'f4' && e.altKey) return false;                              // Alt+F4 closes the launcher (and the game)
  if (k === 'f11' && inTab) return false;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(k)) return true;                // F1 help, F3 find, F5 reload, F6, F7 caret, F11, F12 ...
  if (k === 'browserback' || k === 'browserforward' || k === 'browserrefresh' || k === 'browsersearch' || k === 'browserhome') return true;
  if (e.altKey && !ctrl && (k === 'arrowleft' || k === 'arrowright' || k === 'home')) return true;   // back / forward / home page
  if (e.altKey && !ctrl && (k === 'd' || k === 'e' || k === 'f')) return true;                      // address bar / browser menu
  if (ctrl && e.shiftKey && DEVTOOLS_SHIFT.has(k)) return true;                                     // developer tools, history, ...
  if (ctrl && !e.shiftKey && !e.altKey && CTRL_KEYS.has(k)) return true;                            // zoom, find, print, source, save, reload, ...
  if (ctrl && (k === 'tab' || k === 'pageup' || k === 'pagedown' || k === 'w')) return true;
  return false;
}

/** Mouse buttons 3 and 4 are the back / forward side buttons. */
export const navButton = e => e.button === 3 || e.button === 4;

/** Wire the blocks into a window (the launcher page). */
export function installLockdown(win = window) {
  const inTab = () => !!win.matchMedia?.('(display-mode: browser)').matches;
  const stop = e => { e.preventDefault(); e.stopPropagation(); };
  // capture on the window: before any of the launcher's own handlers; synthetic events (the gamepad's) are never blocked
  win.addEventListener('keydown', e => { if (e.isTrusted && blockedKey(e, inTab())) stop(e); }, { capture: true });
  win.addEventListener('keyup', e => { if (e.isTrusted && blockedKey(e, inTab())) e.preventDefault(); }, { capture: true });
  // Ctrl + mouse wheel / touchpad pinch (Chromium sends a pinch as a Ctrl+wheel) would zoom the page
  win.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { capture: true, passive: false });
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) win.addEventListener(t, e => e.preventDefault(), { capture: true, passive: false });
  win.addEventListener('touchmove', e => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { capture: true, passive: false });
  // right-click menu (Back, Reload, Inspect, Save as...)
  win.addEventListener('contextmenu', e => e.preventDefault(), { capture: true });
  // dragging text, links or pictures out, or a file in (a dropped file would replace the launcher page)
  for (const t of ['dragstart', 'dragover', 'drop']) win.addEventListener(t, e => e.preventDefault(), { capture: true });
  // the mouse's back / forward side buttons
  for (const t of ['mousedown', 'mouseup', 'auxclick', 'pointerdown', 'pointerup']) win.addEventListener(t, e => { if (navButton(e)) stop(e); }, { capture: true });
  // anything that still navigates back (a gesture, a key we did not see): stay on the launcher
  try {
    win.history.pushState({ launcher: true }, '');
    win.addEventListener('popstate', () => win.history.pushState({ launcher: true }, ''));
  } catch {}
}
