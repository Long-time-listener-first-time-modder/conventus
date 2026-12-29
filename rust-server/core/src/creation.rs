// SPDX-License-Identifier: MIT
//! Created fighters (Character Creation) in picks. Spec: docs/design/specs/2026-12-09-created-characters-online-design.md.
//! A creation travels as `{name, data}`: `data` = base64 of the raw-deflated canonical UE text of the game's
//! FLuxProfileData (hook/creation.inc.c). The style is read from the text itself, never from the client.
use base64::Engine;
use serde_json::Value;
use std::io::Read;

/// Inflated text limit (bytes) and packed limit (base64 chars; the server's incoming WebSocket cap is 16 KB).
pub const MAX_TEXT: usize = 98304;
pub const MAX_DATA: usize = 8192;
pub const MAX_NAME: usize = 32;
pub const MAX_THUMB: usize = 12000;

#[derive(Debug, Clone, PartialEq)]
pub struct Creation { pub name: String, pub style: i64, pub data: String }

/// ELuxFightStyle names 0..=34 (the playable range; 35+ are Creation-only placeholders).
const STYLES: [&str; 35] = ["EFS_MITSURUGI", "EFS_MINA", "EFS_TAKI", "EFS_MAXI", "EFS_VOLDO", "EFS_SOPHITIA", "EFS_SIEG", "EFS_IVY",
    "EFS_KILIK", "EFS_XIANGHUA", "EFS_YOSHIMITSU", "EFS_NIGHTMARE", "EFS_ASTAROTH", "EFS_CERVANTES", "EFS_RAPHAEL", "EFS_TALIM",
    "EFS_TIRA", "EFS_ZASALAMEL", "EFS_YOSHIMITSU2", "EFS_GROH", "EFS_AZWEL", "EFS_GERALT", "EFS_LESSER_LIZARDMAN", "EFS_EVIL_KILIK",
    "EFS_EVIL_GROH", "EFS_BOSS_AZWEL", "EFS_INFERNO", "EFS_EDGEMASTER", "EFS_2B", "EFS_CASSANDRA", "EFS_AMY", "EFS_HILDA",
    "EFS_RAKSHA", "EFS_SETSUKA", "EFS_HWANG"];

/// The fight style of a sync text: `styleData=(STYLE=EFS_X,...)`; no STYLE = the default, EFS_MITSURUGI (0).
pub fn style_from_text(t: &str) -> Option<i64> {
    let Some(i) = t.find("styleData=(") else { return Some(0) };
    let rest = &t[i + "styleData=(".len()..];
    let Some(v) = rest.strip_prefix("STYLE=") else { return Some(0) };
    let end = v.find(|c: char| c == ',' || c == ')').unwrap_or(v.len());
    STYLES.iter().position(|s| *s == &v[..end]).map(|p| p as i64)
}

/// Shape checks on a sync text: printable ASCII, balanced parentheses outside quotes, object paths only under /Game/,
/// none of the fields that must never be sent.
pub fn text_refusal(t: &str) -> Option<&'static str> {
    if t.is_empty() || t.len() > MAX_TEXT { return Some("bad size"); }
    if !t.bytes().all(|b| (0x20..0x7f).contains(&b)) { return Some("not plain text"); }
    for f in ["thumbnailTextureParam=", "authorId=", "authorsName=", "lastModified="] { if t.contains(f) { return Some("private field"); } }
    let (mut depth, mut quoted) = (0i64, false);
    for c in t.chars() {
        match c {
            '"' => quoted = !quoted,
            '(' if !quoted => depth += 1,
            ')' if !quoted => { depth -= 1; if depth < 0 { return Some("unbalanced"); } }
            _ => {}
        }
    }
    if depth != 0 || quoted { return Some("unbalanced"); }
    // every object path: '/' after '=' or '(' or ',' starts a path that must be /Game/[A-Za-z0-9_/.]+
    let b = t.as_bytes();
    for i in 0..b.len() {
        if b[i] == b'/' && i > 0 && matches!(b[i - 1], b'=' | b'(' | b',') {
            let p = &t[i..];
            let end = p.find(|c: char| c == ',' || c == ')').unwrap_or(p.len());
            let p = &p[..end];
            if !p.starts_with("/Game/") || !p.chars().all(|c| c.is_ascii_alphanumeric() || "_/.".contains(c)) { return Some("bad path"); }
        }
    }
    None
}

pub fn unpack(data: &str) -> Result<String, &'static str> {
    if data.is_empty() || data.len() > MAX_DATA { return Err("bad size"); }
    let raw = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "bad data")?;
    let mut out = Vec::new();
    flate2::read::DeflateDecoder::new(&raw[..]).take(MAX_TEXT as u64 + 1).read_to_end(&mut out).map_err(|_| "bad data")?;
    if out.len() > MAX_TEXT { return Err("bad size"); }
    String::from_utf8(out).map_err(|_| "not plain text")
}

