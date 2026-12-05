//! Plugin audit pass (docs/review/2026-12-prealpha-findings.md, "Plugin audit pass"): the public lobby server's
//! unauthenticated UDP side and its per-player limits.
use sc6_core::accounts::AccountStore;
use sc6_core::hub::{Hub, HubOpts, Out};
use serde_json::{json, Value};

fn hub() -> Hub { Hub::new(AccountStore::new(None).unwrap(), HubOpts::default()) }

fn udp_out(outs: &[Out]) -> Vec<(Value, Value)> {
    outs.iter().filter_map(|o| match o { Out::Udp(ep, m) => Some((ep.clone(), m.clone())), _ => None }).collect()
}
fn ws(outs: &[Out], cid: u64, t: &str) -> Vec<Value> {
    outs.iter().filter_map(|o| match o { Out::Ws(c, m) if *c == cid && m["t"] == t => Some(m.clone()), _ => None }).collect()
}

/// A logged-in player on connection `cid` (register, no deferred hashing).
fn player(h: &mut Hub, cid: u64, name: &str, remote: Value, now: f64) -> String {
    h.connect(cid, remote, now);
    h.handle(cid, &json!({ "t": "register", "username": name, "password": "hunter22" }), now);
    let outs = h.drain();
    ws(&outs, cid, "welcome").first().map(|w| w["player"]["id"].as_str().unwrap().to_string()).unwrap_or_default()
}

/// A tournament game in play between two players, with one spectator key; returns (match id, players, spectator key).
fn tournament_game(h: &mut Hub, now: f64) -> (String, Vec<String>, String) {
    let a = player(h, 1, "Alpha", json!({}), now);
    let b = player(h, 2, "Bravo", json!({}), now);
    let m = h.start_match(vec![a.clone(), b.clone()], "casual", None, Some(json!({ "tournamentId": "T1", "setId": "S1" })));
    let mid = m["id"].as_str().unwrap().to_string();
    let mm = h.matches.get_mut(&mid).unwrap();
    mm["phase"] = json!("playing");
    mm["specKeys"] = json!({ "WATCHER": "speckey" });
    h.drain();
    let players = vec![a, b];
    (mid, players, "speckey".into())
}

fn feed(h: &mut Hub, mid: &str, pid: &str, key: &Value, from: usize, n: usize, now: f64) {
    let inputs: Vec<Value> = (0..n).map(|i| json!([i as i64 & 0xff, 0])).collect();
    h.on_udp(&json!({ "t": "sp.in", "matchId": mid, "playerId": pid, "key": key, "from": from, "inputs": inputs }), &json!({ "address": "198.51.100.1", "port": 4000 }), now);
}

/// PA-1: an `sp.sub` is a small, unauthenticated-source UDP packet (the source address can be forged). It must not make
/// the server send a whole game's input log to that address: each subscription gets a bounded send budget.
#[test]
fn a_spectator_subscription_is_not_a_traffic_amplifier() {
    let mut h = hub();
    let now = 10_000_000.0;
    let (mid, ps, sk) = tournament_game(&mut h, now);
    let key = h.matches[&mid]["keys"][ps[0].as_str()].clone();
    for k in 0..300 { feed(&mut h, &mid, &ps[0], &key, k * 100, 100, now); }    // a 30,000-frame log (over 8 minutes)
    h.drain();
    let victim = json!({ "address": "203.0.113.77", "port": 9999 });
    let sub = json!({ "t": "sp.sub", "matchId": mid, "playerId": "WATCHER", "key": sk, "have": 0 });
    let req = sub.to_string().len();
    h.on_udp(&sub, &victim, now + 1.0);
    let sent: usize = udp_out(&h.drain()).iter().map(|(_, m)| m.to_string().len()).sum();
    assert!(sent > 0, "the spectator still gets frames");
    assert!(sent <= req * 80, "one {req}-byte sp.sub made the server send {sent} bytes");
    // the same packet again within the second sends nothing more
    h.on_udp(&sub, &victim, now + 2.0);
    assert!(udp_out(&h.drain()).is_empty(), "a repeated rewind within the budget window sends nothing");
}

/// PA-1 (no regression): a real spectator, one sp.sub a second, still catches up and then follows live play.
#[test]
fn a_real_spectator_still_catches_up_and_follows() {
    let mut h = hub();
    let mut now = 10_000_000.0;
    let (mid, ps, sk) = tournament_game(&mut h, now);
    let key = h.matches[&mid]["keys"][ps[0].as_str()].clone();
    feed(&mut h, &mid, &ps[0], &key, 0, 600, now);                         // the most a late spectator is sent (SP_LATE_FRAMES)
    h.drain();
    let ep = json!({ "address": "203.0.113.5", "port": 5000 });
    let mut have = 0usize;
    let mut log_len = 600usize;
    for _ in 0..20 {
        h.on_udp(&json!({ "t": "sp.sub", "matchId": mid, "playerId": "WATCHER", "key": sk, "have": have }), &ep, now);
        for s in 0..6 {                                                      // 60 frames a second arrive in batches
            feed(&mut h, &mid, &ps[0], &key, log_len, 10, now + s as f64 * 160.0);
            log_len += 10;
        }
        for (_, m) in udp_out(&h.drain()) {
            let from = m["from"].as_u64().unwrap() as usize;
            let n = m["inputs"].as_array().unwrap().len();
            if from <= have { have = have.max(from + n); }
        }
        now += 1000.0;
    }
    assert!(log_len - have <= 60, "the spectator is at most a second behind: has {have} of {log_len}");
}

