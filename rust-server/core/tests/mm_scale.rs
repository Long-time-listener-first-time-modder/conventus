// SPDX-License-Identifier: MIT
//! L6: a matchmaking tick with hundreds of ranked searchers stays fast (it runs every second under the hub lock).
use sc6_core::accounts::AccountStore;
use sc6_core::hub::{Hub, HubOpts};
use serde_json::json;

#[test]
fn a_ranked_tick_with_many_searchers_is_quick() {
    let mut h = Hub::new(AccountStore::new(None).unwrap(), HubOpts::default());
    let now = 1.0e12;
    let n = 800;
    // everyone wants a ping no link can give: no pairs form, so every tick compares every pair again
    for i in 0..n {
        h.queues.ranked.push(json!({ "playerId": format!("SC6-P{i:04}"), "since": now - i as f64, "ladder": "purist",
            "filters": { "maxPing": 1 }, "region": if i % 2 == 0 { "EU" } else { "NA" }, "busy": null }));
    }
    let t = std::time::Instant::now();
    h.tick_matchmaking(now);
    let ms = t.elapsed().as_millis();
    assert!(ms < 1500, "one tick took {ms} ms");
}

/// L7: relaying a long tournament game to a spectator costs the same per packet at frame 20,000 as at frame 1
/// (each packet used to copy the game's whole input log).
#[test]
fn spectator_relay_cost_does_not_grow_with_the_game() {
    let mut h = Hub::new(AccountStore::new(None).unwrap(), HubOpts::default());
    h.matches.insert("M1".into(), json!({ "id": "M1", "players": ["A", "B"], "keys": { "A": "ka", "B": "kb" }, "phase": "playing",
        "tournamentId": "T1", "specKeys": { "W": "kw" } }));
    let ep = json!({ "address": "127.0.0.1", "port": 9 });
    h.on_udp(&json!({ "t": "sp.sub", "matchId": "M1", "playerId": "W", "key": "kw", "have": 0 }), &ep, 0.0);
    let frames = 20_000;
    let t = std::time::Instant::now();
    for f in 0..frames {
        h.on_udp(&json!({ "t": "sp.in", "matchId": "M1", "playerId": "A", "key": "ka", "from": f, "inputs": [[1, 2]] }), &ep, 0.0);
        if f % 1000 == 0 { h.drain(); }
    }
    let ms = t.elapsed().as_millis();
    assert_eq!(h.matches["M1"]["inputLog"].as_array().unwrap().len(), frames as usize);
    assert!(ms < 3000, "{frames} packets took {ms} ms");
}

/// L8: the online / lobby / queue counts go out at most once per tick, not to everyone on every change
/// (n players each doing something sent n^2 messages).
#[test]
fn stats_are_sent_once_per_tick_not_per_change() {
    use sc6_core::hub::{Conn, Out};
    let mut h = Hub::new(AccountStore::new(None).unwrap(), HubOpts::default());
    let n = 200u64;
    for cid in 1..=n {
        let pid = format!("SC6-P{cid:04}");
        h.conns.insert(cid, Conn { netcode: 0, nonce: String::new(), proven: true, id: cid, player_id: Some(pid.clone()), lobby_id: None, chat_times: vec![], remote: json!({}),
            auth_times: vec![], token: None, challenge_times: vec![], fanout_times: vec![], pw_guess: f64::NEG_INFINITY, tn_delta: false });
        h.online.insert(pid, cid);
    }
    for cid in 1..=n { h.handle(cid, &json!({ "t": "lobby.create", "name": "x" }), 1000.0); }
    h.tick_matchmaking(2000.0);
    let stats: Vec<_> = h.drain().into_iter().filter(|o| matches!(o, Out::Ws(_, m) if m["t"] == "stats")).collect();
    assert_eq!(stats.len() as u64, n, "one stats message per player");
    let last = stats.iter().find_map(|o| match o { Out::Ws(1, m) => Some(m.clone()), _ => None }).unwrap();
    assert_eq!(last["lobbies"], n, "with the counts as of the tick");
}
