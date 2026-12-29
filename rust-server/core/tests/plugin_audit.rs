// SPDX-License-Identifier: MIT
//! Plugin audit pass (docs/history/2026-12-prealpha-findings.md, "Plugin audit pass"): the public lobby server's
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
    // the hourly limit passes, but 5 accounts from one address is the cap (owner, 2026-12-21): deleting one frees a place
    assert_eq!(made == 5, later.is_empty(), "after an hour: refused only when the address already has 5 accounts");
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

/// PA-12: a queue request runs the pairing only. The online counts go out with the once-a-second tick, not once per
/// request: before, each mm.queue sent a `stats` message to every online player.
#[test]
fn queueing_does_not_send_stats_to_everyone() {
    let mut h = hub();
    let now = 10_000_000.0;
    for (cid, n) in [(1u64, "Alpha"), (2, "Bravo")] { player(&mut h, cid, n, json!({}), now); }
    h.tick_matchmaking(now);
    h.drain();
    for i in 0..50 { h.handle(1, &json!({ "t": "mm.queue", "mode": "casual" }), now + 10.0 + i as f64); }
    let outs = h.drain();
    assert!(ws(&outs, 2, "stats").is_empty(), "{} stats messages to a bystander", ws(&outs, 2, "stats").len());
    h.tick_matchmaking(now + 1000.0);
    assert_eq!(ws(&h.drain(), 2, "stats").len(), 1, "the tick still sends the counts");
}

/// PA-12: two casual searchers are still paired at once (the pairing did not move to the tick).
#[test]
fn queueing_still_pairs_at_once() {
    let mut h = hub();
    let now = 10_000_000.0;
    for (cid, n) in [(1u64, "Alpha"), (2, "Bravo")] { player(&mut h, cid, n, json!({}), now); }
    h.drain();
    h.handle(1, &json!({ "t": "mm.queue", "mode": "casual" }), now);
    h.handle(2, &json!({ "t": "mm.queue", "mode": "casual" }), now);
    assert_eq!(ws(&h.drain(), 2, "mm.found").len(), 1);
}

/// PA-12: repeating tn.join / tn.checkin changes nothing, so it must not resend the tournament to everyone.
#[test]
fn repeated_tournament_requests_do_not_fan_out() {
    let mut h = hub();
    let now = 10_000_000.0;
    for (cid, n) in [(1u64, "Hosta"), (2, "Watcher"), (3, "Entrant")] { player(&mut h, cid, n, json!({}), now); }
    h.handle(1, &json!({ "t": "tn.create", "name": "x", "size": 8 }), now);
    let tid = h.tournaments.keys().next().unwrap().clone();
    h.handle(2, &json!({ "t": "tn.watch", "id": tid }), now);
    h.handle(3, &json!({ "t": "tn.join", "id": tid }), now);
    h.handle(3, &json!({ "t": "tn.checkin", "id": tid }), now);
    h.drain();
    for i in 0..40 {
        let t = now + 5000.0 + i as f64 * 100.0;
        h.handle(3, &json!({ "t": "tn.checkin", "id": tid }), t);
        h.handle(3, &json!({ "t": "tn.join", "id": tid }), t);
    }
    let outs = h.drain();
    assert!(ws(&outs, 2, "tn.state").is_empty(), "{} tn.state messages to a watcher", ws(&outs, 2, "tn.state").len());
    assert!(!ws(&outs, 3, "tn.state").is_empty(), "the sender still gets the state");
}