/// `{name, data}` from a client -> a checked Creation (style from the text).
pub fn parse_creation(v: &Value) -> Result<Creation, &'static str> {
    let name = crate::hub::util::clean(v.get("name"), MAX_NAME + 1);
    if name.is_empty() || name.encode_utf16().count() > MAX_NAME { return Err("bad name"); }
    let data = v.get("data").and_then(Value::as_str).ok_or("bad data")?;
    let text = unpack(data)?;
    if let Some(why) = text_refusal(&text) { return Err(why); }
    let style = style_from_text(&text).ok_or("unknown style")?;
    Ok(Creation { name, style, data: data.to_string() })
}

/// A thumbnail (base64 PNG) small enough to relay, or None.
pub fn check_thumb(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?;
    if s.is_empty() || s.len() > MAX_THUMB { return None; }
    let raw = base64::engine::general_purpose::STANDARD.decode(s).ok()?;
    if !raw.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) { return None; }
    Some(s.to_string())
}

/// Why created fighters are not allowed in this match (None = allowed).
pub fn creation_refusal(mode: &str, ladder: &str, allow_tn: bool) -> Option<&'static str> {
    match mode {
        "ranked" if ladder == "purist" => Some("Created fighters are not allowed in Purist Ranked."),
        "tournament" if !allow_tn => Some("This tournament does not allow created fighters."),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Write;

    const SAMPLE: &str = "(DataFormatVersion=10,creationType=Original,characterName=\"Queen Pink\",styleData=(STYLE=EFS_MINA,WEAPON=EWV_04),\
partsData=(partHead=(part=/Game/Creation/Parts/Imported/Head/head_013_m.head_013_m),partArm=()),modified=True)";

    fn pack(t: &str) -> String {
        let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
        e.write_all(t.as_bytes()).unwrap();
        base64::engine::general_purpose::STANDARD.encode(e.finish().unwrap())
    }

    #[test]
    fn style_names() {
        assert_eq!(style_from_text(SAMPLE), Some(1));
        assert_eq!(style_from_text("(styleData=(WEAPON=EWV_06),x=1)"), Some(0));
        assert_eq!(style_from_text("(characterName=\"A\")"), Some(0));
        assert_eq!(style_from_text("(styleData=(STYLE=EFS_HWANG))"), Some(34));
        assert_eq!(style_from_text("(styleData=(STYLE=EFS_STONE))"), None);
    }

    #[test]
    fn accepts_a_creation() {
        let big = SAMPLE.replace("modified=True", &format!("pad=\"{}\",modified=True", "x".repeat(3000)));
        let c = parse_creation(&json!({ "name": "Queen Pink", "data": pack(&big) })).unwrap();
        assert_eq!((c.name.as_str(), c.style), ("Queen Pink", 1));
    }

    #[test]
    fn rejects_bad_creations() {
        let bad = |name: &str, data: String| parse_creation(&json!({ "name": name, "data": data })).is_err();
        assert!(bad("A", "%%%".into()));
        assert!(bad("A", String::new()));
        assert!(bad("A", pack(&format!("(x=\"{}\")", "y".repeat(MAX_TEXT)))));                 // too big once inflated
        assert!(bad("A", pack(&SAMPLE.replace("Queen", "Qu\u{e9}en"))));                       // non-ASCII
        assert!(bad("A", pack(&SAMPLE.replace("modified=True", "authorId=\"7656\",modified=True"))));
        assert!(bad("A", pack(&SAMPLE.replace("modified=True", "thumbnailTextureParam=(SizeX=1),modified=True"))));
        assert!(bad("A", pack(&SAMPLE.replace("/Game/Creation", "/Script/Engine"))));
        assert!(bad("A", pack(&SAMPLE.replace("partArm=()", "partArm=("))));
        assert!(bad("", pack(SAMPLE)));
        assert!(bad(&"n".repeat(33), pack(SAMPLE)));
        assert!(!bad(&"n".repeat(32), pack(SAMPLE)));
    }

    #[test]
    fn mode_rules() {
        assert_eq!(creation_refusal("ranked", "purist", false), Some("Created fighters are not allowed in Purist Ranked."));
        assert_eq!(creation_refusal("tournament", "purist", false), Some("This tournament does not allow created fighters."));
        assert_eq!(creation_refusal("tournament", "purist", true), None);
        assert_eq!(creation_refusal("ranked", "nhb", false), None);
        assert_eq!(creation_refusal("casual", "purist", false), None);
    }

    #[test]
    fn thumbs() {
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2]);
        assert!(check_thumb(Some(&json!(png))).is_some());
        assert!(check_thumb(Some(&json!("aGVsbG8="))).is_none());
        assert!(check_thumb(Some(&json!("A".repeat(MAX_THUMB + 4)))).is_none());
    }
}