/// PA-2: a match player can append to the spectator input log with any `from`; the log and the checksum map must
/// stay bounded (a 30-minute game is about 108,000 frames).
#[test]
fn the_spectator_input_log_is_bounded() {
    let mut h = hub();
    let now = 10_000_000.0;
    let (mid, ps, _) = tournament_game(&mut h, now);
    let key = h.matches[&mid]["keys"][ps[0].as_str()].clone();
    for k in 0..1500 { feed(&mut h, &mid, &ps[0], &key, k * 100, 100, now); }   // 150,000 frames
    for k in 0..5000u64 {
        h.on_udp(&json!({ "t": "sp.in", "matchId": mid, "playerId": ps[0], "key": key, "from": 1_000_000_000u64 + k * 7, "inputs": [[1, 2]], "sum": "00ff" }),
            &json!({ "address": "198.51.100.1", "port": 4000 }), now);
    }
    h.drain();
    let m = &h.matches[&mid];
    assert!(m["inputLog"].as_array().unwrap().len() <= 120_000, "log length {}", m["inputLog"].as_array().unwrap().len());
    assert!(m["inputSums"].as_object().map(|o| o.len()).unwrap_or(0) <= 120_000 / 2, "checksums for far-away frames are not kept");
}

/// PA-2: a match that is not a tournament game has no spectators: its players' sp.in packets are not stored.
#[test]
fn spectator_inputs_are_kept_only_for_tournament_games() {
    let mut h = hub();
    let now = 10_000_000.0;
    let a = player(&mut h, 1, "Alpha", json!({}), now);
    let b = player(&mut h, 2, "Bravo", json!({}), now);
    let m = h.start_match(vec![a.clone(), b], "casual", None, None);
    let mid = m["id"].as_str().unwrap().to_string();
    let key = m["keys"][a.as_str()].clone();
    feed(&mut h, &mid, &a, &key, 0, 100, now);
    assert!(h.matches[&mid].get("inputLog").map(|l| l.as_array().map(|a| a.is_empty()).unwrap_or(true)).unwrap_or(true));
}

/// PA-4: accounts are free, but each one is a full rewrite of the accounts file under the hub lock: one address may
/// register only a few accounts an hour (a fresh connection does not reset it).
#[test]
fn one_address_registers_only_a_few_accounts_an_hour() {
    let mut h = hub();
    let now = 10_000_000.0;
    let mut made = 0;
    for i in 0..12u64 {
        let id = player(&mut h, 100 + i, &format!("Bulk{i}"), json!({ "address": "203.0.113.9" }), now + i as f64);
        if !id.is_empty() { made += 1; }
    }
    assert!(made <= 5, "{made} accounts from one address");
    assert!(made >= 3, "a few accounts per address still work (a household, a LAN)");
    let other = player(&mut h, 500, "Elsewhere", json!({ "address": "198.51.100.20" }), now + 20.0);
    assert!(!other.is_empty(), "another address is not affected");
    let later = player(&mut h, 501, "Later1", json!({ "address": "203.0.113.9" }), now + 61.0 * 60_000.0);
    assert!(!later.is_empty(), "the limit passes after an hour");
}

/// PA-5: the lobby chat flood limit belongs to the player: reconnecting (resume) does not reset it.
#[test]
fn reconnecting_does_not_reset_the_chat_limit() {
    let mut h = hub();
    let now = 10_000_000.0;
    let _ = player(&mut h, 1, "Hosta", json!({}), now);
    h.handle(1, &json!({ "t": "lobby.create", "name": "x" }), now);
    let lid = ws(&h.drain(), 1, "lobby.state")[0]["lobby"]["id"].as_str().unwrap().to_string();
    let _ = player(&mut h, 2, "Spammer", json!({}), now);
    h.handle(2, &json!({ "t": "lobby.join", "lobbyId": lid }), now);
    h.drain();
    let token = h.accounts.sessions.keys().last().unwrap().clone();
    let mut delivered = 0;
    for round in 0..5u64 {
        let cid = 10 + round;
        if round > 0 {
            h.connect(cid, json!({}), now + round as f64);
            h.handle(cid, &json!({ "t": "resume", "token": token }), now + round as f64);
            h.handle(cid, &json!({ "t": "lobby.join", "lobbyId": lid }), now + round as f64);
        }
        let c = if round == 0 { 2 } else { cid };
        for i in 0..8 { h.handle(c, &json!({ "t": "lobby.chat", "text": format!("spam {round} {i}") }), now + round as f64); }
        delivered += ws(&h.drain(), 1, "lobby.chat").iter().filter(|m| m["text"].as_str().unwrap_or("").starts_with("spam")).count();
    }
    assert!(delivered <= 8, "{delivered} chat lines in one 10 s window across reconnects");
}