/// PA-12: requests that broadcast to others (lobby queue toggles, tournament join/leave, hovers) share a per-player
/// limit, which a reconnect does not reset.
#[test]
fn broadcasting_requests_are_rate_limited() {
    let mut h = hub();
    let now = 10_000_000.0;
    let _ = player(&mut h, 1, "Hosta", json!({}), now);
    h.handle(1, &json!({ "t": "lobby.create", "name": "x" }), now);
    let lid = ws(&h.drain(), 1, "lobby.state")[0]["lobby"]["id"].as_str().unwrap().to_string();
    let _ = player(&mut h, 2, "Toggler", json!({}), now);
    h.handle(2, &json!({ "t": "lobby.join", "lobbyId": lid }), now);
    h.drain();
    let token = h.accounts.sessions.keys().last().unwrap().clone();
    let mut pushed = 0;
    for round in 0..4u64 {
        let cid = if round == 0 { 2 } else { 10 + round };
        let t = now + 1.0 + round as f64 * 10.0;
        if round > 0 {
            h.connect(cid, json!({}), t);
            h.handle(cid, &json!({ "t": "resume", "token": token }), t);
            h.handle(cid, &json!({ "t": "lobby.join", "lobbyId": lid }), t);
            h.drain();
        }
        for i in 0..50 { h.handle(cid, &json!({ "t": "lobby.queue", "join": i % 2 == 0 }), t); }
        pushed += ws(&h.drain(), 1, "lobby.state").len();
    }
    assert!(pushed <= 12, "{pushed} lobby updates to the host within one second");
}

/// PA-12: a hover over the limit is still kept (it is the pick if the timer runs out); only its broadcast is skipped,
/// and the next tick shows it.
#[test]
fn a_hover_over_the_limit_is_kept() {
    let mut h = hub();
    let now = 10_000_000.0;
    let a = player(&mut h, 1, "Alpha", json!({}), now);
    let b = player(&mut h, 2, "Bravo", json!({}), now);
    let m = h.start_match(vec![a.clone(), b], "casual", None, None);
    let mid = m["id"].as_str().unwrap().to_string();
    h.drain();
    let ok: Vec<&str> = sc6_core::roster::ROSTER.iter().filter(|c| !c.dlc && c.id != "inferno").map(|c| c.id).collect();
    assert!(ok.len() >= 12, "roster ids for the test");
    for c in &ok { h.handle(1, &json!({ "t": "cs.hover", "matchId": mid, "charId": c }), now + 1.0); }
    let sent = ws(&h.drain(), 2, "cs.state").len();
    assert!(sent <= 10, "{sent} select updates within one second");
    assert_eq!(h.matches[&mid]["hover"][a.as_str()], json!(ok.last().unwrap()), "the last hover is kept");
}

fn errs(outs: &[Out], cid: u64) -> Vec<String> {
    ws(outs, cid, "error").iter().map(|e| e["code"].as_str().unwrap_or("").to_string()).collect()
}

/// PA-7: a lobby password takes one guess per connection per second (CWE-307).
#[test]
fn lobby_password_guesses_are_rate_limited() {
    let mut h = hub();
    let now = 10_000_000.0;
    player(&mut h, 1, "Alpha", json!({}), now);
    player(&mut h, 2, "Bravo", json!({}), now);
    h.handle(1, &json!({ "t": "lobby_create", "name": "Room", "maxPlayers": 4, "password": "pw" }), now);
    let lid = h.lobbies.keys().next().unwrap().clone();
    h.drain();
    let guess = |h: &mut Hub, pw: &str, at: f64| { h.handle(2, &json!({ "t": "lobby_join", "lobbyId": lid, "password": pw }), at); errs(&h.drain(), 2) };
    assert_eq!(guess(&mut h, "a", now), ["bad_password"]);
    assert_eq!(guess(&mut h, "b", now + 500.0), ["slow_down"], "a second guess within the second");
    assert_eq!(guess(&mut h, "pw", now + 600.0), ["slow_down"], "even the right one waits");
    assert!(guess(&mut h, "pw", now + 1600.0).is_empty(), "after the second the right password joins");
}

