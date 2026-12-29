// SPDX-License-Identifier: MIT
//! Matchmaking: casual FIFO, ranked search (filters -> test link probe -> match offer) (hub.js "matchmaking" / "ranked").
use super::util::*;
use super::*;
use crate::filters::{bars_for, link_pass, normalize_filters, ping_lower_bound, static_pass};
use crate::js::{num, round, to_number};

impl Hub {
    pub(crate) fn on_mm_queue(&mut self, cid: u64, m: &Value) -> HR {
        let mode = if m.get("mode").and_then(Value::as_str) == Some("ranked") { "ranked" } else { "casual" };
        let pid = self.me(cid);
        self.fanout_slow(cid)?;
        if self.in_active_match(&pid).is_some() { return Err(herr("busy", "Finish your current match first.")); }
        if self.tn_busy(&pid).is_some() { return Err(herr("busy", "You are playing in a tournament.")); }
        let rec = self.accounts.players.get(&pid).cloned();
        if mode == "ranked" {
            if let Some(r) = &rec {
                if numf(&r["cooldownUntil"], f64::NAN) > self.now {
                    self.send(cid, json!({ "t": "error", "code": "cooldown", "until": r["cooldownUntil"], "re": opt(m.get("t")),
                        "message": "Ranked search is locked for a while after repeated disconnects." }));
                    return Ok(());
                }
            }
        }
        if self.conns[&cid].lobby_id.is_some() { self.leave_lobby(cid); }
        self.leave_queue(&pid);
        let mut entry = json!({ "playerId": pid, "since": num(self.now) });
        if let Some(o) = owned_list(m) { entry["owned"] = json!(o); }
        let ladder = if mode == "ranked" { Some(crate::ladders::ladder_name(m.get("ladder"))) } else { None };
        if let Some(l) = ladder { entry["ladder"] = json!(l); }
        if mode == "ranked" {
            let raw = match m.get("filters") { Some(v) if !v.is_null() => Some(v.clone()), _ => rec.as_ref().and_then(|r| r.get("filters").cloned()) };
            let filters = normalize_filters(raw.as_ref());
            if self.accounts.players.contains_key(&pid) {
                self.accounts.players.get_mut(&pid).unwrap()["filters"] = filters.clone();
                self.accounts.save_soon();
            }
            let raw_ct = match m.get("ctype") { None | Some(Value::Null) => String::new(), Some(v) => js_string(v) };
            let ct: String = raw_ct.to_lowercase().chars().filter(|c| c.is_ascii_lowercase()).collect();
            let ctype = match ct.as_str() { "wired" => "wired", "wifi" => "wifi", _ => "unknown" };
            let hub_rtt = match m.get("hubRtt") { Some(v) if is_finite(v) && v.as_f64().unwrap() >= 0.0 => v.clone(), _ => json!(0) };
            entry["ctype"] = json!(ctype);
            entry["hubRtt"] = hub_rtt;
            entry["filters"] = filters;
            entry["busy"] = Value::Null;
        }
        self.queues.get_mut(mode).push(entry.clone());
        if mode == "ranked" {
            let msg = format!("ranked: {} searching {} ({}, hub rtt {} ms, filters {})", self.name(&pid), js_string(&entry["ladder"]), js_string(&entry["ctype"]),
                js_string(&entry["hubRtt"]), serde_json::to_string(&entry["filters"]).unwrap());
            self.log(msg);
        }
        self.send(cid, json!({ "t": "mm.status", "mode": mode, "ladder": opt(ladder.map(|l| json!(l)).as_ref()), "searching": true, "since": num(self.now) }));
        self.broadcast_stats();
        // pair at once; the counts, select timers and tournaments wait for the once-a-second tick (findings PA-12)
        self.pair_now();
        Ok(())
    }

    pub(crate) fn leave_queue(&mut self, pid: &str) {
        let busy = self.queues.ranked.iter().find(|x| x["playerId"].as_str() == Some(pid)).map(|e| e["busy"].clone());
        if let Some(b) = busy.filter(t) {
            let b = js_string(&b);
            if self.probes.contains_key(&b) { self.end_probe(&b, false); }
            else if self.offers.contains_key(&b) { self.end_offer(&b, "gone"); }
        }
        self.queues.casual.retain(|x| x["playerId"].as_str() != Some(pid));
        self.queues.ranked.retain(|x| x["playerId"].as_str() != Some(pid));
    }

    pub(crate) fn in_active_match(&self, pid: &str) -> Option<String> {
        self.matches.values().find(|m| m["phase"] != "done" && incl_s(&m["players"], pid)).map(|m| js_string(&m["id"]))
    }

    /// Called every second by the server.
    pub fn tick_matchmaking(&mut self, now: f64) { self.now = now; self.tick_matchmaking_inner(); }

