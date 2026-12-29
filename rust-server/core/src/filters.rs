// SPDX-License-Identifier: MIT
//! Ranked search filters (port of server/src/filters.js). Filters are hard rules and mutual.
use crate::js::{num, round, to_number};
use serde_json::{json, Value};

pub fn default_filters() -> Value { json!({ "minBars": 0, "ctype": "any", "maxPing": 0, "rankUp": 5 }) }

const CTYPES: [&str; 3] = ["any", "wired", "wifi"];

fn int(v: Option<&Value>, d: f64) -> f64 {
    // JS: Number(undefined) is NaN -> default.
    match v {
        None => d,
        Some(v) => { let n = to_number(v); if n.is_finite() { round(n) } else { d } }
    }
}

pub fn normalize_filters(raw: Option<&Value>) -> Value {
    let empty = json!({});
    let f = match raw { Some(v) if v.is_object() || v.is_array() => v, _ => &empty };
    let g = |k: &str| f.get(k);
    let min_bars = int(g("minBars"), 0.0).max(0.0).min(4.0);
    let ctype = match g("ctype").and_then(Value::as_str) { Some(c) if CTYPES.contains(&c) => c, _ => "any" };
    let mut max_ping = int(g("maxPing"), 0.0);
    max_ping = if max_ping <= 0.0 { 0.0 } else { (10.0 * round(max_ping.max(40.0) / 10.0)).min(300.0) };
    let rank_up = int(g("rankUp"), 5.0).max(0.0).min(5.0);
    json!({ "minBars": num(min_bars), "ctype": ctype, "maxPing": num(max_ping), "rankUp": num(rank_up) })
}

pub fn bars_for(ping: f64, stalls: bool) -> f64 {
    let bars: f64 = if ping < 60.0 { 4.0 } else if ping < 100.0 { 3.0 } else if ping < 150.0 { 2.0 } else { 1.0 };
    (bars - if stalls { 1.0 } else { 0.0 }).max(1.0f64)
}

fn ff(v: &Value, k: &str) -> f64 { v.get(k).map(to_number).unwrap_or(f64::NAN) }

fn one_way(me: &Value, opp: &Value) -> bool {
    let fl = &me["filters"];
    ff(opp, "rankIndex") <= ff(me, "rankIndex") + ff(fl, "rankUp")
        && (fl["ctype"] == "any" || fl["ctype"] == opp["ctype"])
}

/// Rank + connection-type filters, both ways. a/b = { rankIndex, ctype, filters }.
pub fn static_pass(a: &Value, b: &Value) -> bool { one_way(a, b) && one_way(b, a) }

fn link_ok(f: &Value, ping: f64, bars: f64) -> bool {
    let mp = ff(f, "maxPing");
    let mp_set = !(mp == 0.0 || mp.is_nan());
    (!mp_set || ping <= mp) && bars >= ff(f, "minBars")
}

pub fn link_pass(a: &Value, b: &Value, link: &Value) -> bool {
    let (p, bars) = (ff(link, "ping"), ff(link, "bars"));
    link_ok(&a["filters"], p, bars) && link_ok(&b["filters"], p, bars)
}

pub fn ping_lower_bound(a: &Value, b: &Value) -> f64 {
    let h = |v: &Value| v.get("hubRtt").filter(|x| !x.is_null()).map(to_number).unwrap_or(0.0);
    (h(a) - h(b)).abs()
}
