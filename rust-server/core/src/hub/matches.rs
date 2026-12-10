//! Matches: character select -> connect (UDP rendezvous) -> play -> report, in-game rematch (hub.js "matches").
use super::util::*;
use super::*;
use crate::js::num;
use crate::ranked::apply_ranked_result;
use crate::roster::is_roster_id;

fn is_stage(s: &str) -> bool {
    // /^STG\d{3}(_[A-Z])*$/
    let Some(rest) = s.strip_prefix("STG") else { return false };
    let b = rest.as_bytes();
    if b.len() < 3 || !b[..3].iter().all(u8::is_ascii_digit) { return false; }
    let mut i = 3;
    while i < b.len() {
        if i + 1 < b.len() && b[i] == b'_' && b[i + 1].is_ascii_uppercase() { i += 2; } else { return false; }
    }
    true
}

/// The ladder whose numbers a match shows: its own for ranked, Purist (the main rating) otherwise.
fn match_ladder(m: &Value) -> &'static str { if m["mode"] == "ranked" { crate::ladders::ladder_name(m.get("ladder")) } else { "purist" } }

/// A player's created fighter as others see it: {name, style, data?, thumb?}; None unless their pick is "creation".
pub(crate) fn creation_view(m: &Value, pid: &str, with_data: bool) -> Option<Value> {
    if m["picks"].get(pid)? != "creation" { return None; }
    let c = m["creations"].get(pid)?;
    let mut v = json!({ "name": c["name"], "style": c["style"] });
    if with_data { v["data"] = c["data"].clone(); }
    if let Some(th) = m["thumbs"].get(pid) { v["thumb"] = th.clone(); }
    Some(v)
}

impl Hub {
    pub fn start_match(&mut self, players: Vec<String>, mode: &str, lobby: Option<&str>, extra: Option<Value>) -> Value {
        let mut owned = serde_json::Map::new();   // each player's owned DLC list from their queue entry (null = none sent)
        for pid in &players {
            let e = self.queues.casual.iter().chain(self.queues.ranked.iter()).find(|e| e["playerId"].as_str() == Some(pid.as_str()));
            owned.insert(pid.clone(), e.and_then(|e| e.get("owned")).cloned().unwrap_or(Value::Null));
        }
        for pid in &players { self.leave_queue(pid); }
        let mut players = players;
        if self.random() < 0.5 && players.len() >= 2 { players = vec![players[1].clone(), players[0].clone()]; }
        let id = uid(8);
        let mut m = json!({
            "id": id, "mode": mode, "lobbyId": lobby.map(|l| json!(l)).unwrap_or(Value::Null), "players": players,
            "phase": "select", "deadline": num(self.now + SELECT_SECONDS * 1000.0),
            "hover": {}, "picks": {}, "keys": {}, "endpoints": {}, "reports": {}, "ready": {},
            "seed": seed32(), "stage": "random", "owned": owned,
        });
        if let Some(Value::Object(x)) = extra { for (k, v) in x { m[k.as_str()] = v; } }
        for pid in &players { m["keys"][pid.as_str()] = json!(uid(12)); }
        self.matches.insert(id.clone(), m.clone());
        if let Some(lid) = lobby {
            if let Some(l) = self.lobbies.get_mut(lid) {
                l["matchId"] = json!(id);
                l["queue"] = Value::Array(arr(&l["queue"]).iter().filter(|p| !players.iter().any(|x| p.as_str() == Some(x))).cloned().collect());
            }
            self.push_lobby(lid);
        }
        for (i, pid) in players.iter().enumerate() {
            let opp = players.iter().find(|x| *x != pid).cloned();
            let mv = self.member_view_on(opp.as_deref(), match_ladder(&m));
            self.to_player(pid, json!({ "t": "mm.found", "matchId": id, "mode": mode, "ladder": opt(m.get("ladder")), "side": i + 1, "opponent": mv }));
        }
        self.push_select(&id);
        self.broadcast_stats();
        self.matches.get(&id).cloned().unwrap_or(m)
    }

    fn select_state(&self, m: &Value) -> Value {
        let left = ((numf(&m["deadline"], f64::NAN) - self.now) / 1000.0).ceil().max(0.0);
        let players: Vec<Value> = arr(&m["players"]).iter().enumerate().map(|(i, pid)| {
            let p = pid.as_str().unwrap_or("");
            let mut v = self.member_view_on(Some(p), match_ladder(m));
            v["side"] = json!(i + 1);
            v["hover"] = nn(m["hover"].get(p));
            v["pick"] = nn(m["picks"].get(p));
            if let Some(c) = creation_view(m, p, false) { v["creation"] = c; }
            v
        }).collect();
        let mut st = json!({ "t": "cs.state", "matchId": m["id"], "mode": m["mode"], "phase": m["phase"], "secondsLeft": num(left), "players": players });
        if m["mode"] == "tournament" { st["allowCreations"] = json!(m["allowCreations"] == true); }   // the launcher's compass tile
        st
    }

