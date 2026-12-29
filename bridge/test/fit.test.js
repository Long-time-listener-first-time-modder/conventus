// SPDX-License-Identifier: MIT
// Launcher screen scaling: the design fits every window, whatever its size and aspect.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitZoom, DESIGN_W, DESIGN_H } from '../../ui/fit.js';

test('fitZoom: the design fits inside the window at every common size and aspect', () => {
  for (const [w, h] of [[1280, 720], [1366, 768], [1536, 864], [1600, 900], [1920, 1080], [1920, 1200], [2560, 1440], [2560, 1600], [3440, 1440], [3840, 2160], [1024, 768]]) {
    const z = fitZoom(w, h);
    assert.ok(DESIGN_W * z <= w + 0.01 && DESIGN_H * z <= h + 0.01, `${w}x${h}: zoom ${z}`);
    assert.ok(DESIGN_W * z >= w - 0.01 || DESIGN_H * z >= h - 0.01, `${w}x${h}: fills one side`);
  }
});
test('fitZoom: a tiny window stops shrinking at a readable size', () => {
  assert.equal(fitZoom(400, 300), 0.55);
});
