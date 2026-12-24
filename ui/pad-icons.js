// Controller button icons for every button prompt (ui/icons/pad, see its README): the icon is a mask painted in the
// theme's text colour (.pbi), inside a wrapper that gives it the hint text's dark shadow (.pbw). Each icon carries all
// four looks (Xbox, PlayStation, Switch, by position); the page's data-pad attribute picks one (ui/style.css), so a
// change of controller changes every prompt on the screen at once.
export const PAD_ICONS = { A: 'a', B: 'b', X: 'x', Y: 'y', LB: 'lb', RB: 'rb', LT: 'lt', RT: 'rt', MENU: 'menu', VIEW: 'view' };
/** The icons a family draws itself; the others are the Xbox ones. */
export const FAMILY_ICONS = { ps: ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'view'], ns: ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'menu', 'view'], any: ['a', 'b', 'x', 'y'] };
export function padIcon(k) {
  const f = PAD_ICONS[k]; if (!f) return '';
  const own = Object.entries(FAMILY_ICONS).filter(([, l]) => l.includes(f)).map(([fam]) => `;--${fam}:url(icons/pad/${fam}/${f}.png)`).join('');
  return `<b class="pbw"><i class="pbi" style="--xb:url(icons/pad/${f}.png)${own}" aria-label="${k}"></i></b>`;
}
