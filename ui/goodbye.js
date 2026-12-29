// SPDX-License-Identifier: MIT
// The closing screen (Exit): the launcher's own moon and clouds behind, a fighter in their time-up pose, the words in front.
// The fighters are cut-out clips with a see-through background (ui/goodbye/<roster id>.webm, drawn for a 1080-line screen).
// A line of the game is said once over the music that fades in. The bridge closes the game meanwhile and says 'bye' when the window may go: then the picture and the music fade out.
export const FIGHTERS = ['mitsurugi', 'seongmina', 'taki', 'maxi', 'voldo', 'sophitia', 'siegfried', 'ivy', 'kilik', 'xianghua', 'yoshimitsu', 'nightmare', 'astaroth', 'inferno', 'cervantes',
  'raphael', 'talim', 'tira', 'zasalamel', 'groh', 'azwel', 'geralt', 'amy', 'cassandra', 'hilde', 'haohmaru', 'setsuka', 'hwangseo', '2b'];
// lines of the clip below their feet (a weapon's tip hangs lower), at most what the screen has room for
export const FEET = { mitsurugi: 7, seongmina: 54, taki: 44, maxi: 21, voldo: 53, sophitia: 17, siegfried: 10, ivy: 45, kilik: 54, xianghua: 8, yoshimitsu: 54, nightmare: 8, astaroth: 10, inferno: 46, cervantes: 54, raphael: 28, talim: 48, tira: 20, zasalamel: 15, groh: 54, azwel: 54, geralt: 13, amy: 25, cassandra: 26, hilde: 44, haohmaru: 54, setsuka: 10, hwangseo: 54, '2b': 29 };
export const HOLD_MS = 4000;        // the shortest time it stands
const KEY = 'sc6.goodbyeNext', FADE = 0.5;   // seconds one fighter takes to fade into the next (.goodbye video in style.css)

/** The next fighter of a shuffled list that lasts over many exits: each one once before any comes again, never one twice in a row. peek: only say who it is. */
export function nextFighter(store, peek = false, rnd = Math.random) {
  let s = {};
  try { s = JSON.parse(store.getItem(KEY)) ?? {}; } catch {}
  let left = (Array.isArray(s.left) ? s.left : []).filter(f => FIGHTERS.includes(f));
  if (!left.length) {
    left = [...FIGHTERS];
    for (let i = left.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [left[i], left[j]] = [left[j], left[i]]; }
    if (left[0] === s.last) left.push(left.shift());
  }
  const f = left[0];
  store.setItem(KEY, JSON.stringify(peek ? { last: s.last, left } : { last: f, left: left.slice(1) }));
  return f;
}

export function createGoodbye({ music, say = () => {}, store = localStorage, doc = document } = {}) {
  let now = null, next = null, box = null;
  /** A fighter's clip, loaded whole and waiting. */
  function load() {
    const v = doc.createElement('video');
    Object.assign(v, { muted: true, playsInline: true, preload: 'auto', disablePictureInPicture: true });
    v.dataset.fighter = nextFighter(store, true);   // off the list only when they come on
    v.addEventListener('loadedmetadata', () => v.style.setProperty('--h', v.videoHeight / 1080));
    v.style.setProperty('--low', FEET[v.dataset.fighter] / 1080);
    v.addEventListener('timeupdate', () => { if (v.duration - v.currentTime <= FADE) turn(v); });
    v.addEventListener('ended', () => turn(v));
    v.ready = fetch(`goodbye/${v.dataset.fighter}.webm`).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(b => { v.src = URL.createObjectURL(b); return true; }).catch(() => false);
    return v;
  }
  /** The exit question opened: load the first clip, so it plays at once on Yes. */
  function prepare() { now ??= load(); }
  /** Put a clip on the stage; the one after it loads meanwhile. */
  function enter(v) {
    box.prepend(v); nextFighter(store); next = load();
    v.ready.then(ok => { if (ok) v.play().catch(() => {}); void v.offsetWidth; v.classList.add('on'); });   // offsetWidth: drawn see-through first, so it fades
  }
  /** A pose is over: it fades out and the next fighter fades in. */
  function turn(v) {
    if (v !== now || !box) return;
    now = next; enter(now); v.classList.remove('on');
    setTimeout(() => { v.remove(); URL.revokeObjectURL?.(v.src); }, FADE * 1000 + 100).unref?.();
  }
  function show() {
    if (box) return;
    prepare();
    box = doc.createElement('div'); box.className = 'goodbye'; box.setAttribute('role', 'status');
    const h = doc.createElement('h1'), p = doc.createElement('p');
    h.textContent = 'Conventus is closing'; p.textContent = 'See you on the next stage';
    box.append(h, p); doc.body.append(box); doc.body.classList.add('is-closing');
    enter(now); music.farewell(); say();
  }
  /** Fade to black over ms, with the music. */
  function leave(ms) {
    if (!box) return;
    const cover = doc.createElement('div'); cover.className = 'goodbye-out'; cover.style.animationDuration = ms + 'ms';
    doc.body.append(cover); music.fadeOut(ms / 1000);
  }
  return { prepare, show, leave };
}