    pub(crate) fn push_select(&mut self, mid: &str) {
        let Some(m) = self.matches.get(mid).cloned() else { return };
        let s = self.select_state(&m);
        let players = strs(&m["players"]);
        for pid in &players { self.to_player(pid, s.clone()); }
        let mut spec = s.clone();
        spec["spectating"] = json!(true);
        if let Some(lid) = m["lobbyId"].as_str() {
            if let Some(l) = self.lobbies.get(lid) {
                for pid in strs(&l["members"]) { if !players.contains(&pid) { self.to_player(&pid, spec.clone()); } }
            }
        }
        for pid in self.tn_watchers(&m) { self.to_player(&pid, spec.clone()); }
    }

    pub(crate) fn my_match(&self, cid: u64, mid: &Value) -> Result<String, HubErr> {
        let me = self.me(cid);
        match mid.as_str().and_then(|id| self.matches.get(id)) {
            Some(m) if incl_s(&m["players"], &me) => Ok(js_string(&m["id"])),
            _ => Err(herr("no_match", "No such match.")),
        }
    }

    pub(crate) fn on_cs_hover(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = &self.matches[&mid];
        if m["phase"] != "select" || t(&m["picks"][me.as_str()]) { return Ok(()); }
        let ch = msg.get("charId").cloned().unwrap_or_else(undef);
        if ch != "random" && self.pick_refusal(&mid, &me, &ch).is_some() { return Ok(()); }
        if self.matches[&mid]["hover"].get(me.as_str()) == Some(&ch) { return Ok(()); }
        self.matches.get_mut(&mid).unwrap()["hover"][me.as_str()] = ch;
        // the hover is always kept (it is the pick if the timer runs out); past the limit the tick shows it (PA-12)
        if self.fanout_ok(cid) { self.push_select(&mid); }
        Ok(())
    }

    pub(crate) fn on_cs_lock(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        if self.matches[&mid]["phase"] != "select" { return Ok(()); }
        let ch = msg.get("charId").cloned().unwrap_or_else(undef);
        if let Some(o) = owned_list(msg) { self.matches.get_mut(&mid).unwrap()["owned"][me.as_str()] = json!(o); }
        if ch != "random" { if let Some(why) = self.pick_refusal(&mid, &me, &ch) { return Err(herr("bad_char", why)); } }
        let cr = if ch == "creation" { Some(self.creation_pick(&mid, &me, msg)?) } else { None };
        let m = self.matches.get_mut(&mid).unwrap();
        m["picks"][me.as_str()] = ch;
        // the fighter's colour and weapon (small indexes; the launchers check them against the fighter); a created fighter
        // keeps its own, so it gets none
        let is_cr = cr.is_some();
        match cr {
            Some(c) => { m["creations"][me.as_str()] = json!({ "name": c.name, "style": c.style, "data": c.data }); }
            None => { if let Some(o) = m["creations"].as_object_mut() { o.shift_remove(&me); } }
        }
        let idx = |k: &str| if is_cr { Value::Null } else { msg.get(k).and_then(Value::as_u64).filter(|v| *v < 10).map(|v| json!(v)).unwrap_or(Value::Null) };
        if m.get("looks").map(Value::is_null).unwrap_or(true) { m["looks"] = json!({}); }
        m["looks"][me.as_str()] = json!({ "color": idx("color"), "weapon": idx("weapon") });
        self.push_select(&mid);
        let m = &self.matches[&mid];
        if strs(&m["players"]).iter().all(|p| t(&m["picks"][p.as_str()])) { self.to_connect(&mid); }
        Ok(())
    }

    pub(crate) fn on_cs_unlock(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        if self.matches[&mid]["phase"] != "select" { return Ok(()); }
        let m = self.matches.get_mut(&mid).unwrap();
        if let Some(p) = m["picks"].as_object_mut() { p.shift_remove(&me); }
        if let Some(o) = m["creations"].as_object_mut() { o.shift_remove(&me); }
        self.push_select(&mid);
        Ok(())
    }

    /// `cs.thumb {matchId, png}`: the picture of the player's created fighter (kept only if it is a small PNG).
    pub(crate) fn on_cs_thumb(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        if self.matches[&mid]["phase"] != "select" { return Ok(()); }
        if let Some(png) = crate::creation::check_thumb(msg.get("png")) { self.matches.get_mut(&mid).unwrap()["thumbs"][me.as_str()] = json!(png); }
        Ok(())
    }

