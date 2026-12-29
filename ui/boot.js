// SPDX-License-Identifier: MIT
// Runs before the first paint (index.html, a plain script in <body>, not a module).
// - The chosen launcher theme (ui/look.js keeps this cache), so there is no flash of the other look. This was an inline
//   script; the page's Content-Security-Policy now allows only the launcher's own script files (security review 2026-12-21).
// - A picture marked data-gone-on-error is removed when it fails to load (was onerror="this.remove()", which the same
//   policy blocks). Load errors do not bubble, so this listens in the capture phase.
(function () { var b = document.body, c = null; try { c = JSON.parse(localStorage.getItem('sc6.lookCache')); } catch (e) {}
  if (!c || (c.look !== 'game' && c.look !== 'dark')) c = { look: 'game', scene: 'crimson', paint: 'on', vars: {} };
  b.dataset.look = c.look; b.dataset.scene = c.scene || 'crimson'; b.dataset.marks = c.marks || 'on'; b.dataset.paint = c.paint || 'off';
  if (c.layout) { var st = document.createElement('style'); st.id = 'theme-layout'; st.textContent = c.layout; document.head.appendChild(st); }
  for (var k in c.vars || {}) if (/^--t-[A-Za-z]+$/.test(k)) b.style.setProperty(k, c.vars[k]); })();
window.addEventListener('error', function (e) {
  var t = e.target;
  if (t && t.tagName === 'IMG' && t.hasAttribute('data-gone-on-error')) t.remove();
}, true);
