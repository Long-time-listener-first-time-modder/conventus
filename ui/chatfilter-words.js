// SPDX-License-Identifier: MIT
// Chat filter word lists (ui/chatfilter.js). Matching is on each word after normalizing (lowercase, leetspeak undone,
// stretched letters cut): sub = anywhere in the word, pre = the word starts with it, tok = the whole word (+s / +es),
// ok = innocent words that contain a term (taken out first). The hate slurs are the player-name filter's
// (rust-server/core/src/namefilter_words.txt, its sub: / tok: / ok: lines): change them there and here together
// (bridge/test/chatfilter.test.js checks). The rest: strong swearing and sexual words; mild words (damn, hell, crap) stay.
export const CHAT_WORDS = {
  sub: ["arsehole", "asshole", "bastard", "bitch", "blowjob", "cocksuck", "coonass", "cunt", "dickhead", "dildo", "fagg", "faggot", "fuck", "jigaboo", "jizz", "motherf", "nigg", "porchmonkey", "raghead", "sandmonkey", "shit", "skank", "slut", "towelhead", "twat", "wetback", "whore"],
  pre: ["cumshot", "porn", "wank"],
  tok: ["beaner", "chink", "cock", "coon", "cum", "dick", "dyke", "fag", "gook", "kike", "negroid", "nigger", "paki", "prick", "pussies", "pussy", "rape", "raped", "raping", "rapist", "retard", "retarded", "spic", "tard", "tits", "titties", "tranny"],
  ok: ["cocktail", "scunthorpe", "shiitake", "shitake", "snigger", "sniggered", "sniggering"],
};