/// PA-11: the rendezvous passes on a player's LAN address (`local`) only to a peer behind the same public address;
/// any other peer would be made to punch an address the opponent picked.
#[test]
fn the_lan_address_goes_only_to_a_peer_on_the_same_network() {
    for (b_ip, kept) in [("198.51.100.2", false), ("203.0.113.1", true)] {
        let mut h = hub();
        let now = 10_000_000.0;
        let a = player(&mut h, 1, "Alpha", json!({}), now);
        let b = player(&mut h, 2, "Bravo", json!({}), now);
        let m = h.start_match(vec![a.clone(), b.clone()], "casual", None, None);
        let mid = m["id"].as_str().unwrap().to_string();
        h.matches.get_mut(&mid).unwrap()["phase"] = json!("connecting");
        h.drain();
        let hello = |h: &mut Hub, pid: &str, ip: &str| {
            let key = h.matches[&mid]["keys"][pid].clone();
            h.on_udp(&json!({ "matchId": mid, "playerId": pid, "key": key, "local": { "address": "192.168.1.1", "port": 80 } }),
                &json!({ "address": ip, "port": 5000 }), now);
        };
        hello(&mut h, &b, b_ip);
        hello(&mut h, &a, "203.0.113.1");
        let outs = h.drain();
        let peer = &ws(&outs, 1, "match.peer")[0]["peer"];
        assert_eq!(peer["address"], json!(b_ip));
        assert_eq!(peer.get("local").is_some_and(|l| !l.is_null()), kept, "{b_ip}: {peer}");
        let udp_peer = udp_out(&outs).into_iter().find(|(ep, m)| ep["address"] == "203.0.113.1" && m["t"] == "match.peer").unwrap().1;
        assert_eq!(udp_peer["peer"], *peer, "the UDP copy matches");
    }
}

/// PA-13: profile_set keeps owned badges (first three, no repeats, in order) without comparing a 16 KB list with itself.
#[test]
fn shown_badges_are_filtered_before_deduplication() {
    let mut h = hub();
    let now = 10_000_000.0;
    let a = player(&mut h, 1, "Alpha", json!({}), now);
    h.accounts.players.get_mut(&a).unwrap()["badges"] = json!(["x", "y", "z", "w"]);
    h.handle(1, &json!({ "t": "profile_set", "shownBadges": ["q", "y", "y", "x", "q", "w", "z"] }), now);
    assert_eq!(h.accounts.players[&a]["shownBadges"], json!(["y", "x", "w"]));
    let junk: Vec<Value> = (0..3000).map(|i| json!(i)).collect();   // a 16 KB message of distinct unowned items
    let t = std::time::Instant::now();
    for _ in 0..20 { h.handle(1, &json!({ "t": "profile_set", "shownBadges": junk }), now); }
    assert!(t.elapsed().as_millis() < 100, "20 x 3000 badges took {:?}", t.elapsed());
    assert_eq!(h.accounts.players[&a]["shownBadges"], json!([]));
}

/// PA-13: the leaderboard does not sort every account on each request; it still shows a change at once.
#[test]
fn the_leaderboard_is_cached_and_follows_changes() {
    let mut h = hub();
    let now = 10_000_000.0;
    let a = player(&mut h, 1, "Alpha", json!({}), now);
    let tpl = h.accounts.players[&a].clone();
    let al = &mut h.accounts.players.get_mut(&a).unwrap()["ladders"]["purist"];
    al["rankedGames"] = json!(5); al["placementLeft"] = json!(0); al["rating"] = json!(9999);
    for i in 0..20_000 {
        let mut p = tpl.clone();
        let id = format!("SC6-{i:09}");
        p["id"] = json!(id);
        p["ladders"]["purist"]["rankedGames"] = json!(5);
        p["ladders"]["purist"]["placementLeft"] = json!(0);
        p["ladders"]["purist"]["rating"] = json!(1000 + i % 977);
        h.accounts.players.insert(id, p);
    }
    let board = |h: &mut Hub| { h.handle(1, &json!({ "t": "leaderboard" }), now); ws(&h.drain(), 1, "leaderboard").remove(0) };
    let t = std::time::Instant::now();
    let first = board(&mut h);
    let one = t.elapsed();
    let t = std::time::Instant::now();
    for _ in 0..50 { assert_eq!(board(&mut h), first); }
    assert!(t.elapsed() < one * 10, "50 requests took {:?}, one took {one:?}", t.elapsed());
    // a change shows at once: Alpha (on top) shows a title
    assert_eq!(first["top"][0]["id"], json!(a));
    h.accounts.players.get_mut(&a).unwrap()["titles"] = json!(["T"]);
    h.handle(1, &json!({ "t": "profile_set", "shownTitle": "T" }), now);
    h.drain();
    assert_eq!(board(&mut h)["top"][0]["shownTitle"], json!("T"));
}
