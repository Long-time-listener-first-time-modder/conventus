// SPDX-License-Identifier: MIT
use sc6_core::accounts::AccountStore;
use sc6_core::hub::{Hub, HubOpts, Out};
use serde_json::{json, Value};

const TYPES: [&str; 41] = ["ping", "register", "login", "resume", "logout", "profile", "profile.set", "leaderboard", "lobby.list",
    "lobby.create", "lobby.join", "lobby.leave", "lobby.kick", "lobby.chat", "lobby.queue", "lobby.challenge", "lobby.answer",
    "mm.queue", "mm.cancel", "mm.probe_result", "mm.answer", "cs.hover", "cs.lock", "cs.unlock", "match.ready", "match.report",
    "match.disconnect", "match.creations", "match.rematch", "match.rematch_cancel", "tn.list", "tn.create", "tn.join", "tn.leave", "tn.checkin",
    "tn.start", "tn.ready", "tn.chat", "tn.watch", "tn.unwatch", "no.such"];

fn junk() -> Vec<Value> {
    vec![json!(null), json!(5), json!(-1.5), json!("x"), json!(""), json!([]), json!([1, "a"]), json!({}), json!({ "a": 1 }), json!(true), json!(1e300)]
}

#[test]
fn malformed_messages_never_panic() {
    let mut h = Hub::new(AccountStore::new(None).unwrap(), HubOpts::default());
    let mut now = 1_000_000.0;
    h.connect(1, json!({}), now);
    h.connect(2, json!({}), now);
    h.handle(1, &json!({ "t": "register", "username": "Fuzz1", "password": "hunter22" }), now);
    h.handle(2, &json!({ "t": "register", "username": "Fuzz2", "password": "hunter22" }), now);
    h.handle(1, &json!({ "t": "mm.queue", "mode": "casual" }), now);
    h.handle(2, &json!({ "t": "mm.queue", "mode": "casual" }), now);
    h.drain();
    let fields = ["matchId", "lobbyId", "playerId", "charId", "winner", "who", "kind", "setup", "id", "setId", "name", "text",
        "mode", "filters", "ctype", "hubRtt", "offerId", "probeId", "ping", "accept", "join", "shownTitle", "shownBadges",
        "maxPlayers", "password", "region", "size", "username", "token", "ts", "version"];
    for t in TYPES {
        for cid in [1u64, 2] {
            h.handle(cid, &json!({ "t": t }), now);
            for j in junk() {
                let mut m = json!({ "t": t });
                for f in fields { m[f] = j.clone(); }
                h.handle(cid, &m, now);
            }
        }
        for j in junk() { h.on_udp(&json!({ "t": "sp.in", "matchId": j, "playerId": j, "inputs": j, "from": j }), &json!({ "address": "1.2.3.4", "port": 5 }), now); }
        now += 1500.0;
        h.tick_matchmaking(now);
    }
    let server_errors: Vec<Value> = h.drain().into_iter().filter_map(|o| match o { Out::Ws(_, m) if m["code"] == "server" => Some(m), _ => None }).collect();
    assert!(server_errors.is_empty(), "handler panicked: {:?}", server_errors.first());
}
