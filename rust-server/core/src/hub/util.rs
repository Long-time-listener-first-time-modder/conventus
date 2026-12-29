// SPDX-License-Identifier: MIT
//! JS-semantics helpers for the hub port.
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde_json::{Map, Value};

/// Marks an object field that JS would leave `undefined` (JSON.stringify drops it; in arrays it becomes null).
pub const UNDEF: &str = "\u{0}__undefined__\u{0}";
pub fn undef() -> Value { Value::String(UNDEF.into()) }
pub fn is_undef(v: &Value) -> bool { matches!(v, Value::String(s) if s == UNDEF) }
/// `x?.y` style optional: missing -> undefined marker.
pub fn opt(v: Option<&Value>) -> Value { v.cloned().unwrap_or_else(undef) }

/// Removes undefined markers the way JSON.stringify would.
pub fn strip(v: Value) -> Value {
    match v {
        Value::Object(o) => Value::Object(o.into_iter().filter(|(_, v)| !is_undef(v)).map(|(k, v)| (k, strip(v))).collect()),
        Value::Array(a) => Value::Array(a.into_iter().map(|v| if is_undef(&v) { Value::Null } else { strip(v) }).collect()),
        x => x,
    }
}

/// crypto.randomBytes(n).toString('base64url')
pub fn uid(n: usize) -> String {
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}

/// crypto.randomBytes(4).readUInt32LE(0)
pub fn seed32() -> u32 { rand::thread_rng().next_u32() }

/// JS `String(v)` for the kinds clients send.
pub fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => js_num_str(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

pub fn js_num_str(x: f64) -> String {
    if x.is_nan() { "NaN".into() } else if x.is_infinite() { if x > 0.0 { "Infinity".into() } else { "-Infinity".into() } }
    else if x.fract() == 0.0 && x.abs() < 1e21 { format!("{}", x as i64) } else { format!("{}", x) }
}

/// UTF-16 length (JS string .length).
pub fn js_len(s: &str) -> usize { s.encode_utf16().count() }

/// JS `.slice(0, max)` on UTF-16 units (cut at a char boundary).
pub fn js_slice(s: &str, max: usize) -> String {
    let mut n = 0;
    let mut out = String::new();
    for ch in s.chars() {
        n += ch.len_utf16();
        if n > max { break; }
        out.push(ch);
    }
    out
}

fn js_ws(c: char) -> bool { c.is_whitespace() || c == '\u{feff}' }

/// `clean(s, max)`: String(s ?? ''), control characters removed, trimmed, at most max UTF-16 units.
pub fn clean(v: Option<&Value>, max: usize) -> String {
    let s = match v { None | Some(Value::Null) => String::new(), Some(v) => js_string(v) };
    let s: String = s.chars().filter(|c| !((*c as u32) <= 0x1f || *c as u32 == 0x7f)).collect();
    js_slice(s.trim_matches(js_ws), max)
}

/// JS ToInt32.
pub fn to_int32(v: &Value) -> i64 {
    let x = match v { Value::Number(n) => n.as_f64().unwrap_or(f64::NAN), other => crate::js::to_number(other) };
    if !x.is_finite() { return 0; }
    let m = x.trunc().rem_euclid(4294967296.0);
    let m = if m >= 2147483648.0 { m - 4294967296.0 } else { m };
    m as i64
}

pub fn is_integer(v: &Value) -> bool { v.as_f64().map(|x| x.is_finite() && x.fract() == 0.0).unwrap_or(false) }
/// Number.isFinite (no coercion).
pub fn is_finite(v: &Value) -> bool { v.as_f64().map(f64::is_finite).unwrap_or(false) }

pub fn arr(v: &Value) -> &[Value] { v.as_array().map(|a| a.as_slice()).unwrap_or(&[]) }
pub fn incl(a: &Value, x: &Value) -> bool { arr(a).contains(x) }
pub fn incl_s(a: &Value, x: &str) -> bool { arr(a).iter().any(|v| v.as_str() == Some(x)) }
/// players.find(x => x !== pid)
pub fn other(players: &Value, pid: &str) -> Option<String> {
    arr(players).iter().find(|x| x.as_str() != Some(pid)).and_then(|x| x.as_str().map(String::from))
}
pub fn strs(a: &Value) -> Vec<String> { arr(a).iter().filter_map(|x| x.as_str().map(String::from)).collect() }

pub fn omap(v: &mut Value) -> &mut Map<String, Value> { crate::js::obj(v) }

/// JS `?? d` on a numeric field (null/undefined -> d); other values are taken as numbers.
pub fn numf(v: &Value, d: f64) -> f64 {
    match v { Value::Null => d, Value::Number(n) => n.as_f64().unwrap_or(f64::NAN), other => crate::js::to_number(other) }
}

pub fn pair_key(a: &str, b: &str) -> String { if a < b { format!("{a}|{b}") } else { format!("{b}|{a}") } }

/// Numeric x.y.z comparison; a suffix such as -prealpha is ignored.
pub fn compare_versions(a: &str, b: &str) -> i32 {
    fn parse_int(x: &str) -> i64 {
        let t = x.trim_start();
        let (sign, t) = if let Some(r) = t.strip_prefix('-') { (-1, r) } else if let Some(r) = t.strip_prefix('+') { (1, r) } else { (1, t) };
        let d: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
        d.parse::<i64>().map(|n| n * sign).unwrap_or(0)
    }
    let n = |v: &str| v.split('-').next().unwrap_or("").split('.').map(parse_int).collect::<Vec<_>>();
    let (x, y) = (n(a), n(b));
    for i in 0..x.len().max(y.len()) {
        let d = x.get(i).copied().unwrap_or(0) - y.get(i).copied().unwrap_or(0);
        if d != 0 { return if d > 0 { 1 } else { -1 }; }
    }
    0
}

/// JS truthiness of a field.
pub fn t(v: &Value) -> bool { crate::js::truthy(Some(v)) }

/// `owned` from a launcher message: the roster ids of the DLC fighters its game owns (None if it sent no list).
pub(crate) fn owned_list(m: &Value) -> Option<Vec<String>> {
    m.get("owned")?.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).filter(|x| crate::roster::is_roster_id(x)).collect())
}
