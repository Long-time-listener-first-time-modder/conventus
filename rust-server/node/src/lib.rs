// SPDX-License-Identifier: MIT
//! Test-only Node add-on: exposes sc6-core to the JS test suite (server/test) through server/native/*.js facades.
use napi_derive::napi;
use sc6_core::{filters, ranked, rating, roster, js::num};
use serde_json::{json, Value};

#[napi] pub fn roster() -> Value { roster::roster_json() }
#[napi] pub fn stages() -> Value { roster::stages_json() }
#[napi] pub fn tiers() -> Value { rating::tiers_json() }
#[napi] pub fn ranks() -> Value { rating::ranks_json() }
#[napi] pub fn tier_for(r: f64) -> Value { rating::tier_json(rating::tier_for(r)) }
#[napi] pub fn rank_for(r: f64) -> Value { rating::rank_for(r).to_json() }
#[napi] pub fn expected_score(a: f64, b: f64) -> f64 { rating::expected_score(a, b) }
#[napi] pub fn k_factor(g: f64) -> f64 { rating::k_factor(g) }
#[napi] pub fn rate_match(a: f64, b: f64, a_won: bool, ga: f64, gb: f64) -> Value { rating::rate_match(a, b, a_won, ga, gb).to_json() }

#[napi] pub fn default_filters() -> Value { filters::default_filters() }
#[napi] pub fn normalize_filters(raw: Option<Value>) -> Value { filters::normalize_filters(raw.as_ref()) }
#[napi] pub fn bars_for(ping: f64, stalls: bool) -> f64 { filters::bars_for(ping, stalls) }
#[napi] pub fn static_pass(a: Value, b: Value) -> bool { filters::static_pass(&a, &b) }
#[napi] pub fn link_pass(a: Value, b: Value, link: Value) -> bool { filters::link_pass(&a, &b, &link) }
#[napi] pub fn ping_lower_bound(a: Value, b: Value) -> f64 { filters::ping_lower_bound(&a, &b) }

#[napi] pub fn ranked_consts() -> Value {
    json!({ "PLACEMENT_GAMES": num(ranked::PLACEMENT_GAMES), "RECENT_WINDOW": ranked::RECENT_WINDOW, "DC_EXTRA": num(ranked::DC_EXTRA),
            "COOLDOWN_MIN": ranked::COOLDOWN_MIN.iter().map(|x| num(*x)).collect::<Vec<_>>(),
            "COOLDOWN_RESET_CLEAN": num(ranked::COOLDOWN_RESET_CLEAN), "PROTECT_GAMES": num(ranked::PROTECT_GAMES) })
}
#[napi] pub fn with_ranked_defaults(rec: Value) -> Value { let mut r = rec; ranked::with_ranked_defaults(&mut r); r }
#[napi] pub fn reliability(rec: Value) -> Option<f64> { ranked::reliability(&rec) }
/// Returns { result, win, lose } so the facade can copy the mutated records back.
#[napi] pub fn apply_ranked_result(win: Value, lose: Value, ladder: String, forfeit: bool, now: f64, top10_ids: Vec<String>) -> Value {
    let (mut w, mut l) = (win, lose);
    let r = ranked::apply_ranked_result(&mut w, &mut l, &ladder, forfeit, now, &|id, _, _| top10_ids.iter().any(|x| x == id));
    json!({ "result": r.to_json(), "win": w, "lose": l })
}

// ---- tournament.js: each call takes the tournament object and returns { T, ready?, value?, error? } ----
use sc6_core::tournament::{self as tn, Tournament};
fn tn_call(t: Value, f: impl FnOnce(&mut Tournament) -> Result<Value, tn::TournamentError>) -> Value {
    let mut tt = match Tournament::from_json(t) { Ok(x) => x, Err(e) => return json!({ "error": { "code": "bad_json", "message": e } }) };
    match f(&mut tt) {
        Ok(v) => json!({ "T": tt.to_json(), "value": v }),
        Err(e) => json!({ "T": tt.to_json(), "error": { "code": e.code, "message": e.message } }),
    }
}
#[napi] pub fn tn_create(id: Value, name: Value, host_id: Value, size: Option<Value>) -> Value {
    tn::create_tournament(id, name, host_id, size.as_ref()).to_json()
}
#[napi] pub fn tn_join(t: Value, id: String, rating: Option<f64>) -> Value { tn_call(t, |t| t.join(&id, rating.unwrap_or(0.0)).map(|_| Value::Null)) }
#[napi] pub fn tn_leave(t: Value, id: String) -> Value { tn_call(t, |t| t.leave(&id).map(|_| Value::Null)) }
#[napi] pub fn tn_check_in(t: Value, id: String) -> Value { tn_call(t, |t| t.check_in(&id).map(|_| Value::Null)) }
#[napi] pub fn tn_start(t: Value) -> Value { tn_call(t, |t| t.start().map(|r| json!(r))) }
#[napi] pub fn tn_record_game(t: Value, set_id: String, winner: String) -> Value { tn_call(t, |t| t.record_game(&set_id, &winner).map(|r| json!(r))) }
#[napi] pub fn tn_void_game(t: Value, set_id: String) -> Value { tn_call(t, |t| t.void_game(&set_id).map(|r| json!(r))) }
#[napi] pub fn tn_forfeit_set(t: Value, set_id: String, loser: String) -> Value { tn_call(t, |t| t.forfeit_set(&set_id, &loser).map(|r| json!(r))) }
#[napi] pub fn tn_higher_seed(t: Value, a: Option<String>, b: Option<String>) -> Value {
    tn_call(t, |t| Ok(json!(t.higher_seed(a.as_deref(), b.as_deref()))))
}
#[napi] pub fn tn_player_busy(t: Value, pid: String) -> Value { tn_call(t, |t| Ok(json!(t.player_busy(&pid)))) }
#[napi] pub fn tn_set_of(t: Value, pid: String) -> Value { tn_call(t, |t| Ok(json!(t.set_of(&pid).map(|s| s.id.clone())))) }
mod hub_bind;

#[napi] pub fn store_report(body: napi::bindgen_prelude::Buffer, player_id: String, dir: String, now: f64, max_day_bytes: f64) -> Value {
    let (status, reply, log) = sc6_core::reports::store_report(&body, &player_id, std::path::Path::new(&dir), now, max_day_bytes as u64);
    json!({ "status": status, "body": reply, "log": log })
}
#[napi] pub fn random_pool(mode: String, ladder: String, owned: Option<Vec<String>>) -> Vec<String> {
    roster::random_pool(&mode, &ladder, owned.as_deref()).into_iter().map(String::from).collect()
}
