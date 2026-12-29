// SPDX-License-Identifier: MIT
//! A 500-player double elimination from sign-up to champion through the hub, timed: every message the server
//! handles during the run must stay quick, so a big tournament never holds the lobby server up for other players.
use sc6_core::accounts::AccountStore;
use sc6_core::hub::{Hub, HubOpts, Out};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Instant;

struct Rig { by_t: HashMap<String, (f64, usize)>, h: Hub, now: f64, last: HashMap<(u64, String), Value>, msgs: usize, bytes: usize, slowest: f64, handled: usize, pushes: usize }

impl Rig {
    fn send(&mut self, cid: u64, m: Value) {
        // 40 ms of play between messages, and the server's one-second tick: big tournaments push about twice a second
        let before = self.now;
        self.now += 40.0;
        let t0 = Instant::now();
        if (self.now / 1000.0).floor() != (before / 1000.0).floor() { self.h.tick_matchmaking(self.now); }
        self.h.handle(cid, &m, self.now);
        let outs = self.h.drain();
        let ms = t0.elapsed().as_secs_f64() * 1000.0;
        let e = self.by_t.entry(m["t"].as_str().unwrap_or("").to_string()).or_insert((0.0, 0)); e.0 += ms; e.1 += 1;
        if ms > self.slowest { self.slowest = ms; }
        self.handled += 1;
        for o in outs {
            let (c, v) = match o { Out::Ws(c, v) => (c, v), Out::Shared(c, t) => (c, serde_json::from_str::<Value>(&t).unwrap()), _ => continue };
            {
                self.msgs += 1;
                if (v["t"] == "tn.delta" || v["t"] == "tn.state") && c == 9999 { self.bytes += v.to_string().len(); self.pushes += 1; }
                let t = v["t"].as_str().unwrap_or("").to_string();
                self.last.insert((c, t), v);
            }
        }
    }
    fn last(&self, cid: u64, t: &str) -> Option<&Value> { self.last.get(&(cid, t.to_string())) }
}

#[test]
#[allow(non_snake_case)]
fn five_hundred_players_to_a_champion_quickly() {
    let n_env: u64 = std::env::var("BIG_N").ok().and_then(|s| s.parse().ok()).unwrap_or(500);
    let N = n_env;
    let mut r = Rig { by_t: HashMap::new(), h: Hub::new(AccountStore::new(None).unwrap(), HubOpts::default()), now: 1e6, last: HashMap::new(), msgs: 0, bytes: 0, slowest: 0.0, handled: 0, pushes: 0 };
    let mut pid: HashMap<u64, String> = HashMap::new();
    for c in (1..=N).chain([9999]) {
        r.h.connect(c, json!({}), r.now);
        r.h.drain();
        r.send(c, json!({ "t": "register", "username": format!("Big{c}"), "password": "hunter22", "caps": ["tn.delta"] }));
        pid.insert(c, r.last(c, "welcome").expect("welcome")["player"]["id"].as_str().unwrap().to_string());
    }
    let by_pid: HashMap<String, u64> = pid.iter().map(|(c, p)| (p.clone(), *c)).collect();
    r.slowest = 0.0;
    let t_all = Instant::now();
    r.send(1, json!({ "t": "tn.create", "name": "Five Hundred", "size": N }));
    let id = r.last(1, "tn.state").unwrap()["tournament"]["id"].as_str().unwrap().to_string();
    for c in 2..=N { r.send(c, json!({ "t": "tn.join", "id": id })); }
    r.send(9999, json!({ "t": "tn.watch", "id": id }));
    for c in 1..=N { r.send(c, json!({ "t": "tn.checkin", "id": id })); }
    r.send(1, json!({ "t": "tn.start", "id": id }));
    if N == 500 { assert_eq!(r.h.tournaments[&id]["sets"].as_array().unwrap().len(), 1023); }
    let seeds = r.h.tournaments[&id]["seeds"].clone();
    { let t0 = Instant::now(); for _ in 0..3 { r.h.tn_push_scaled(&id); r.h.drain(); } eprintln!("  push: {:.2} ms", t0.elapsed().as_secs_f64() * 100.0);
      let t0 = Instant::now(); for i in 0..10 { r.h.tick_matchmaking(r.now + i as f64); r.h.drain(); } eprintln!("  tick: {:.2} ms", t0.elapsed().as_secs_f64() * 100.0); }
    let mut played = 0;
    let mut k: u64 = 1;
    loop {
        let tv = &r.h.tournaments[&id];
        if tv["state"] == "done" { break; }
        let called: Vec<Value> = tv["sets"].as_array().unwrap().iter().filter(|s| s["state"] == "called").cloned().collect();
        assert!(!called.is_empty(), "stuck");
        for s in called {
            let (a, b) = (s["a"].as_str().unwrap().to_string(), s["b"].as_str().unwrap().to_string());
            let (ca, cb) = (by_pid[&a], by_pid[&b]);
            k = k.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let fav_a = seeds[&a].as_i64() <= seeds[&b].as_i64();
            let upset = (k >> 33) % 4 == 0;
            let w = if fav_a != upset { a.clone() } else { b.clone() };
            r.send(ca, json!({ "t": "tn.ready", "id": id }));
            r.send(cb, json!({ "t": "tn.ready", "id": id }));
            let mut mid = r.last(ca, "mm.found").unwrap()["matchId"].as_str().unwrap().to_string();
            for c in [ca, cb] { r.send(c, json!({ "t": "cs.lock", "matchId": mid, "charId": "random" })); }
            for c in [ca, cb] { r.send(c, json!({ "t": "match.ready", "matchId": mid })); }
            let need = (s["bestOf"].as_i64().unwrap() + 1) / 2;
            for g in 0..need {
                if g > 0 {
                    for c in [ca, cb] { r.send(c, json!({ "t": "match.rematch", "matchId": mid })); }
                    mid = r.last(ca, "match.rematched").unwrap()["matchId"].as_str().unwrap().to_string();
                }
                for c in [ca, cb] { r.send(c, json!({ "t": "match.report", "matchId": mid, "winner": w })); }
            }
            played += 1;
        }
    }
    let secs = t_all.elapsed().as_secs_f64();
    let tv = &r.h.tournaments[&id];
    assert!(tv["champion"].is_string());
    let deltas = r.last.len();
    eprintln!("500 players: {played} sets, {} messages handled in {secs:.1} s ({:.2} ms each, slowest {:.1} ms), {} sent; watcher got {} updates, {} bytes",
        r.handled, secs * 1000.0 / r.handled as f64, r.slowest, r.msgs, r.pushes, r.bytes);
    let mut bt: Vec<_> = r.by_t.iter().collect(); bt.sort_by(|a, b| b.1 .0.partial_cmp(&a.1 .0).unwrap());
    for (k, (ms, n)) in bt.iter().take(8) { eprintln!("  {k}: {n} x {:.2} ms = {:.1} s", ms / *n as f64, ms / 1000.0); }
    assert!(r.pushes > 100, "the watcher got updates through the run");
    let _ = deltas;
    // a release build handles a message of a 500-player tournament in a few milliseconds
    if !cfg!(debug_assertions) {
        // (measured 2026-12-22 in the cloud: 5.9 ms average with sign-ups, slowest 114 ms: the start)
        assert!(secs * 1000.0 / (r.handled as f64) < 12.0, "average message too slow");
        assert!(r.slowest < 400.0, "slowest message {} ms (the start builds the whole bracket)", r.slowest);
    }
}
