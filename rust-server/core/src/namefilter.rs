// SPDX-License-Identifier: MIT
//! Player-name filter: refuses names containing hate slurs. The word list is `namefilter_words.txt` (the only copy).
//! Names are normalized before matching: lowercase, separators dropped, leetspeak undone, long letter runs collapsed.
use std::sync::OnceLock;

struct Words { sub: Vec<String>, tok: Vec<String>, ok: Vec<String> }

fn words() -> &'static Words {
    static W: OnceLock<Words> = OnceLock::new();
    W.get_or_init(|| {
        let mut w = Words { sub: vec![], tok: vec![], ok: vec![] };
        for line in include_str!("namefilter_words.txt").lines() {
            let line = line.trim();
            if let Some(x) = line.strip_prefix("sub:") { w.sub.push(x.into()); }
            else if let Some(x) = line.strip_prefix("tok:") { w.tok.push(x.into()); }
            else if let Some(x) = line.strip_prefix("ok:") { w.ok.push(x.into()); }
        }
        w
    })
}

/// lowercase, leetspeak undone (`one_as` = what "1" stands for), non-letters dropped, runs of 3+ collapsed to 2
fn normalize(s: &str, one_as: char) -> String {
    let mut out = String::new();
    let (mut last, mut run) = ('\0', 0);
    for c in s.chars().flat_map(char::to_lowercase) {
        let c = match c {
            '0' => 'o', '1' => one_as, '3' => 'e', '4' => 'a', '5' => 's', '7' => 't', '9' => 'g',
            '@' => 'a', '$' => 's', '!' => 'i', c => c,
        };
        if !c.is_alphabetic() { continue; }
        if c == last { run += 1; if run > 2 { continue; } } else { last = c; run = 1; }
        out.push(c);
    }
    out
}

pub fn is_blocked(name: &str) -> bool {
    let w = words();
    for one in ['i', 'l'] {
        // sub: terms, on the whole name with separators gone
        let mut joined = normalize(name, one);
        for ok in &w.ok { joined = joined.replace(ok.as_str(), "|"); }
        if w.sub.iter().any(|t| joined.contains(t.as_str())) { return true; }
        // tok: terms, on each token and on the whole name joined
        let mut cands: Vec<&str> = name.split(|c: char| !(c.is_alphanumeric() || "@$!".contains(c))).filter(|t| !t.is_empty()).collect();
        let all: String = name.chars().filter(|c| c.is_alphanumeric() || "@$!".contains(*c)).collect();
        cands.push(&all);
        for c in cands {
            for v in [c, c.trim_matches(|x: char| x.is_ascii_digit())] {
                let n = normalize(v, one);
                if w.tok.iter().any(|t| n == *t || n.strip_suffix('s') == Some(t.as_str())) { return true; }
            }
        }
    }
    false
}
