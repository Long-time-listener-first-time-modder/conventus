// SPDX-License-Identifier: MIT
//! Ranked record: placement, disconnect penalties, demotion protection, titles and badges (port of ranked.js).
use crate::filters::default_filters;
use crate::js::{f, num, round};
use crate::rating::{rank_for, rate_match, Rank};
use serde_json::{json, Map, Value};

pub const PLACEMENT_GAMES: f64 = 5.0;
pub const RECENT_WINDOW: usize = 20;
pub const DC_EXTRA: f64 = 10.0;
pub const COOLDOWN_MIN: [f64; 3] = [5.0, 15.0, 60.0];
pub const COOLDOWN_RESET_CLEAN: f64 = 10.0;
pub const PROTECT_GAMES: f64 = 3.0;

/// Fills in the ranked fields an older account record lacks (mutates it).
/// Per-ladder fields (rating, placement, protection, peak, streak) live in `ladders.{purist,nhb}` (crate::ladders);
/// a pre-ladders record is migrated here.
pub fn with_ranked_defaults(rec: &mut Value) {
    let defaults: [(&str, Value); 11] = [
        ("titles", json!([])), ("badges", json!([])), ("shownTitle", Value::Null), ("shownBadges", json!([])),
        ("recent", json!([])), ("cooldownUntil", json!(0)), ("cooldownStep", json!(0)),
        ("cleanSinceCooldown", json!(0)), ("cleanStreak", json!(0)),
        ("filters", default_filters()), ("_", Value::Null),
    ];
    let o = crate::js::obj(rec);
    for (k, v) in defaults.into_iter() {
        if k == "_" { continue; }
        if !o.contains_key(k) { o.insert(k.to_string(), v); }
    }
    crate::ladders::migrate_record(rec);
}

pub fn reliability(rec: &Value) -> Option<f64> {
    let recent = rec.get("recent").and_then(Value::as_array)?;
    if recent.is_empty() { return None; }
    let clean = recent.iter().filter(|x| *x == "clean").count() as f64;
    Some(round(100.0 * clean / recent.len() as f64))
}

fn arr<'a>(o: &'a mut Map<String, Value>, k: &str) -> &'a mut Vec<Value> {
    let e = o.entry(k.to_string()).or_insert_with(|| json!([]));
    if !e.is_array() { *e = json!([]); }
    e.as_array_mut().unwrap()
}

fn unlock(rec: &mut Map<String, Value>, id: &str, out: &mut Vec<Value>) {
    if arr(rec, "titles").iter().any(|t| t == id) { return; }
    arr(rec, "titles").push(json!(id));
    arr(rec, "badges").push(json!(id));
    out.push(json!(id));
}

fn g(o: &Map<String, Value>, k: &str) -> f64 { o.get(k).and_then(Value::as_f64).unwrap_or(f64::NAN) }
fn set(o: &mut Map<String, Value>, k: &str, x: f64) { o.insert(k.to_string(), num(x)); }

pub struct RankedResult { pub delta_win: f64, pub delta_lose: f64, pub changes: Map<String, Value> }

impl RankedResult {
    pub fn to_json(&self) -> Value {
        json!({ "deltaWin": num(self.delta_win), "deltaLose": num(self.delta_lose), "changes": Value::Object(self.changes.clone()) })
    }
}

/// Rates one ranked match and updates both records (mutates them). `top10(id, win, lose)` = that player is in the top 10,
/// given both records as they are at that moment (JS checks it at the end of each player's update, winner first).
/// Only the `ladder` block's rating/placement/protection/peak/streak/record change; penalties, `recent`, the account's
/// all-games wins/losses and title unlocks are on the account (shared by both ladders).
pub fn apply_ranked_result(win: &mut Value, lose: &mut Value, ladder: &str, forfeit: bool, now: f64, top10: &dyn Fn(&str, &Value, &Value) -> bool) -> RankedResult {
    with_ranked_defaults(win);
    with_ranked_defaults(lose);
    let (wl, ll) = (crate::ladders::ladder(win, ladder), crate::ladders::ladder(lose, ladder));
    let (wr, lr) = (f(wl, "rating", f64::NAN), f(ll, "rating", f64::NAN));
    let from_w = rank_for(wr).clone();
    let from_l = rank_for(lr).clone();
    let r = rate_match(wr, lr, true, f(wl, "rankedGames", f64::NAN), f(ll, "rankedGames", f64::NAN));
    let mut changes = Map::new();
    let (delta_win, mut ch) = step(win, ladder, r.delta_a, true, false, &from_w, now);
    finish_step(win, lose, true, &mut ch, top10, &mut changes);
    let (delta_lose, mut ch) = step(lose, ladder, r.delta_b, false, forfeit, &from_l, now);
    finish_step(win, lose, false, &mut ch, top10, &mut changes);
    RankedResult { delta_win, delta_lose, changes }
}

