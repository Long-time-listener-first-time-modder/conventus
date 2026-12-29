// SPDX-License-Identifier: MIT
//! Small helpers that reproduce JavaScript number/JSON semantics, so output matches the Node server exactly.
use serde_json::{Map, Value};

/// JS `Math.round`: halves round toward +Infinity.
pub fn round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// A JSON number the way `JSON.stringify` prints it: integral values without a fraction.
pub fn num(x: f64) -> Value {
    if x.is_finite() && x.fract() == 0.0 && x.abs() < 9.007_199_254_740_992e15 {
        Value::from(x as i64)
    } else if x.is_finite() {
        Value::from(x)
    } else {
        Value::Null // JSON.stringify(NaN/Infinity) -> null
    }
}

/// `Number(v)` for the value kinds clients send.
pub fn to_number(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::Bool(b) => if *b { 1.0 } else { 0.0 },
        Value::Null => 0.0,
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }
        }
        Value::Array(a) => match a.len() { 0 => 0.0, 1 => to_number(&a[0]), _ => f64::NAN },
        Value::Object(_) => f64::NAN,
    }
}

/// `v[k]` as a number, `d` if missing/not a number (JS `?? d` on numeric fields).
pub fn f(v: &Value, k: &str, d: f64) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(d)
}

pub fn s<'a>(v: &'a Value, k: &str) -> Option<&'a str> { v.get(k).and_then(Value::as_str) }

/// JS truthiness.
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|x| x != 0.0 && !x.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

pub fn obj(v: &mut Value) -> &mut Map<String, Value> {
    if !v.is_object() { *v = Value::Object(Map::new()); }
    v.as_object_mut().unwrap()
}

/// `JSON.parse(JSON.stringify(x))`-style normalisation: integral floats become integers.
pub fn normalize(v: Value) -> Value {
    match v {
        Value::Number(n) => match n.as_f64() { Some(x) if !n.is_i64() && !n.is_u64() => num(x), _ => Value::Number(n) },
        Value::Array(a) => Value::Array(a.into_iter().map(normalize).collect()),
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, normalize(v))).collect()),
        x => x,
    }
}
