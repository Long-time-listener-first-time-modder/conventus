// Controller button icons for every button prompt (ui/icons/pad, see its README): the icon is a mask painted in the
// theme's text colour (.pbi), inside a wrapper that gives it the hint text's dark shadow (.pbw).
export const PAD_ICONS = { A: 'a', B: 'b', X: 'x', Y: 'y', LB: 'lb', RB: 'rb', LT: 'lt', RT: 'rt', MENU: 'menu', VIEW: 'view' };
export function padIcon(k) {
  const f = PAD_ICONS[k];
  return f ? `<b class="pbw"><i class="pbi" style="--i:url(icons/pad/${f}.png)" aria-label="${k}"></i></b>` : '';
}
