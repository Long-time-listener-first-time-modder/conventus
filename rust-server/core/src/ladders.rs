// SPDX-License-Identifier: MIT
//! Ranked ladders: each account has `ladders.purist` (standard cast, no Inferno / created fighters) and `ladders.nhb`
//! (No Holds Barred: anything goes), each with its own rating, rank, placement, protection and record.
//! Design: docs/design/specs/2026-12-03-ranked-ladders-design.md.
use crate::js::num;
use crate::ranked::PLACEMENT_GAMES;
use crate::rating::rank_for;
use serde_json::{json, Map, Value};

pub const LADDERS: [&str; 2] = ["purist", "nhb"];
/// Fields that live in a ladder block (moved out of the flat record by the migration).
pub const LADDER_FIELDS: [&str; 9] = ["rating", "wins", "losses", "rankedGames", "placementLeft", "protectLeft", "protectFloor", "peakRank", "winStreak"];
/// Flat fields the migration moves into `ladders.purist` (wins/losses stay on the account: they count casual games too).
const MOVED: [&str; 7] = ["rating", "rankedGames", "placementLeft", "protectLeft", "protectFloor", "peakRank", "winStreak"];

/// A missing or unknown ladder is Purist (older launchers send none).
pub fn ladder_name(v: Option<&Value>) -> &'static str {
    match v.and_then(Value::as_str) { Some("nhb") => "nhb", _ => "purist" }
}

pub fn default_ladder() -> Value {
    json!({ "rating": 1500, "wins": 0, "losses": 0, "rankedGames": 0, "placementLeft": num(PLACEMENT_GAMES),
            "protectLeft": 0, "protectFloor": 0, "peakRank": rank_for(1500.0).index, "winStreak": 0 })
}

/// Moves a pre-ladders record's flat ranked fields into `ladders.purist`, creates missing ladders and fills missing
/// ladder fields, and drops stale flat copies. Returns true when the record had no `ladders` (a real migration).
pub fn migrate_record(rec: &mut Value) -> bool {
    let Some(o) = rec.as_object_mut() else { return false };
    let migrated = !o.get("ladders").map(Value::is_object).unwrap_or(false);
    if migrated {
        let mut purist = default_ladder();
        let games = o.get("rankedGames").and_then(Value::as_f64);
        for k in MOVED {
            if let Some(v) = o.get(k).filter(|v| !v.is_null()) { purist[k] = v.clone(); }
        }
        if o.get("placementLeft").map(Value::is_null).unwrap_or(true) {
            purist["placementLeft"] = num((PLACEMENT_GAMES - games.unwrap_or(0.0)).max(0.0));
        }
        if o.get("peakRank").map(Value::is_null).unwrap_or(true) {
            purist["peakRank"] = json!(rank_for(purist["rating"].as_f64().unwrap_or(1500.0)).index);
        }
        o.insert("ladders".into(), json!({ "purist": purist }));
    }
    for k in MOVED { o.shift_remove(k); }
    let ls = o.get_mut("ladders").unwrap().as_object_mut().unwrap();
    for name in LADDERS {
        let l = ls.entry(name).or_insert_with(default_ladder);
        if !l.is_object() { *l = default_ladder(); }
        let d = default_ladder();
        let lo = l.as_object_mut().unwrap();
        for k in LADDER_FIELDS { if !lo.contains_key(k) { lo.insert(k.into(), d[k].clone()); } }
    }
    migrated
}

/// The named ladder block of a record (Null if the record has none).
pub fn ladder<'a>(rec: &'a Value, name: &str) -> &'a Value {
    static NULL: Value = Value::Null;
    rec.get("ladders").and_then(|l| l.get(name)).unwrap_or(&NULL)
}

/// The named ladder block, created from defaults if missing.
pub fn ladder_mut<'a>(rec: &'a mut Value, name: &str) -> &'a mut Map<String, Value> {
    migrate_record(rec);
    rec["ladders"].as_object_mut().unwrap().entry(name).or_insert_with(default_ladder).as_object_mut().unwrap()
}

/// Rating of a ladder (1500 when missing).
pub fn ladder_rating(rec: &Value, name: &str) -> f64 { ladder(rec, name).get("rating").and_then(Value::as_f64).unwrap_or(1500.0) }
