// SPDX-License-Identifier: MIT
// Chat filter (launcher, display only): words too strong for a general audience become asterisks. On by default;
// Options > Launcher > Filter chat turns it off for this PC. The words are in chatfilter-words.js; the hate slurs there
// are the player-name filter's (rust-server/core/src/namefilter_words.txt), kept equal by bridge/test/chatfilter.test.js.
import { CHAT_WORDS } from './chatfilter-words.js';

// lowercase, leetspeak undone (one = what "1" stands for), non-letters dropped, runs of 3+ letters cut to 2
function normalize(s, one) {
  let out = '', last = '', run = 0;
  for (let c of s.toLowerCase()) {
    c = { 0: 'o', 1: one, 3: 'e', 4: 'a', 5: 's', 7: 't', 9: 'g', '@': 'a', $: 's', '!': 'i' }[c] ?? c;
    if (!/\p{L}/u.test(c)) continue;
    if (c === last) { if (++run > 2) continue; } else { last = c; run = 1; }
    out += c;
  }
  return out;
}
const single = s => s.replace(/(\p{L})\1+/gu, '$1');   // "fuuuck" -> "fuck"; only for terms still 4+ letters long after it (a 3-letter rest is in "night")

/** Is this one word (punctuation already stripped) too strong? */
export function isRude(word, words = CHAT_WORDS) {
  for (const one of ['i', 'l']) {
    let n = normalize(word, one);
    if (!n) continue;
    for (const ok of words.ok) n = n.split(ok).join('|');
    const n1 = single(n);
    const hit = t => n.includes(t) || (single(t).length >= 4 && n1.includes(single(t)));
    if (words.sub.some(hit)) return true;
    if (words.pre.some(t => n.startsWith(t) || (single(t).length >= 4 && n1.startsWith(single(t))))) return true;
    if (words.tok.some(t => n === t || n === t + 's' || n === t + 'es')) return true;
  }
  return false;
}

// letters written one by one ("f u c k", "f. u. c. k"): one character (repeated or not) at a time, 3 or more in a row
const SPELLED = /(?<![\p{L}\p{N}@$!])([\p{L}\p{N}@$!])\1*(?:[^\p{L}\p{N}@$!]*\s[^\p{L}\p{N}@$!]*([\p{L}\p{N}@$!])\2*(?![\p{L}\p{N}@$])){2,}/gu;

/** A run of single letters that spells a strong word anywhere in it becomes asterisks as a whole; mostly numbers ("4 5 5") never do. */
function maskSpelled(run, words) {
  const parts = run.match(/([\p{L}\p{N}@$!])\1*/gu);
  for (let i = 0; i < parts.length; i++) for (let j = i + 3; j <= parts.length; j++) {
    const w = parts.slice(i, j);
    if (w.filter(p => /\p{L}/u.test(p)).length * 2 > w.length && isRude(w.join(''), words)) return '*'.repeat(Math.max(4, parts.length));
  }
  return run;
}

/** The chat line with every too-strong word turned into asterisks (its length); punctuation and spacing are kept. */
export function maskChat(text, words = CHAT_WORDS) {
  return String(text ?? '').replace(SPELLED, run => maskSpelled(run, words)).replace(/[^\s]+/g, tok => {
    const m = tok.match(/^([^\p{L}\p{N}@$]*)(.*?)([^\p{L}\p{N}]*)$/u);
    const [, lead, core, trail] = m ?? ['', '', tok, ''];
    if (!core || !isRude(core, words)) return tok;
    return lead + '*'.repeat(Math.max(4, [...core].length)) + trail;
  });
}

/** Options: on unless turned off on this PC. */
export const chatFilterOn = () => localStorage.getItem('sc6.chatFilter') !== '0';
export const setChatFilter = on => localStorage.setItem('sc6.chatFilter', on ? '1' : '0');
/** What a chat line shows: masked while the filter is on. */
export const chatText = text => (chatFilterOn() ? maskChat(text) : String(text ?? ''));
