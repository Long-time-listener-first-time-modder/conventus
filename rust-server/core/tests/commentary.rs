// SPDX-License-Identifier: MIT
//! Commentary in viewers' games (sp.au, rust-server/core/src/hub/tn_voice.rs): the server passes the mix on only to
//! listening watchers, never to a player of the game, and drops junk without panicking.
use sc6_core::accounts::AccountStore;
use sc6_core::hub::{Hub, HubOpts, Out};
use serde_json::{json, Value};

fn hub() -> Hub { Hub::new(AccountStore::new(None).unwrap(), HubOpts::default()) }

fn udp_to(outs: &[Out], port: u64) -> Vec<Value> {
    outs.iter().filter_map(|o| match o { Out::Udp(ep, m) if ep["port"] == port => Some(m.clone()), _ => None }).collect()
}

/// A game of set S1 of tournament T1 (on stream, receiving Stream Tech TECH with key "vk"), players A and B, both
/// subscribed as watchers too (as a forged state could have it), and a listening watcher W.
fn rig() -> (Hub, String) {
    let mut h = hub();
    let m = h.start_match(vec!["A".into(), "B".into()], "casual", None, Some(json!({ "tournamentId": "T1", "setId": "S1" })));
    let mid = m["id"].as_str().unwrap().to_string();
    h.tournaments.insert("T1".into(), json!({ "id": "T1", "streamSet": "S1", "voiceHost": "TECH",
        "roles": { "streamTechs": ["TECH"], "commentators": [], "mods": [], "streams": [] }, "hub": { "voiceKey": "vk" } }));
    let mm = h.matches.get_mut(&mid).unwrap();
    mm["phase"] = json!("playing");
    mm["specKeys"] = json!({ "A": "ka", "W": "kw" });
    h.drain();
    for (p, k, port) in [("A", "ka", 1), ("W", "kw", 2)] {
        h.on_udp(&json!({ "t": "sp.sub", "matchId": mid, "playerId": p, "key": k, "have": 0, "au": true }), &json!({ "address": "10.0.0.1", "port": port }), 0.0);
    }
    h.drain();
    (h, mid)
}

#[test]
fn players_never_get_the_mix_even_when_subscribed() {
    let (mut h, mid) = rig();
    h.on_udp(&json!({ "t": "sp.au", "matchId": mid, "playerId": "TECH", "key": "vk", "f": 10, "a": ["QUJD"] }), &json!({ "address": "10.0.0.9", "port": 9 }), 0.0);
    let outs = h.drain();
    assert_eq!(udp_to(&outs, 2).len(), 1, "the listening watcher");
    assert_eq!(udp_to(&outs, 1).len(), 0, "player A, though subscribed with au:true");
}

#[test]
fn junk_sp_au_is_dropped_without_panic() {
    let (mut h, mid) = rig();
    let junk = [json!(null), json!(1), json!("x"), json!([]), json!({}), json!(-5), json!(1e300), json!([["a"]]), json!({ "a": 1 })];
    for j in &junk {
        for field in ["matchId", "playerId", "key", "f", "a"] {
            let mut p = json!({ "t": "sp.au", "matchId": mid, "playerId": "TECH", "key": "vk", "f": 10, "a": ["QUJD"] });
            p[field] = j.clone();
            h.on_udp(&p, &json!({ "address": "10.0.0.9", "port": 9 }), 0.0);
        }
    }
    let outs = h.drain();
    assert!(udp_to(&outs, 2).iter().all(|m| m["a"] == json!(["QUJD"]) && (m["f"] == json!(10) || m["f"] == json!(1))), "only well-formed packets pass (f: 1 is a real frame)");
}
