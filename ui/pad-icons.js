// SPDX-License-Identifier: MIT
// Controller button icons for every button prompt (ui/icons/pad, see its README): the icon is a mask painted in the
// theme's text colour (.pbi), inside a wrapper that gives it the hint text's dark shadow (.pbw). Each icon carries all
// four looks (Xbox, PlayStation, Switch, by position); the page's data-pad attribute picks one (ui/style.css), so a
// change of controller changes every prompt on the screen at once.
export const PAD_ICONS = { A: 'a', B: 'b', X: 'x', Y: 'y', LB: 'lb', RB: 'rb', LT: 'lt', RT: 'rt', MENU: 'menu', VIEW: 'view' };
/** The icons a family draws itself; the others are the Xbox ones. */
export const FAMILY_ICONS = { ps: ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'view'], ns: ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'menu', 'view'], any: ['a', 'b', 'x', 'y'] };
const ARMS = { up: ['M8.7 1.5h8.6V8.7L13 13 8.7 8.7z', 'M13 3.4l2.6 3.5h-5.2z'], right: ['M24.5 8.7v8.6H17.3L13 13l4.3-4.3z', 'M22.6 13l-3.5 2.6v-5.2z'],
  down: ['M17.3 24.5H8.7V17.3L13 13l4.3 4.3z', 'M13 22.6l-2.6-3.5h5.2z'], left: ['M1.5 17.3V8.7H8.7L13 13l-4.3 4.3z', 'M3.4 13l3.5-2.6v5.2z'] };
/** The d-pad: a cross whose arms for the directions that do nothing here are faded; the ones to press have an arrow. */
export function dpadIcon(...dirs) {
  const arm = d => (dirs.includes(d) ? `<path d="${ARMS[d][0]}"/><path class="pbd-a" d="${ARMS[d][1]}"/>` : `<path class="pbd-off" d="${ARMS[d][0]}"/>`);
  return `<b class="pbw"><svg class="pbd" viewBox="0 0 26 26" role="img" aria-label="D-pad ${dirs.join(' ')}">${Object.keys(ARMS).map(arm).join('')}</svg></b>`;
}
export function padIcon(k) {
  const f = PAD_ICONS[k]; if (!f) return '';
  const own = Object.entries(FAMILY_ICONS).filter(([, l]) => l.includes(f)).map(([fam]) => `;--${fam}:url(icons/pad/${fam}/${f}.png)`).join('');
  return `<b class="pbw"><i class="pbi" style="--xb:url(icons/pad/${f}.png)${own}" aria-label="${k}"></i></b>`;
}
