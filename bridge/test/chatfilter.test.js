// Chat filter (ui/chatfilter.js): strong words masked, innocent words kept, in step with the player-name filter's list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { maskChat, isRude } from '../../ui/chatfilter.js';
import { CHAT_WORDS } from '../../ui/chatfilter-words.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const NAME_WORDS = path.join(here, '..', '..', 'rust-server', 'core', 'src', 'namefilter_words.txt');

test('strong words become asterisks; the rest of the line is kept', () => {
  assert.equal(maskChat('what the fuck was that'), 'what the **** was that');
  assert.equal(maskChat('Bullshit!'), '********!');
  assert.equal(maskChat('you absolute b!tch, gg'), 'you absolute *****, gg');
  assert.equal(maskChat('fuuuuuck'), '********');
  assert.equal(maskChat('sh1t happens'), '**** happens');
  assert.equal(maskChat('F.U.C.K'), '*******');
  assert.equal(maskChat('nice dick move'), 'nice **** move');
});

test('innocent words that contain a term are kept, and mild words stay', () => {
  for (const s of ['cocktail party in Scunthorpe', 'peacock and Hancock', 'a classy assassin', 'grape therapist',
    'damn, what the hell', 'crap', 'see you tonight', 'Nightmare main', 'good night, Sir Knight', 'Dickens', 'shuttlecock', 'swanky', 'shiitake', 'Analysis', 'cumulative', 'title'])
    assert.equal(maskChat(s), s, s);
});

test('empty and odd input', () => {
  assert.equal(maskChat(''), '');
  assert.equal(maskChat(null), '');
  assert.equal(maskChat('   gg   wp  '), '   gg   wp  ');
  assert.equal(maskChat('🙂 gg'), '🙂 gg');
});

test('every slur of the player-name filter is in the chat list and masked; its ok words are not', () => {
  const lines = fs.readFileSync(NAME_WORDS, 'utf8').split(/\r?\n/).map(l => l.trim());
  const of = p => lines.filter(l => l.startsWith(p)).map(l => l.slice(p.length));
  for (const t of of('sub:')) { assert.ok(CHAT_WORDS.sub.includes(t), 'sub term missing from chatfilter-words.js'); assert.ok(isRude(t)); }
  for (const t of of('tok:')) { assert.ok(CHAT_WORDS.tok.includes(t), 'tok term missing from chatfilter-words.js'); assert.ok(isRude(t)); }
  for (const t of of('ok:')) { assert.ok(CHAT_WORDS.ok.includes(t), 'ok word missing from chatfilter-words.js'); assert.equal(isRude(t), false); }
});
