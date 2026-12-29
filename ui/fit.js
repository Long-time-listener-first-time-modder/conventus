// SPDX-License-Identifier: MIT
// Screen scaling (pure): the launcher is laid out for DESIGN_W x DESIGN_H CSS px and zoomed to fit the window both ways,
// up on big screens and down on small or high-DPI ones (1366x768, 1920x1080 at 125 %), so no screen needs to scroll.
export const DESIGN_W = 1280, DESIGN_H = 900;
const MIN_ZOOM = 0.55;   // below this text gets too small to read: the page scrolls instead

/** The page zoom for a window of w x h CSS px (any aspect: 16:9, 16:10, 21:9, 4:3). */
export function fitZoom(w, h) {
  return Math.max(MIN_ZOOM, Math.min(h / DESIGN_H, w / DESIGN_W));
}