    /// The created fighter sent with a lock, checked: shape, and the picker owning its base fighter (DLC).
    fn creation_pick(&self, mid: &str, pid: &str, msg: &Value) -> Result<crate::creation::Creation, HubErr> {
        let c = crate::creation::parse_creation(msg.get("creation").unwrap_or(&Value::Null))
            .map_err(|_| herr("bad_char", "That created fighter could not be read."))?;
        let Some(f) = crate::roster::ROSTER.iter().find(|f| f.game_id == Some(c.style)) else { return Err(herr("bad_char", "Unknown character.")) };
        let m = &self.matches[mid];
        let owned = self.owned_of(mid, pid);
        if let Some(why) = crate::roster::pick_refusal(f.id, m["mode"].as_str().unwrap_or(""), crate::ladders::ladder_name(m.get("ladder")), owned.as_deref()) {
            return Err(herr("bad_char", why));
        }
        Ok(c)
    }

    /// The player's owned DLC list for this match (None = their launcher sent none).
    fn owned_of(&self, mid: &str, pid: &str) -> Option<Vec<String>> {
        self.matches.get(mid)?.get("owned")?.get(pid)?.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
    }

    /// Why `pid` may not pick `ch` in this match (None = allowed): crate::roster::pick_refusal for its mode and ladder.
    pub(crate) fn pick_refusal(&self, mid: &str, pid: &str, ch: &Value) -> Option<&'static str> {
        let m = &self.matches[mid];
        let Some(id) = ch.as_str() else { return Some("Unknown character.") };
        if id == "creation" {
            return crate::creation::creation_refusal(m["mode"].as_str().unwrap_or(""), crate::ladders::ladder_name(m.get("ladder")), m["allowCreations"] == true);
        }
        let owned = self.owned_of(mid, pid);
        crate::roster::pick_refusal(id, m["mode"].as_str().unwrap_or(""), crate::ladders::ladder_name(m.get("ladder")), owned.as_deref())
    }

    fn resolve_random(&self, mid: &str, pid: &str, id: &Value) -> Value {
        if *id != "random" { return id.clone(); }
        let m = &self.matches[mid];
        let owned = self.owned_of(mid, pid);
        let pool = crate::roster::random_pool(m["mode"].as_str().unwrap_or(""), crate::ladders::ladder_name(m.get("ladder")), owned.as_deref());
        let i = ((self.random() * pool.len() as f64).floor() as usize).min(pool.len() - 1);
        json!(pool[i])
    }

    pub(crate) fn to_connect(&mut self, mid: &str) {
        let players = strs(&self.matches[mid]["players"]);
        for p in &players {
            let m = &self.matches[mid];
            let cur = [m["picks"].get(p.as_str()), m["hover"].get(p.as_str())].into_iter().flatten().find(|v| !v.is_null()).cloned().unwrap_or(json!("random"));
            let r = self.resolve_random(mid, p, &cur);
            self.matches.get_mut(mid).unwrap()["picks"][p.as_str()] = r;
        }
        let m = self.matches.get_mut(mid).unwrap();
        m["phase"] = json!("connecting");
        m["deadline"] = num(self.now + CONNECT_SECONDS * 1000.0);
        self.push_select(mid);
        let m = self.matches[mid].clone();
        let views: Vec<Value> = players.iter().enumerate().map(|(j, p)| {
            let mut v = self.member_view_on(Some(p), match_ladder(&m));
            v["side"] = json!(j + 1);
            v["char"] = opt(m["picks"].get(p.as_str()));
            if let Some(c) = creation_view(&m, p, true) { v["creation"] = c; }
            if let Some(l) = m.get("looks").and_then(|l| l.get(p.as_str())) {
                for k in ["color", "weapon"] { if l[k].is_u64() { v[k] = l[k].clone(); } }
            }
            v
        }).collect();
        for (i, pid) in players.iter().enumerate() {
            self.to_player(pid, json!({ "t": "match.start", "matchId": m["id"], "mode": m["mode"], "ladder": opt(m.get("ladder")), "side": i + 1, "seed": m["seed"],
                "stage": m["stage"], "key": opt(m["keys"].get(pid.as_str())), "udp": true, "players": views }));
        }
        if t(&m["tournamentId"]) { self.tn_spec_start(mid, None); }
    }

    /// UDP rendezvous packet: {matchId, playerId, key, local?:{ip,port}} from endpoint {address, port}.
    pub fn on_udp(&mut self, packet: &Value, endpoint: &Value, now: f64) {
        self.now = now;
        let tt = packet.get("t");
        if tt == Some(&json!("sp.in")) || tt == Some(&json!("sp.sub")) { self.sp_udp(packet, endpoint); return; }
        let Some(mid) = packet.get("matchId").and_then(Value::as_str).map(String::from) else { return };
        let ep = json!({ "address": endpoint["address"], "port": endpoint["port"], "local": nn(packet.get("local")) });
        let ack_ep = json!({ "address": endpoint["address"], "port": endpoint["port"] });
        let pv = packet.get("playerId").cloned().unwrap_or_else(undef);
        let key = packet.get("key").cloned().unwrap_or_else(undef);
        let pkey = js_string(&pv);
        if let Some(p) = self.probes.get_mut(&mid) {
            if !incl(&p["players"], &pv) || p["keys"].get(&pkey).cloned().unwrap_or_else(undef) != key { return; }
            p["endpoints"][pkey.as_str()] = ep;
            let p = p.clone();
            self.udp_send(ack_ep, json!({ "t": "rv.ack", "matchId": p["id"] }));
            let players = strs(&p["players"]);
            if !players.iter().all(|x| p["endpoints"].get(x).is_some()) { return; }
            for pid in &players {
                let oth = other(&p["players"], pid).unwrap_or_default();
                let peer = json!({ "t": "probe.peer", "probeId": p["id"], "matchId": p["id"], "peer": peer_view(&p["endpoints"], pid, &oth), "peerId": oth });
                self.to_player(pid, peer.clone());
                let e = &p["endpoints"][pid.as_str()];
                self.udp_send(json!({ "address": e["address"], "port": e["port"] }), peer);
            }
            return;
        }
        let Some(m) = self.matches.get_mut(&mid) else { return };
        if !incl(&m["players"], &pv) || m["keys"].get(&pkey).cloned().unwrap_or_else(undef) != key { return; }
        if m["phase"] != "connecting" && m["phase"] != "playing" { return; }
        m["endpoints"][pkey.as_str()] = ep;
        let m = m.clone();
        self.udp_send(ack_ep, json!({ "t": "rv.ack", "matchId": m["id"] }));
        let players = strs(&m["players"]);
        if players.iter().all(|p| m["endpoints"].get(p).is_some()) {
            for pid in &players {
                let oth = other(&m["players"], pid).unwrap_or_default();
                let peer = json!({ "t": "match.peer", "matchId": m["id"], "peer": peer_view(&m["endpoints"], pid, &oth), "peerId": oth });
                self.to_player(pid, peer.clone());
                let e = &m["endpoints"][pid.as_str()];
                self.udp_send(json!({ "address": e["address"], "port": e["port"] }), peer);
            }
        }
    }

    /// Client says the P2P link is up (both sides must say so).
    pub(crate) fn on_match_ready(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let now = self.now;
        let m = self.matches.get_mut(&mid).unwrap();
        if m["phase"] != "connecting" { return Ok(()); }
        m["ready"][me.as_str()] = json!(true);
        let players = strs(&m["players"]);
        if players.iter().all(|p| t(&m["ready"][p.as_str()])) {
            m["phase"] = json!("playing");
            m["playDeadline"] = num(now + MATCH_MAX_MS);
            for pid in &players { self.to_player(pid, json!({ "t": "match.playing", "matchId": mid })); }
        }
        Ok(())
    }

    /// Both clients report the winner. Agreement finalizes; disagreement voids a ranked match.
    pub(crate) fn on_match_report(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = &self.matches[&mid];
        if m["phase"] != "playing" { return Err(herr("bad_phase", "Match is not in progress.")); }
        let winner = msg.get("winner").cloned().unwrap_or_else(undef);
        if !incl(&m["players"], &winner) { return Err(herr("bad_winner", "Winner must be a player.")); }
        let w = js_string(&winner);
        let mode = js_string(&m["mode"]);
        let now = self.now;
        let m = self.matches.get_mut(&mid).unwrap();
        m["reports"][me.as_str()] = winner;
        let line = format!("match {} ({}): {} reports {} won", mid, mode, self.name(&me), self.name(&w));
        self.log(line);
        let m = self.matches.get_mut(&mid).unwrap();
        if !t(&m["reportDeadline"]) { m["reportDeadline"] = num(now + REPORT_WAIT_MS); }
        let reps: Vec<Value> = strs(&m["players"]).iter().map(|p| m["reports"].get(p.as_str()).cloned().unwrap_or(Value::Null)).collect();
        if reps.iter().all(t) {
            if reps[0] == reps[1] { let w = js_string(&reps[0]); self.finish_match(&mid, Some(&w), "reported"); }
            else { self.finish_match(&mid, None, "disputed"); }
        }
        Ok(())
    }

    pub(crate) fn on_match_disconnect(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = &self.matches[&mid];
        if m["phase"] != "playing" { return Err(herr("bad_phase", "Match is not in progress.")); }
        let oth = other(&m["players"], &me);
        if msg.get("who") == Some(&json!("self")) {
            if m["mode"] == "ranked" { self.finish_match(&mid, oth.as_deref(), "forfeit"); } else { self.finish_match(&mid, None, "no_contest"); }
            return Ok(());
        }
        let now = self.now;
        let m = self.matches.get_mut(&mid).unwrap();
        if m.get("lost").map(Value::is_null).unwrap_or(true) { m["lost"] = json!({}); }
        m["lost"][me.as_str()] = num(now);
        if oth.as_ref().map(|o| t(&m["lost"][o.as_str()])).unwrap_or(false) { self.finish_match(&mid, None, "no_contest"); return Ok(()); }
        if !t(&m["lostDeadline"]) { m["lostDeadline"] = num(now + LOST_WAIT_MS); }
        Ok(())
    }

    /// `match.creations {matchId, ok, sides: {L|R: ok|refused|differs|missing}}`: whether this player's PC built the
    /// match's created fighters. A side one PC could not build fights as its base fighter there only, so the games
    /// would desync: before any result, a failure on a creation side ends the match as an unrated no contest for both.
    pub(crate) fn on_match_creations(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = &self.matches[&mid];
        if (m["phase"] != "connecting" && m["phase"] != "playing") || m["reports"].as_object().is_some_and(|r| !r.is_empty()) { return Ok(()); }
        if msg["ok"] != json!(false) { return Ok(()); }
        let players = strs(&m["players"]);
        let failed: Vec<String> = [("L", 0usize), ("R", 1)].iter()
            .filter(|(s, _)| msg["sides"].get(*s).and_then(Value::as_str).is_some_and(|r| r != "ok"))
            .filter_map(|(s, i)| players.get(*i).filter(|p| creation_view(m, p, false).is_some()).map(|_| s.to_string()))
            .collect();
        if failed.is_empty() { return Ok(()); }
        let line = format!("match {}: {} could not build the created fighter on side(s) {}", mid, self.name(&me), failed.join(","));
        self.log(line);
        self.matches.get_mut(&mid).unwrap()["why"] = json!("creation");
        self.finish_match(&mid, None, "no_contest");
        Ok(())
    }

    pub(crate) fn finish_match(&mut self, mid: &str, winner: Option<&str>, reason: &str) {
        let Some(m) = self.matches.get(mid).cloned() else { return };
        let round_s = if t(&m["round"]) { format!(" round {}", js_string(&m["round"])) } else { String::new() };
        let wname = winner.map(|w| self.name(w)).unwrap_or_else(|| "none".into());
        self.log(format!("match {} ({}{}) finished: {}, winner {}", mid, js_string(&m["mode"]), round_s, reason, wname));
        let now = self.now;
        let mode = js_string(&m["mode"]);
        {
            let mm = self.matches.get_mut(mid).unwrap();
            mm["phase"] = json!("done");
            mm["finishedAt"] = num(now);
            if reason == "reported" && !t(&mm["lobbyId"]) && (mode == "casual" || mode == "ranked") { mm["rematchDeadline"] = num(now + REMATCH_WAIT_MS); }
        }
        let players = strs(&m["players"]);
        let (a, b) = (players.first().cloned().unwrap_or_default(), players.get(1).cloned().unwrap_or_default());
        let mut deltas = Value::Null;
        let mut rank_changes = Value::Null;
        let friendly = mode == "ranked" && numf(&m["round"], 0.0) >= RANKED_RATED_ROUNDS;
        let (pa, pb) = (self.accounts.get(&a).cloned(), self.accounts.get(&b).cloned());
        if let (Some(w), Some(mut pa), Some(mut pb)) = (winner, pa, pb) {
            if !friendly && mode != "tournament" {
                let a_won = w == a;
                if mode == "ranked" {
                    let (mut wr, mut lr) = if a_won { (pa, pb) } else { (pb, pa) };
                    let ladder = crate::ladders::ladder_name(m.get("ladder"));
                    let r = {
                        let me = &*self;
                        let top10 = |id: &str, wv: &Value, lv: &Value| me.top10(ladder, &[wv, lv]).iter().any(|x| x == id);
                        apply_ranked_result(&mut wr, &mut lr, ladder, reason == "forfeit", now, &top10)
                    };
                    let (wid, lid) = (js_string(&wr["id"]), js_string(&lr["id"]));
                    let mut d = serde_json::Map::new();
                    d.insert(wid.clone(), num(r.delta_win));
                    d.insert(lid.clone(), num(r.delta_lose));
                    deltas = Value::Object(d);
                    rank_changes = Value::Object(r.changes);
                    self.accounts.players.insert(wid, wr);
                    self.accounts.players.insert(lid, lr);
                } else {
                    let inc = |r: &mut Value, k: &str| { let x = numf(&r[k], f64::NAN) + 1.0; r[k] = num(x); };
                    inc(&mut pa, "casualGames"); inc(&mut pb, "casualGames");
                    if a_won { inc(&mut pa, "wins"); inc(&mut pb, "losses"); } else { inc(&mut pb, "wins"); inc(&mut pa, "losses"); }
                    self.accounts.players.insert(a.clone(), pa);
                    self.accounts.players.insert(b.clone(), pb);
                }
                self.boards.clear();
                self.accounts.save_soon();
            }
        }
        if mode == "tournament" {
            let over = self.tn_game_over(mid, winner);
            if !over && winner.is_some() { self.matches.get_mut(mid).unwrap()["rematchDeadline"] = num(now + REMATCH_WAIT_MS); }
        }
        let set_id = nn(m.get("setId"));
        for pid in &players {
            let rc = rank_changes.get(pid.as_str()).cloned().unwrap_or(Value::Null);
            let prof = self.profile(pid);
            self.to_player(pid, json!({ "t": "match.result", "matchId": mid, "winner": winner, "reason": reason, "deltas": deltas,
                "friendly": friendly, "setId": set_id, "rankChange": rc, "player": prof, "ladder": opt(m.get("ladder")), "why": opt(m.get("why")) }));
        }
        self.release_lobby(mid, winner);
        self.broadcast_stats();
    }

    // ---------- in-game rematch (the game's own after-battle menu) ----------
    pub(crate) fn on_match_rematch(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = self.matches[&mid].clone();
        if m["phase"] != "done" || t(&m["lobbyId"]) || t(&m["rematchOff"]) || !t(&m["finishedAt"]) {
            return Err(herr("bad_phase", "This match cannot be rematched."));
        }
        if t(&m["next"]) {
            let n = self.matches.get(m["next"].as_str().unwrap_or("")).cloned();
            let v = self.rematched_msg(n.as_ref(), &m, &me);
            self.to_player(&me, v);
            return Ok(());
        }
        let kind = if msg.get("kind") == Some(&json!("change")) { "change" } else { "same" };
        let players = strs(&m["players"]);
        let mut setup = Value::Null;
        if kind == "change" {
            let st = &msg["setup"]["stage"];
            let pk = &msg["setup"]["picks"];
            let ok = st.as_str().map(is_stage).unwrap_or(false) && t(pk)
                && players.iter().all(|p| pk.get(p.as_str()).and_then(Value::as_str).map(is_roster_id).unwrap_or(false));
            if !ok { return Err(herr("bad_setup", "Unknown stage or character.")); }
            for p in &players { if let Some(why) = self.pick_refusal(&mid, p, &pk[p.as_str()]) { return Err(herr("bad_char", why)); } }
            let mut picks = serde_json::Map::new();
            for p in &players { picks.insert(p.clone(), pk[p.as_str()].clone()); }
            setup = json!({ "stage": st, "picks": picks });
        }
        {
            let mm = self.matches.get_mut(&mid).unwrap();
            if mm.get("rematch").map(Value::is_null).unwrap_or(true) { mm["rematch"] = json!({}); }
            mm["rematch"][me.as_str()] = json!({ "kind": kind, "setup": setup });
            if !t(&mm["rematchDeadline"]) { return Err(herr("bad_phase", "This match cannot be rematched.")); }
        }
        let m = self.matches[&mid].clone();
        if !players.iter().all(|p| t(&m["rematch"][p.as_str()])) { return Ok(()); }
        if m["mode"] != "tournament" && players.iter().any(|p| self.tn_busy(p).is_some()) { self.rematch_off(&mid, "busy", None); return Ok(()); }
        let (ra, rb) = (&m["rematch"][players[0].as_str()], &m["rematch"][players[1].as_str()]);
        if ra["kind"] != rb["kind"] || serde_json::to_string(&ra["setup"]).unwrap() != serde_json::to_string(&rb["setup"]).unwrap() {
            self.rematch_off(&mid, "mismatch", None);
            return Ok(());
        }
        let busy = players.iter().any(|p| !self.online.contains_key(p) || self.in_active_match(p).is_some()
            || self.queues.casual.iter().chain(self.queues.ranked.iter()).any(|e| e["playerId"].as_str() == Some(p)));
        if busy { self.rematch_off(&mid, "busy", None); return Ok(()); }
        for p in &players { self.leave_queue(p); }
        let id = uid(8);
        let now = self.now;
        let picks = if ra["setup"]["picks"].is_null() { m["picks"].clone() } else { ra["setup"]["picks"].clone() };
        let stage = if ra["setup"]["stage"].is_null() { m["stage"].clone() } else { ra["setup"]["stage"].clone() };
        let mut n = json!({
            "id": id, "mode": m["mode"], "lobbyId": null, "players": players, "round": num(numf(&m["round"], 0.0) + 1.0), "from": m["id"],
            "phase": "playing", "deadline": num(now), "playDeadline": num(now + MATCH_MAX_MS), "hover": {}, "picks": picks,
            "keys": m["keys"], "endpoints": {}, "reports": {}, "ready": {}, "seed": seed32(), "stage": stage, "kind": ra["kind"],
            "ladder": opt(m.get("ladder")), "owned": opt(m.get("owned")),
            "creations": opt(m.get("creations")), "thumbs": opt(m.get("thumbs")), "allowCreations": opt(m.get("allowCreations")),
        });
        if t(&m["tournamentId"]) { n["tournamentId"] = m["tournamentId"].clone(); n["setId"] = opt(m.get("setId")); }
        let n = strip(n);
        self.matches.insert(id.clone(), n.clone());
        {
            let mm = self.matches.get_mut(&mid).unwrap();
            mm["next"] = json!(id);
            mm["rematchDeadline"] = json!(0);
        }
        if t(&n["tournamentId"]) { self.tn_set_match(&js_string(&n["tournamentId"]), &n["setId"], &id); }
        for pid in &players { let v = self.rematched_msg(Some(&n), &m, pid); self.to_player(pid, v); }
        if t(&n["tournamentId"]) { self.tn_spec_start(&id, None); }
        self.broadcast_stats();
        Ok(())
    }

    /// everything a launcher needs to start its bridge for the new match (same fields as match.start)
    fn rematched_msg(&self, n: Option<&Value>, m: &Value, pid: &str) -> Value {
        // JS would throw on a missing `n` (TypeError -> 'server' error); never happens while m.next exists.
        let Some(n) = n else { panic!("rematch target gone") };
        let players = strs(&n["players"]);
        let views: Vec<Value> = players.iter().enumerate().map(|(j, p)| {
            let mut v = self.member_view_on(Some(p), match_ladder(n));
            v["side"] = json!(j + 1);
            v["char"] = opt(n["picks"].get(p.as_str()));
            if let Some(c) = creation_view(n, p, true) { v["creation"] = c; }
            v
        }).collect();
        let side = players.iter().position(|x| x == pid).map(|i| i as i64 + 1).unwrap_or(0);
        json!({ "t": "match.rematched", "matchId": n["id"], "from": m["id"], "round": opt(n.get("round")), "mode": n["mode"], "ladder": opt(n.get("ladder")),
            "kind": if n["kind"].is_null() { json!("same") } else { n["kind"].clone() },
            "rated": n["mode"] != "ranked" || numf(&n["round"], f64::NAN) < RANKED_RATED_ROUNDS,
            "side": side, "seed": n["seed"], "stage": n["stage"], "key": opt(n["keys"].get(pid)), "udp": true, "players": views })
    }

    pub(crate) fn on_match_rematch_cancel(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = self.matches[&mid].clone();
        if m["phase"] != "done" || t(&m["rematchOff"]) { return Ok(()); }
        if t(&m["next"]) {
            let nid = js_string(&m["next"]);
            if let Some(n) = self.matches.get(&nid) {
                let no_reports = n["reports"].as_object().map(|o| o.is_empty()).unwrap_or(true);
                if n["phase"] == "playing" && no_reports && self.now - numf(&n["deadline"], f64::NAN) < REMATCH_VOID_MS {
                    self.finish_match(&nid, None, "no_contest");
                }
            }
            return Ok(());
        }
        self.rematch_off(&mid, "left", Some(&me));
        Ok(())
    }

    pub(crate) fn rematch_off(&mut self, mid: &str, reason: &str, by: Option<&str>) {
        let Some(mm) = self.matches.get_mut(mid) else { return };
        mm["rematchOff"] = json!(reason);
        mm["rematchDeadline"] = json!(0);
        let m = mm.clone();
        for pid in strs(&m["players"]) {
            if Some(pid.as_str()) != by { self.to_player(&pid, json!({ "t": "match.rematch_off", "matchId": mid, "reason": reason })); }
        }
        if t(&m["tournamentId"]) && !t(&m["next"]) { self.tn_recall(mid); }
    }

    pub(crate) fn abort_match(&mut self, mid: &str, reason: &str, leaver: Option<&str>) {
        let Some(m) = self.matches.get(mid).cloned() else { return };
        let by = leaver.map(|l| format!(" by {}", self.name(l))).unwrap_or_default();
        self.log(format!("match {} ({}) aborted: {}{} in phase {}", mid, js_string(&m["mode"]), reason, by, js_string(&m["phase"])));
        if let Some(l) = leaver {
            if m["phase"] == "playing" && (m["mode"] == "tournament" || m["mode"] == "ranked") {
                let w = other(&m["players"], l);
                self.finish_match(mid, w.as_deref(), "forfeit");
                if m["mode"] == "tournament" {
                    let m2 = &self.matches[mid];
                    if t(&m2["rematchDeadline"]) && !t(&m2["next"]) { self.rematch_off(mid, "left", Some(l)); }
                }
                return;
            }
        }
        self.matches.get_mut(mid).unwrap()["phase"] = json!("done");
        for pid in strs(&m["players"]) { self.to_player(&pid, json!({ "t": "match.aborted", "matchId": mid, "reason": reason })); }
        if t(&m["tournamentId"]) { self.tn_recall(mid); }
        self.release_lobby(mid, None);
        self.broadcast_stats();
    }

    fn release_lobby(&mut self, mid: &str, winner: Option<&str>) {
        let m = &self.matches[mid];
        let Some(lid) = m["lobbyId"].as_str().filter(|s| !s.is_empty()).map(String::from) else { return };
        let players = strs(&m["players"]);
        if !self.lobbies.contains_key(&lid) { return; }
        self.lobbies.get_mut(&lid).unwrap()["matchId"] = Value::Null;
        if let Some(w) = winner {
            let loser = players.iter().find(|p| *p != w).cloned().unwrap_or_default();
            let text = format!("{} defeats {}!", self.uname_str(w), self.uname_str(&loser));
            self.system_chat(&lid, text);
            let l = self.lobbies.get_mut(&lid).unwrap();
            if incl_s(&l["members"], w) { l["queue"].as_array_mut().unwrap().insert(0, json!(w)); }
            if incl_s(&l["members"], &loser) { l["queue"].as_array_mut().unwrap().push(json!(loser)); }
        }
        let now = self.now;
        self.lobbies.get_mut(&lid).unwrap()["nextMatchAt"] = num(now + ROTATE_DELAY_MS);
        self.push_lobby(&lid);
    }

    pub(crate) fn tick_matches(&mut self, now: f64) {
        let lids: Vec<String> = self.lobbies.keys().cloned().collect();
        for lid in lids {
            let Some(l) = self.lobbies.get_mut(&lid) else { continue };
            if t(&l["nextMatchAt"]) && now >= numf(&l["nextMatchAt"], f64::NAN) { l["nextMatchAt"] = json!(0); self.try_lobby_match(&lid); }
        }
        let mids: Vec<String> = self.matches.keys().cloned().collect();
        for mid in mids {
            let Some(m) = self.matches.get(&mid) else { continue };
            let phase = js_string(&m["phase"]);
            let dl = |k: &str| t(&m[k]) && now >= numf(&m[k], f64::NAN);
            if phase == "select" {
                if now >= numf(&m["deadline"], f64::NAN) { self.to_connect(&mid); } else { self.push_select(&mid); }
            } else if phase == "connecting" && now >= numf(&m["deadline"], f64::NAN) {
                self.abort_match(&mid, "connect_timeout", None);
            } else if phase == "playing" && dl("lostDeadline") {
                // one side says the link is lost, the other said nothing. The silent player is still connected to
                // the lobby (a dropped lobby connection forfeits at once, go_offline), so the claim stands alone:
                // no contest, never a forfeit win on one player's word (findings O2, decided 2026-12-05).
                let reporter = m["lost"].as_object().and_then(|o| o.keys().next().cloned());
                let accused = reporter.as_deref().and_then(|r| other(&m["players"], r));
                let accused_gone = accused.as_deref().map(|p| !self.online.contains_key(p)).unwrap_or(false);
                if m["mode"] == "ranked" && accused_gone { self.finish_match(&mid, reporter.as_deref(), "forfeit"); } else { self.finish_match(&mid, None, "no_contest"); }
            } else if phase == "playing" && (dl("reportDeadline") || dl("playDeadline")) {
                self.finish_match(&mid, None, "no_contest");
            }
            let Some(m) = self.matches.get(&mid) else { continue };
            if m["phase"] == "done" && t(&m["rematchDeadline"]) && now >= numf(&m["rematchDeadline"], f64::NAN) { self.rematch_off(&mid, "timeout", None); }
            let m = &self.matches[&mid];
            if m["phase"] == "done" && now - numf(&m["deadline"], f64::NAN).max(numf(&m["finishedAt"], 0.0)) > 10.0 * 60_000.0 {
                if t(&m["rematchDeadline"]) && !t(&m["next"]) && !t(&m["rematchOff"]) { self.rematch_off(&mid, "timeout", None); }
                self.matches.shift_remove(&mid);
                self.input_pend.remove(&mid);
            }
        }
    }
}

/// `oth`'s endpoint as sent to `me`: its LAN address (`local`, as the client sent it) only when both are behind the same
/// public address, where it helps; else the opponent could make `me` punch any address it names (findings PA-11).
fn peer_view(eps: &Value, me: &str, oth: &str) -> Value {
    let mut e = eps[oth].clone();
    if e["address"] != eps[me]["address"] { e["local"] = Value::Null; }
    e
}