    pub(crate) fn tick_matchmaking_inner(&mut self) {
        let now = self.now;
        self.prune_login_fails();
        // a long-running lobby: forget pair blocks that are over and link results past their cache time
        self.blocks.retain(|_, until| *until > now);
        self.pair_info.retain(|_, i| now - numf(&i["at"], f64::NAN) < PAIR_CACHE_MS);
        self.pair_now();
        self.tick_matches(now);
        self.tick_tournaments(now);
        self.flush_tournaments();
        self.flush_lobbies();
        self.flush_stats();
    }

    /// Casual pairs, timed-out probes and offers, then ranked pairing (the matchmaking part of the tick).
    fn pair_now(&mut self) {
        let now = self.now;
        while self.queues.casual.len() >= 2 {
            let ab: Vec<Value> = self.queues.casual.drain(0..2).collect();
            self.start_match(vec![js_string(&ab[0]["playerId"]), js_string(&ab[1]["playerId"])], "casual", None, None);
        }
        let ids: Vec<String> = self.probes.keys().cloned().collect();
        for id in ids { if let Some(p) = self.probes.get(&id) { if now > numf(&p["deadline"], f64::NAN) { self.end_probe(&id, true); } } }
        let ids: Vec<String> = self.offers.keys().cloned().collect();
        for id in ids { if let Some(o) = self.offers.get(&id) { if now > numf(&o["deadline"], f64::NAN) { self.offer_timeout(&id); } } }
        self.pair_ranked(now);
    }

    fn ranked_entry(&self, pid: &str) -> Option<&Value> { self.queues.ranked.iter().find(|x| x["playerId"].as_str() == Some(pid)) }
    fn ranked_entry_mut(&mut self, pid: &str) -> Option<&mut Value> { self.queues.ranked.iter_mut().find(|x| x["playerId"].as_str() == Some(pid)) }

    fn ranked_view(&self, e: &Value) -> Value {
        let (rating, idx) = self.rank_index(e["playerId"].as_str().unwrap_or(""), crate::ladders::ladder_name(e.get("ladder")));
        let mut v = e.clone();
        v["rating"] = rating;
        v["rankIndex"] = json!(idx);
        v
    }

    fn fresh_pair(&self, key: &str, now: f64) -> Option<Value> {
        self.pair_info.get(key).filter(|i| now - numf(&i["at"], f64::NAN) < PAIR_CACHE_MS).cloned()
    }

    /// Oldest free searcher first; its candidates pass both players' filters, closest ping first, then rating.
    fn pair_ranked(&mut self, now: f64) {
        let mut sorted: Vec<(f64, String)> = self.queues.ranked.iter().map(|e| (numf(&e["since"], f64::NAN), js_string(&e["playerId"]))).collect();
        sorted.sort_by(|x, y| cmp_asc(x.0, y.0));
        let sorted: Vec<String> = sorted.into_iter().map(|x| x.1).collect();
        // once per tick: each searcher's view (rating, filters) and queue position. Busy is read live (an offer or
        // probe made earlier in this tick sets it). Before, both were looked up per pair: O(n^3) a tick.
        let views: HashMap<String, Value> = self.queues.ranked.iter().map(|e| (js_string(&e["playerId"]), self.ranked_view(e))).collect();
        let pos: HashMap<String, usize> = self.queues.ranked.iter().enumerate().map(|(i, e)| (js_string(&e["playerId"]), i)).collect();
        let free = |h: &Hub, pid: &str| -> bool {
            let e = pos.get(pid).and_then(|i| h.queues.ranked.get(*i)).filter(|e| e["playerId"].as_str() == Some(pid));
            match e.or_else(|| h.ranked_entry(pid)) { Some(e) => !t(&e["busy"]), None => false }
        };
        for ep in sorted.iter() {
            if !free(self, ep) { continue; }
            let Some(a) = views.get(ep) else { continue };
            struct Cand { o: String, cached: Option<Value>, order: f64, diff: f64 }
            let mut cands: Vec<Cand> = vec![];
            for op in sorted.iter() {
                if op == ep { continue; }
                let Some(b) = views.get(op) else { continue };
                if crate::ladders::ladder_name(b.get("ladder")) != crate::ladders::ladder_name(a.get("ladder")) { continue; }
                if !free(self, op) { continue; }
                let key = pair_key(ep, op);
                if self.blocks.get(&key).copied().unwrap_or(0.0) > now || !static_pass(a, b) { continue; }
                let limits: Vec<f64> = [&a["filters"]["maxPing"], &b["filters"]["maxPing"]].iter().map(|x| to_number(x)).filter(|x| *x > 0.0).collect();
                let lb = ping_lower_bound(a, b);
                if !limits.is_empty() && lb > limits.iter().cloned().fold(f64::INFINITY, f64::min) { continue; }
                let cached = self.fresh_pair(&key, now);
                if let Some(c) = &cached { if !link_pass(a, b, c) { continue; } }
                let order = match &cached { Some(c) => numf(&c["ping"], f64::NAN), None => lb };
                let diff = (numf(&a["rating"], f64::NAN) - numf(&b["rating"], f64::NAN)).abs();
                cands.push(Cand { o: op.clone(), cached, order, diff });
            }
            if cands.is_empty() { continue; }
            cands.sort_by(|x, y| cmp_asc(x.order, y.order).then(cmp_asc(x.diff, y.diff)));
            let best = cands.swap_remove(0);
            match best.cached { Some(c) => self.offer(ep, &best.o, c), None => self.probe(ep, &best.o, now) }
        }
    }

