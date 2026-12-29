// SPDX-License-Identifier: MIT
// Launcher Options > Game: the screen the game runs on and its HDR output (design 2026-12-18; pure helpers, the
// bridge's hdr-state message in, what the Options page shows out).

export const WIN_HDR_HINT = 'Turn on "Use HDR" in Windows display settings for this screen.';
export const RESHADE_HINT = "ReShade's SDR effects distort HDR: turn them off while HDR is on.";

/** { disabled, hint, rows: [{k, label, min, max, step, value, text}] } */
export function hdrView(state) {
  const hints = [];
  if (!state.winHdr) hints.push(WIN_HDR_HINT);
  if (state.reshade) hints.push(RESHADE_HINT);
  const rows = (state.sliders ?? []).map(s => ({ k: s.k, label: s.label, min: s.min, max: s.max, step: s.step,
    value: state.profile[s.k], text: Number(state.profile[s.k]).toFixed(2) }));
  return { disabled: !state.winHdr, hint: hints.join(' '), rows };
}

/** The Screen dropdown: the Windows main screen (no choice) first, then the other screens (the main one again only when
 *  it was chosen by name); an unplugged choice stays listed. */
export function screenOptions(state) {
  const screens = state.screens ?? [];
  const main = screens.find(s => s.primary);
  const out = [{ value: '', label: main ? `Windows main screen (${main.name})` : 'Windows main screen' }];
  for (const s of screens) if (!s.primary || s.device === state.screen) out.push({ value: s.device, label: s.name + (s.hdr ? ' (HDR)' : '') });
  if (state.screen && !screens.some(s => s.device === state.screen)) out.push({ value: state.screen, label: 'Not connected (the main screen is used)' });
  return out;
}
