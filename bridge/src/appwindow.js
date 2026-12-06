// The launcher's Edge app window: its command line. The flags turn off browser functions a page cannot block itself
// (pinch zoom, swipe back / forward, the translate bar, first-run and default-browser prompts); ui/lockdown.js blocks
// the rest in the page (zoom and reload keys, find, print, developer tools, back / forward, context menu, drag and drop).

export const EDGE_APP_FLAGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',   // the menu music
  '--disable-pinch',                              // touchpad / touch-screen pinch zoom
  '--overscroll-history-navigation=0',            // two-finger swipe back / forward
  '--disable-features=OverscrollHistoryNavigation,TouchpadOverscrollHistoryNavigation,Translate,msEdgeTranslate,msUndersideButton,msHubApps',
  '--disable-session-crashed-bubble',             // no "restore pages?" bar after a crash
];

/** Edge's arguments for the launcher window. windowed: a normal 1280x760 window instead of borderless full screen. */
export function edgeAppArgs(url, profile, { windowed = false } = {}) {
  const mode = windowed ? ['--window-size=1280,760'] : ['--start-fullscreen'];
  return [`--app=${url}`, `--user-data-dir=${profile}`, ...mode, ...EDGE_APP_FLAGS];
}