    fn probe(&mut self, a: &str, b: &str, now: f64) {
        let id = uid(8);
        let (ka, kb) = (uid(12), uid(12));
        let mut keys = serde_json::Map::new();
        keys.insert(a.into(), json!(ka));
        keys.insert(b.into(), json!(kb));
        let p = json!({ "id": id, "players": [a, b], "keys": keys, "endpoints": {}, "results": {},
            "deadline": num(now + PROBE_LINK_MS + PROBE_MS + PROBE_SLACK_MS) });
        for pid in [a, b] { if let Some(e) = self.ranked_entry_mut(pid) { e["busy"] = json!(id); } }
        self.probes.insert(id.clone(), p.clone());
        let msg = format!("ranked: test link {} {} <-> {}", id, self.name(a), self.name(b));
        self.log(msg);
        for pid in [a, b] {
            let peer = if pid == a { b } else { a };
            let peer = other(&p["players"], pid).unwrap_or_else(|| peer.to_string());
            self.to_player(pid, json!({ "t": "mm.probe", "probeId": id, "peerId": peer, "key": p["keys"][pid], "ms": num(PROBE_MS) }));
        }
    }

    /// Ends a probe; failed = no usable result (timeout / no link): the pair is blocked for a while.
    pub(crate) fn end_probe(&mut self, id: &str, failed: bool) {
        let Some(p) = self.probes.shift_remove(id) else { return };
        if failed {
            let n = p["endpoints"].as_object().map(|o| o.len()).unwrap_or(0);
            self.log(format!("ranked: test link {} failed ({}/2 reached the rendezvous)", id, n));
        }
        let players = strs(&p["players"]);
        for pid in &players {
            if let Some(e) = self.ranked_entry_mut(pid) { if e["busy"].as_str() == Some(id) { e["busy"] = Value::Null; } }
            self.to_player(pid, json!({ "t": "mm.probe_end", "probeId": id }));
        }
        if failed && players.len() == 2 { self.blocks.insert(pair_key(&players[0], &players[1]), self.now + DECLINE_BLOCK_MS); }
    }