fn finish_step(win: &mut Value, lose: &mut Value, is_win: bool, ch: &mut Map<String, Value>,
               top10: &dyn Fn(&str, &Value, &Value) -> bool, changes: &mut Map<String, Value>) {
    let id = (if is_win { &*win } else { &*lose }).get("id").and_then(Value::as_str).unwrap_or("").to_string();
    let hit = top10(&id, win, lose);
    let rec = if is_win { win } else { lose }.as_object_mut().unwrap();
    let mut unlocked = std::mem::take(ch.get_mut("unlocked").unwrap().as_array_mut().unwrap());
    if hit { unlock(rec, "top10", &mut unlocked); }
    ch.insert("unlocked".into(), Value::Array(unlocked));
    changes.insert(id, Value::Object(std::mem::take(ch)));
}

fn step(recv: &mut Value, ladder: &str, delta: f64, won: bool, dc: bool, before: &Rank, now: f64) -> (f64, Map<String, Value>) {
    let mut lad = std::mem::take(crate::ladders::ladder_mut(recv, ladder));
    let rec = recv.as_object_mut().unwrap();
    let mut ch = Map::new();
    ch.insert("from".into(), before.to_json());
    ch.insert("unlocked".into(), json!([]));
    let mut unlocked: Vec<Value> = Vec::new();
    let mut rating = g(&lad, "rating") + delta;
    {
        let recent = arr(rec, "recent");
        recent.push(json!(if dc { "dc" } else { "clean" }));
        if recent.len() > RECENT_WINDOW { let n = recent.len() - RECENT_WINDOW; recent.drain(0..n); }
    }
    if dc {
        set(rec, "cleanStreak", 0.0);
        if arr(rec, "recent").iter().filter(|x| *x == "dc").count() >= 2 {
            rating -= DC_EXTRA;
            let step_i = g(rec, "cooldownStep");
            let idx = (step_i.min((COOLDOWN_MIN.len() - 1) as f64)) as usize;
            let until = now + COOLDOWN_MIN[idx] * 60_000.0;
            set(rec, "cooldownUntil", until);
            set(rec, "cooldownStep", step_i + 1.0);
            set(rec, "cleanSinceCooldown", 0.0);
            ch.insert("cooldownUntil".into(), num(until));
        }
    } else {
        set(rec, "cleanStreak", g(rec, "cleanStreak") + 1.0);
        let c = g(rec, "cleanSinceCooldown") + 1.0;
        set(rec, "cleanSinceCooldown", c);
        if c >= COOLDOWN_RESET_CLEAN { set(rec, "cooldownStep", 0.0); }
    }
    if g(&lad, "protectLeft") > 0.0 {
        rating = rating.max(g(&lad, "protectFloor"));
        { let v = g(&lad, "protectLeft") - 1.0; set(&mut lad, "protectLeft", v); }
    }
    let d = rating - g(&lad, "rating");
    ch.insert("delta".into(), num(d));
    set(&mut lad, "rating", rating);
    { let v = g(&lad, "rankedGames") + 1.0; set(&mut lad, "rankedGames", v); }
    { let v = (g(&lad, "placementLeft") - 1.0).max(0.0); set(&mut lad, "placementLeft", v); }
    let wl = if won { "wins" } else { "losses" };
    { let v = g(&lad, wl) + 1.0; set(&mut lad, wl, v); }
    let all = rec.get(wl).and_then(Value::as_f64).unwrap_or(0.0) + 1.0;   // the account's all-games total
    set(rec, wl, all);
    { let v = if won { g(&lad, "winStreak") + 1.0 } else { 0.0 }; set(&mut lad, "winStreak", v); }
    let to = rank_for(g(&lad, "rating"));
    ch.insert("to".into(), to.to_json());
    let promoted = to.index > before.index;
    ch.insert("promoted".into(), json!(promoted));
    ch.insert("demoted".into(), json!(to.index < before.index));
    if promoted { set(&mut lad, "protectLeft", PROTECT_GAMES); set(&mut lad, "protectFloor", to.min); }
    let peak = g(&lad, "peakRank").max(to.index as f64);
    set(&mut lad, "peakRank", peak);
    if g(&lad, "placementLeft") == 0.0 { unlock(rec, &format!("tier:{}", to.tier), &mut unlocked); }
    let wins = g(rec, "wins");
    let streak = g(&lad, "winStreak");
    let clean = g(rec, "cleanStreak");
    for (id, ok) in [("wins100", wins >= 100.0), ("streak10", streak >= 10.0), ("clean50", clean >= 50.0)] {
        if ok { unlock(rec, id, &mut unlocked); }
    }
    ch.insert("unlocked".into(), Value::Array(unlocked));
    *crate::ladders::ladder_mut(recv, ladder) = lad;
    (d, ch)
}