    pub(crate) fn on_mm_probe_result(&mut self, cid: u64, m: &Value) {
        let pid = self.me(cid);
        let Some(probe_id) = m.get("probeId").and_then(Value::as_str).map(String::from) else { return };
        let Some(p) = self.probes.get(&probe_id) else { return };
        if !incl_s(&p["players"], &pid) { return; }
        if t(m.get("failed").unwrap_or(&Value::Null)) || !m.get("ping").map(is_finite).unwrap_or(false) { self.end_probe(&probe_id, true); return; }
        let nz = |k: &str| { let x = to_number(m.get(k).unwrap_or(&undef())); let x = if m.get(k).is_none() { f64::NAN } else { x }; if x == 0.0 || x.is_nan() { json!(0) } else { num(x) } };
        let result = json!({ "ping": m["ping"], "lost": nz("lost"), "jitter": nz("jitter") });
        let p = self.probes.get_mut(&probe_id).unwrap();
        p["results"][pid.as_str()] = result;
        let players = strs(&p["players"]);
        if !players.iter().all(|x| p["results"].get(x).map(t).unwrap_or(false)) { return; }
        let rs: Vec<Value> = players.iter().map(|x| p["results"][x.as_str()].clone()).collect();
        let ping = round(rs.iter().map(|r| numf(&r["ping"], f64::NAN)).fold(f64::NEG_INFINITY, |a, b| if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) }));
        let stalls = rs.iter().any(|r| numf(&r["lost"], f64::NAN) > 0.0 || numf(&r["jitter"], f64::NAN) > 30.0);
        let bars = bars_for(ping, stalls);
        let link = json!({ "ping": num(ping), "bars": num(bars), "at": num(self.now) });
        self.log(format!("ranked: test link {} ping {} ms, {} bars{}", probe_id, js_num_str(ping), js_num_str(bars), if stalls { " (stalls)" } else { "" }));
        if players.len() == 2 { self.pair_info.insert(pair_key(&players[0], &players[1]), link.clone()); }
        self.end_probe(&probe_id, false);
        let ea = players.first().and_then(|x| self.ranked_entry(x)).cloned();
        let eb = players.get(1).and_then(|x| self.ranked_entry(x)).cloned();
        if let (Some(ea), Some(eb)) = (ea, eb) {
            if link_pass(&self.ranked_view(&ea), &self.ranked_view(&eb), &link) {
                self.offer(&players[0], &players[1], link);
            }
        }
    }

    fn offer(&mut self, a: &str, b: &str, link: Value) {
        let id = uid(8);
        let cta = opt(self.ranked_entry(a).and_then(|e| e.get("ctype")));
        let ctb = opt(self.ranked_entry(b).and_then(|e| e.get("ctype")));
        let mut ctype = serde_json::Map::new();
        ctype.insert(a.into(), cta);
        ctype.insert(b.into(), ctb);
        let deadline = self.now + self.offer_ms;
        let ladder = crate::ladders::ladder_name(self.ranked_entry(a).and_then(|e| e.get("ladder")));
        let o = json!({ "id": id, "players": [a, b], "link": link, "answers": {}, "deadline": num(deadline), "ctype": ctype, "ladder": ladder });
        for pid in [a, b] { if let Some(e) = self.ranked_entry_mut(pid) { e["busy"] = json!(id); } }
        self.offers.insert(id.clone(), o.clone());
        self.log(format!("ranked: offer {} {} vs {}", id, self.name(a), self.name(b)));
        for pid in [a, b] {
            let opp = other(&o["players"], pid).unwrap_or_default();
            let mut prof = self.profile(&opp);   // the opponent's numbers on this offer's ladder
            if let Some(l) = prof.get("ladders").and_then(|x| x.get(ladder)).cloned() {
                for k in ["rating", "rank", "rankIndex", "peakRankName"] { prof[k] = l[k].clone(); }
                prof["tier"] = json!(crate::rating::tier_for(numf(&l["rating"], f64::NAN)).name);
            }
            self.to_player(pid, json!({ "t": "mm.offer", "offerId": id, "opponent": prof, "ping": o["link"]["ping"].clone(),
                "bars": o["link"]["bars"].clone(), "ctypes": { "me": o["ctype"][pid], "opp": o["ctype"][opp.as_str()] },
                "deadline": num(deadline), "ms": num(self.offer_ms), "ladder": ladder }));
        }
    }

    /// result: accepted | declined | timeout | gone. Players still queued go back to searching.
    pub(crate) fn end_offer(&mut self, id: &str, result: &str) {
        let Some(o) = self.offers.shift_remove(id) else { return };
        self.log(format!("ranked: offer {} {}", id, result));
        let players = strs(&o["players"]);
        for pid in &players {
            if let Some(e) = self.ranked_entry_mut(pid) { if e["busy"].as_str() == Some(id) { e["busy"] = Value::Null; } }
            self.to_player(pid, json!({ "t": "mm.offer_end", "offerId": id, "result": result }));
        }
        if (result == "declined" || result == "timeout") && players.len() == 2 {
            self.blocks.insert(pair_key(&players[0], &players[1]), self.now + DECLINE_BLOCK_MS);
        }
    }

    pub(crate) fn on_mm_answer(&mut self, cid: u64, m: &Value) {
        let pid = self.me(cid);
        let Some(oid) = m.get("offerId").and_then(Value::as_str).map(String::from) else { return };
        let Some(o) = self.offers.get_mut(&oid) else { return };
        if !incl_s(&o["players"], &pid) || o["answers"].get(&pid).is_some() { return; }
        let accept = m.get("accept") == Some(&Value::Bool(true));
        o["answers"][pid.as_str()] = json!(accept);
        if !accept { self.end_offer(&oid, "declined"); return; }
        let players = strs(&o["players"]);
        if players.iter().all(|p| t(&o["answers"][p.as_str()])) {
            let ladder = crate::ladders::ladder_name(o.get("ladder"));
            self.end_offer(&oid, "accepted");
            self.start_match(players, "ranked", None, Some(json!({ "ladder": ladder })));
        }
    }

    fn offer_timeout(&mut self, id: &str) {
        let Some(o) = self.offers.get(id).cloned() else { return };
        self.end_offer(id, "timeout");
        for pid in strs(&o["players"]) {
            if t(&o["answers"][pid.as_str()]) { continue; }
            self.queues.ranked.retain(|x| x["playerId"].as_str() != Some(&pid));
            self.to_player(&pid, json!({ "t": "mm.status", "mode": "ranked", "ladder": opt(o.get("ladder")), "searching": false, "reason": "timeout" }));
        }
        self.broadcast_stats();
    }
}
