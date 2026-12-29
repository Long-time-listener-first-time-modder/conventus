// SPDX-License-Identifier: MIT
//! Lobbies, lobby chat and challenges (hub.js "lobbies"). Members say whether they are looking to fight (lobby.looking);
//! anyone challenges someone who is, and any number of pairs play at once (a match is the two players' own link).
use super::util::*;
use super::*;

/// How long an invite to a lobby stays good, and how soon the same friend can be invited again.
const INVITE_OPEN_MS: f64 = 600_000.0;
const INVITE_AGAIN_MS: f64 = 20_000.0;

/// A lobby's set length: games to win (First to N), 1..5; anything else -> 1 (or the nearest bound).
pub(crate) fn first_to(v: Option<&Value>) -> f64 {
    let n = crate::js::to_number(v.unwrap_or(&Value::Null));
    if n.is_nan() { 1.0 } else { n.trunc().clamp(1.0, 5.0) }
}

impl Hub {
    pub(crate) fn lobby_summary(&self, l: &Value) -> Value {
        let host = l["host"].as_str().unwrap_or("");
        json!({
            "id": l["id"], "name": l["name"], "host": { "id": l["host"], "username": self.username(host) },
            "players": self.lobby_fighters(l, None), "spectators": self.lobby_watching(l).len(), "maxPlayers": l["maxPlayers"], "locked": t(&l["password"]),
            "region": l["region"], "created": l["created"], "inMatch": !arr(&l["matches"]).is_empty(),
        })
    }

    fn lobby_state(&self, l: &Value) -> Value {
        let mut s = self.lobby_summary(l);
        let host = &l["host"];
        let members: Vec<Value> = arr(&l["members"]).iter().map(|pid| {
            let mut v = self.member_view(pid.as_str());
            v["host"] = json!(pid == host);
            let n = pid.as_str().and_then(|p| l["net"].get(p));   // lobby.net: their ping to the lobby server, wired / Wi-Fi
            v["ping"] = n.map(|n| n["ping"].clone()).unwrap_or(Value::Null);
            v["ctype"] = n.map(|n| n["ctype"].clone()).unwrap_or(json!("unknown"));
            v["looking"] = json!(pid.as_str().map(|p| incl_s(&l["looking"], p)).unwrap_or(false));
            // the match they are in (its id), so the list can say "playing"
            v["playing"] = pid.as_str().and_then(|p| self.lobby_match_of(l, p)).map(Value::String).unwrap_or(Value::Null);
            v
        }).collect();
        s["members"] = Value::Array(members);
        let ms: Vec<Value> = strs(&l["matches"]).iter().filter_map(|id| self.matches.get(id)).map(|m| {
            json!({ "id": m["id"], "players": m["players"], "set": opt(m.get("set")), "phase": m["phase"] })
        }).collect();
        s["matchId"] = ms.first().map(|m| m["id"].clone()).unwrap_or(Value::Null);   // older launchers: one match
        s["matches"] = Value::Array(ms);
        s["queue"] = json!([]);
        s["firstTo"] = crate::js::num(numf(&l["firstTo"], 1.0));
        s["watching"] = json!(self.lobby_watching(l));
        s
    }

    /// The lobby match (id) this player is in, if any.
    pub(crate) fn lobby_match_of(&self, l: &Value, pid: &str) -> Option<String> {
        strs(&l["matches"]).into_iter().find(|id| self.matches.get(id).is_some_and(|m| incl_s(&m["players"], pid)))
    }

    /// Members who watch a pair's games in their own game (lobby.watch), still members.
    pub(crate) fn lobby_watching(&self, l: &Value) -> Vec<String> {
        l["watch"].as_object().map(|o| o.keys().filter(|p| incl_s(&l["members"], p)).cloned().collect()).unwrap_or_default()
    }

    /// Members who fight (not watching), leaving out `skip`.
    pub(crate) fn lobby_fighters(&self, l: &Value, skip: Option<&str>) -> usize {
        let w = self.lobby_watching(l);
        arr(&l["members"]).iter().filter_map(|x| x.as_str()).filter(|p| Some(*p) != skip && !w.iter().any(|q| q == p)).count()
    }

    /// Who watches this lobby match: members whose watched pair is its two players (they follow the pair's rematches).
    pub(crate) fn lobby_watchers_of(&self, l: &Value, m: &Value) -> Vec<String> {
        let mut pair = strs(&m["players"]); pair.sort();
        self.lobby_watching(l).into_iter().filter(|p| { let mut w = strs(&l["watch"][p.as_str()]); w.sort(); w == pair && !incl_s(&m["players"], p) }).collect()
    }

    /// lobby.looking {on}: looking to fight (others may challenge you) or just chatting (nobody can).
    pub(crate) fn on_lobby_looking(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let me = self.me(cid);
        let on = m.get("on").map(t).unwrap_or(true);
        self.fanout_slow(cid)?;   // each change is pushed to every member: a toggle flood must not flood them
        if on && self.tn_busy(&me).is_some() { return Err(herr("busy", "You are playing in a tournament.")); }
        let l = self.lobbies.get_mut(&lid).unwrap();
        if !l["looking"].is_array() { l["looking"] = json!([]); }
        let w = l["looking"].as_array_mut().unwrap();
        let had = w.iter().any(|x| x.as_str() == Some(&me));
        if had == on { return Ok(()); }
        w.retain(|x| x.as_str() != Some(&me));
        if on { w.push(json!(me)); }
        self.push_lobby(&lid);
        Ok(())
    }

    /// lobby.watch {on, matchId?}: watch a pair's games in your own game (that match at once, then their rematches).
    /// No matchId: the lobby's first match.
    pub(crate) fn on_lobby_watch(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        self.fanout_slow(cid)?;   // pushed to every member each time (security review 2026-12-21)
        let me = self.me(cid);
        let on = m.get("on").map(t).unwrap_or(true);
        let ids = strs(&self.lobbies[&lid]["matches"]);
        let mid = if !on { None } else {
            match m["matchId"].as_str() { Some(id) => ids.iter().find(|x| *x == id).cloned(), None => ids.first().cloned() }
        };
        if on && mid.is_none() { return Err(herr("no_match", "That match is over.")); }
        let pair = mid.as_ref().and_then(|id| self.matches.get(id)).map(|mt| mt["players"].clone());
        // a spectator who stops watching stays a spectator while the fighters' seats are full
        let seats_full = { let l = &self.lobbies[&lid]; self.lobby_fighters(l, Some(&me)) as f64 >= numf(&l["maxPlayers"], f64::NAN) };
        let was_spec = self.lobby_watching(&self.lobbies[&lid]).contains(&me);
        let l = self.lobbies.get_mut(&lid).unwrap();
        if !l["watch"].is_object() { l["watch"] = json!({}); }
        let w = l["watch"].as_object_mut().unwrap();
        w.shift_remove(&me);
        if let Some(p) = pair { w.insert(me.clone(), p); } else if was_spec && seats_full { w.insert(me.clone(), json!([])); }
        self.push_lobby(&lid);
        let Some(mid) = mid else { return Ok(()) };
        let Some(mt) = self.matches.get(&mid) else { return Ok(()) };
        if !on || incl_s(&mt["players"], &me) || !(mt["phase"] == "connecting" || mt["phase"] == "playing") { return Ok(()); }
        if arr(&mt["inputLog"]).len() > super::tourney::SP_LATE_FRAMES {
            let msg = json!({ "t": "sp.wait", "lobbyId": lid, "matchId": mid });
            self.to_player(&me, msg);
        } else {
            self.tn_spec_start(&mid, Some(vec![me]));
        }
        Ok(())
    }

    /// `lobby.net {ping, ctype}`: the member's round trip to the lobby server (ms) and wired / Wi-Fi, shown in the lobby.
    pub(crate) fn on_lobby_net(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let me = self.me(cid);
        let ping = m["ping"].as_f64().filter(|p| p.is_finite() && *p >= 0.0 && *p < 10_000.0).map(|p| json!(p.round() as u64)).unwrap_or(Value::Null);
        let ctype = match m["ctype"].as_str() { Some("wired") => "wired", Some("wifi") => "wifi", _ => "unknown" };
        let l = self.lobbies.get_mut(&lid).unwrap();
        if !l["net"].is_object() { l["net"] = json!({}); }
        let new = json!({ "ping": ping, "ctype": ctype });
        if l["net"][me.as_str()] == new { return Ok(()); }
        // pushed to every member: at most one change per member per LOBBY_NET_MIN_MS (the launcher sends one every 20 s);
        // alternating values used to flood the lobby (security review 2026-12-21)
        let now = self.now;
        if !l["netAt"].is_object() { l["netAt"] = json!({}); }
        if l["netAt"][me.as_str()].as_f64().map(|at| now - at < LOBBY_NET_MIN_MS).unwrap_or(false) { return Ok(()); }
        l["netAt"][me.as_str()] = json!(now);
        l["net"][me.as_str()] = new;
        self.push_lobby(&lid);
        Ok(())
    }

    /// The host's lobby settings: firstTo = games a player must win to take a set (1..5).
    pub(crate) fn on_lobby_settings(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let me = self.me(cid);
        if self.lobbies[&lid]["host"].as_str() != Some(&me) { return Err(herr("not_host", "Only the host can do that.")); }
        self.fanout_slow(cid)?;   // pushed to every member
        if m.get("firstTo").is_some() { self.lobbies.get_mut(&lid).unwrap()["firstTo"] = crate::js::num(first_to(m.get("firstTo"))); }
        self.push_lobby(&lid);
        Ok(())
    }

    /// The member list changed: small lobbies get it at once, big ones at the next flush (at most once a second).
    pub(crate) fn push_lobby(&mut self, lid: &str) {
        let Some(l) = self.lobbies.get(lid) else { return };
        if arr(&l["members"]).len() > BIG_LOBBY { self.lobby_push.entry(lid.to_string()).or_insert((false, f64::NEG_INFINITY)).0 = true; return; }
        self.push_lobby_now(lid);
    }

    /// Big lobbies whose list changed and whose last push is a second old: pushed now (after each message and each tick).
    pub(crate) fn flush_lobbies(&mut self) {
        let now = self.now;
        let due: Vec<String> = self.lobby_push.iter().filter(|(_, (d, at))| *d && now - at >= LOBBY_PUSH_MS).map(|(k, _)| k.clone()).collect();
        for lid in due { if self.lobbies.contains_key(&lid) { self.push_lobby_now(&lid); } else { self.lobby_push.remove(&lid); } }
    }

    fn push_lobby_now(&mut self, lid: &str) {
        self.lobby_push.insert(lid.to_string(), (false, self.now));
        let Some(l) = self.lobbies.get(lid) else { return };
        let state = json!({ "t": "lobby.state", "lobby": self.lobby_state(l) });
        for pid in strs(&l["members"]) { self.to_player(&pid, state.clone()); }
    }

    pub(crate) fn on_lobby_list(&mut self, cid: u64) {
        let mut ls: Vec<Value> = self.lobbies.values().map(|l| self.lobby_summary(l)).collect();
        ls.sort_by(|a, b| cmp_desc(numf(&a["created"], f64::NAN), numf(&b["created"], f64::NAN)));
        self.send(cid, json!({ "t": "lobby.list", "lobbies": ls }));
    }

    pub(crate) fn on_lobby_create(&mut self, cid: u64, m: &Value) {
        if self.conns[&cid].lobby_id.is_some() { self.leave_lobby(cid); }
        let pid = self.me(cid);
        self.leave_queue(&pid);
        let mut name = clean(m.get("name"), LOBBY_NAME_MAX);
        if name.is_empty() { name = format!("{}'s lobby", self.uname_str(&pid)); }
        let mp = crate::js::to_number(m.get("maxPlayers").unwrap_or(&Value::Null));
        let mp = if mp == 0.0 || mp.is_nan() { 8.0 } else { mp };
        let max_players = LOBBY_FIGHTERS_MAX.min(2f64.max(mp.floor()));
        let password = if t(m.get("password").unwrap_or(&Value::Null)) { json!(js_slice(&js_string(&m["password"]), 32)) } else { Value::Null };
        let mut region = clean(m.get("region"), 8);
        if region.is_empty() { region = "ANY".into(); }
        let id = uid(6);
        let l = json!({ "id": id, "name": name, "host": pid, "members": [pid], "maxPlayers": crate::js::num(max_players),
            "password": password, "region": region, "created": crate::js::num(self.now), "matches": [], "looking": [], "chat": [],
            "firstTo": crate::js::num(first_to(m.get("firstTo"))) });
        self.lobbies.insert(id.clone(), l);
        self.conns.get_mut(&cid).unwrap().lobby_id = Some(id.clone());
        self.push_lobby(&id);
        let text = format!("{} opened the lobby.", self.uname_str(&pid));
        self.system_chat(&id, text);
        self.broadcast_stats();
    }

    pub(crate) fn on_lobby_join(&mut self, cid: u64, m: &Value) -> HR {
        let pid = self.me(cid);
        let lid = m["lobbyId"].as_str().unwrap_or("\u{0}").to_string();
        let Some(l) = self.lobbies.get(&lid) else { return Err(herr("no_lobby", "That lobby no longer exists.")) };
        if incl_s(&l["members"], &pid) {   // already in: the state to this player only (findings PA-12)
            let state = json!({ "t": "lobby.state", "lobby": self.lobby_state(l) });
            self.send(cid, state);
            return Ok(());
        }
        // spectators don't take a fighter's seat; a spectator may join a lobby whose seats are full
        let spectate = m.get("spectate").map(t).unwrap_or(false);
        if arr(&l["members"]).len() >= LOBBY_MEMBERS_MAX { return Err(herr("lobby_full", "Lobby is full.")); }
        if !spectate && self.lobby_fighters(l, None) as f64 >= numf(&l["maxPlayers"], f64::NAN) { return Err(herr("lobby_full", "Lobby is full.")); }
        // the stored password is cut to 32 characters at create: cut the offered one the same way
        let offered = match m.get("password") { Some(Value::String(s)) => json!(js_slice(s, 32)), Some(v) => v.clone(), None => undef() };
        if t(&l["password"]) && !self.lobby_invited(l, &pid) {   // one guess a second per connection (findings PA-7)
            let c = self.conns.get_mut(&cid).unwrap();
            if self.now - c.pw_guess < 1000.0 { return Err(herr("slow_down", "Wait a second before you try again.")); }
            if l["password"] != offered { c.pw_guess = self.now; return Err(herr("bad_password", "Wrong lobby password.")); }
        }
        self.fanout_slow(cid)?;
        if self.conns[&cid].lobby_id.is_some() { self.leave_lobby(cid); }
        self.leave_queue(&pid);
        let l = self.lobbies.get_mut(&lid).unwrap();
        l["members"].as_array_mut().unwrap().push(json!(pid));
        if let Some(i) = l["invites"].as_object_mut() { i.shift_remove(&pid); }   // used once: a player the host removes needs a new one
        if spectate {   // a spectator watching no pair yet (lobby.watch picks one)
            if !l["watch"].is_object() { l["watch"] = json!({}); }
            l["watch"].as_object_mut().unwrap().insert(pid.clone(), json!([]));
        }
        if let Some(n) = l["net"].as_object_mut() { n.shift_remove(&pid); }   // measured again by the new join
        if let Some(n) = l["netAt"].as_object_mut() { n.shift_remove(&pid); }
        let chat = arr(&l["chat"]);
        let hist: Vec<Value> = chat[chat.len().saturating_sub(50)..].to_vec();
        self.conns.get_mut(&cid).unwrap().lobby_id = Some(lid.clone());
        self.send(cid, json!({ "t": "lobby.history", "chat": hist }));
        self.push_lobby(&lid);
        let l = &self.lobbies[&lid];
        if arr(&l["members"]).len() > BIG_LOBBY {   // big lobby: the joiner sees it at once, the others at the next flush; no join line
            let state = json!({ "t": "lobby.state", "lobby": self.lobby_state(l) });
            self.send(cid, state);
            return Ok(());
        }
        let text = format!("{} joined.", self.uname_str(&pid));
        self.system_chat(&lid, text);
        Ok(())
    }

    pub(crate) fn leave_lobby(&mut self, cid: u64) {
        let lid = self.conns.get_mut(&cid).and_then(|c| c.lobby_id.take());
        let Some(lid) = lid else { return };
        let pid = self.pid_of(cid);
        let Some(l) = self.lobbies.get_mut(&lid) else { return };
        let pv = pid.clone().map(Value::String).unwrap_or(Value::Null);
        l["members"] = Value::Array(arr(&l["members"]).iter().filter(|x| **x != pv).cloned().collect());
        l["looking"] = Value::Array(arr(&l["looking"]).iter().filter(|x| **x != pv).cloned().collect());
        if let (Some(w), Some(p)) = (l["watch"].as_object_mut(), pid.as_deref()) { w.shift_remove(p); }
        // challenges by or to the leaver end with their stay (an old notice must not start a match later)
        if let Some(ch) = l["challenges"].as_object_mut() { ch.retain(|k, v| Value::String(k.clone()) != pv && *v != pv); }
        if let Some(i) = l["invites"].as_object_mut() { i.retain(|_, v| v["from"] != pv); }
        if arr(&l["members"]).is_empty() { self.lobbies.shift_remove(&lid); self.broadcast_stats(); return; }
        if l["host"] == pv {
            l["host"] = l["members"][0].clone();
            let h = l["host"].as_str().unwrap_or("").to_string();
            let text = format!("{} is now the host.", self.uname_str(&h));
            self.system_chat(&lid, text);
        }
        let text = format!("{} left.", self.uname_str(pid.as_deref().unwrap_or("")));
        if self.lobbies.get(&lid).is_some_and(|l| arr(&l["members"]).len() < BIG_LOBBY) { self.system_chat(&lid, text); }   // big lobbies: no leave lines
        self.push_lobby(&lid);
    }

    /// An open invite lets this player in without the password (lobby.invite).
    fn lobby_invited(&self, l: &Value, pid: &str) -> bool {
        l["invites"].get(pid).is_some_and(|v| v["open"] == true && self.now - numf(&v["at"], f64::NEG_INFINITY) < INVITE_OPEN_MS)
    }

    /// lobby.invite {id}: asks an online friend into the lobby you are in.
    pub(crate) fn on_lobby_invite(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let me = self.me(cid);
        let to = m["id"].as_str().unwrap_or("").to_string();
        if !self.are_friends(&me, &to) { return Err(herr("not_friends", "You can only invite your friends.")); }
        let name = self.uname_str(&to);
        if !self.online.contains_key(&to) { return Err(herr("offline", &format!("{name} is offline."))); }
        let l = &self.lobbies[&lid];
        if incl_s(&l["members"], &to) { return Err(herr("already_here", &format!("{name} is already in this lobby."))); }
        if self.in_active_match(&to).is_some() || self.tn_busy(&to).is_some() { return Err(herr("busy", &format!("{name} is in a match."))); }
        let now = self.now;
        if l["invites"].get(&to).is_some_and(|v| now - numf(&v["at"], f64::NEG_INFINITY) < INVITE_AGAIN_MS) {
            return Err(herr("slow_down", &format!("{name} was just invited. Give them a moment.")));
        }
        self.challenge_slow(cid)?;
        let l = self.lobbies.get_mut(&lid).unwrap();
        if !l["invites"].is_object() { l["invites"] = json!({}); }
        let inv = l["invites"].as_object_mut().unwrap();
        inv.retain(|_, v| now - numf(&v["at"], f64::NEG_INFINITY) < INVITE_OPEN_MS);
        inv.insert(to.clone(), json!({ "from": me, "at": now, "open": true }));
        let l = &self.lobbies[&lid];
        let msg = json!({ "t": "lobby.invited", "from": self.member_view(Some(&me)),
            "lobby": { "id": l["id"], "name": l["name"], "players": self.lobby_fighters(l, None), "maxPlayers": l["maxPlayers"] } });
        self.to_player(&to, msg);
        self.send(cid, json!({ "t": "lobby.invite.sent", "player": { "id": to, "username": name } }));
        Ok(())
    }

    /// lobby.invite.decline {lobbyId}: closes the invite and tells who sent it. The time stays, so it is not sent again at once.
    pub(crate) fn on_lobby_invite_decline(&mut self, cid: u64, m: &Value) {
        let me = self.me(cid);
        let Some(l) = m["lobbyId"].as_str().and_then(|id| self.lobbies.get_mut(id)) else { return };
        let Some(v) = l["invites"].get_mut(&me).filter(|v| v["open"] == true) else { return };
        v["open"] = json!(false);
        let from = v["from"].as_str().unwrap_or("").to_string();
        let by = self.member_view(Some(&me));
        self.to_player(&from, json!({ "t": "lobby.invite.declined", "by": by }));
    }

    pub(crate) fn on_lobby_kick(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let me = self.me(cid);
        let l = &self.lobbies[&lid];
        if l["host"].as_str() != Some(&me) { return Err(herr("not_host", "Only the host can do that.")); }
        let target = m.get("playerId").cloned().unwrap_or_else(undef);
        if target.as_str() == Some(&me) || !incl(&l["members"], &target) { return Ok(()); }
        let tp = target.as_str().unwrap_or("");
        if let Some(kc) = self.online.get(tp).copied().filter(|k| self.conns.contains_key(k)) {
            self.leave_lobby(kc);
            self.send(kc, json!({ "t": "lobby.left", "reason": "Removed by host." }));
        }
        Ok(())
    }

    pub(crate) fn on_lobby_chat(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let text = clean(m.get("text"), CHAT_MAX);
        if text.is_empty() { return Ok(()); }
        let now = self.now;
        let pid = self.me(cid);
        // the lobby's own slow-down: a big lobby lets each person post once per SLOW_MODE_MS, and any lobby carries at
        // most LOBBY_CHAT_MAX_IN_WINDOW lines per LOBBY_CHAT_WINDOW_MS, so its chat stays readable
        let big = arr(&self.lobbies[&lid]["members"]).len() > BIG_LOBBY;
        if big && self.chat_last.get(&pid).is_some_and(|t| now - t < SLOW_MODE_MS) {
            return Err(herr("slow_mode", "Slow mode: one message every 4 seconds in big lobbies."));
        }
        let recent = self.lobby_chat.get(&lid).map(|v| v.iter().filter(|t| now - **t < LOBBY_CHAT_WINDOW_MS).count()).unwrap_or(0);
        if recent >= LOBBY_CHAT_MAX_IN_WINDOW { return Err(herr("chat_busy", "The chat is busy. Wait a moment and send it again.")); }
        self.chat_game(cid)?;
        self.chat_slow(cid)?;
        let times = self.lobby_chat.entry(lid.clone()).or_default();
        times.retain(|t| now - t < LOBBY_CHAT_WINDOW_MS);
        times.push(now);
        if big { self.chat_last.insert(pid.clone(), now); }
        let entry = json!({ "from": pid, "name": self.username(&pid), "text": text, "ts": crate::js::num(now) });
        self.add_chat(&lid, entry);
        Ok(())
    }

    pub(crate) fn system_chat(&mut self, lid: &str, text: String) {
        let entry = json!({ "from": null, "name": null, "text": text, "ts": crate::js::num(self.now), "system": true });
        self.add_chat(lid, entry);
    }

    fn add_chat(&mut self, lid: &str, entry: Value) {
        let Some(l) = self.lobbies.get_mut(lid) else { return };
        let chat = l["chat"].as_array_mut().unwrap();
        chat.push(strip(entry.clone()));
        if chat.len() > 200 { let n = chat.len() - 200; chat.drain(0..n); }
        let mut msg = json!({ "t": "lobby.chat" });
        for (k, v) in entry.as_object().unwrap() { msg[k] = v.clone(); }
        for pid in strs(&l["members"]) { self.to_player(&pid, msg.clone()); }
    }

    pub(crate) fn my_lobby(&self, cid: u64) -> Result<String, HubErr> {
        match self.conns[&cid].lobby_id.as_ref() {
            Some(id) if self.lobbies.contains_key(id) => Ok(id.clone()),
            _ => Err(herr("no_lobby", "You are not in a lobby.")),
        }
    }

    /// Older launchers' "Join queue" (lobby.queue {join}): the lobby has no queue now; it sets looking to fight.
    pub(crate) fn on_lobby_queue(&mut self, cid: u64, m: &Value) -> HR {
        let on = m.get("join") != Some(&Value::Bool(false));
        self.on_lobby_looking(cid, &json!({ "on": on }))
    }

    pub(crate) fn on_lobby_challenge(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let pid = self.me(cid);
        let target = m.get("playerId").cloned().unwrap_or_else(undef);
        let l = &self.lobbies[&lid];
        if !incl(&l["members"], &target) || target.as_str() == Some(&pid) { return Err(herr("bad_target", "Player is not here.")); }
        let tp = target.as_str().unwrap_or("").to_string();
        if !incl_s(&l["looking"], &tp) { return Err(herr("not_looking", &format!("{} is just chatting right now.", self.uname_str(&tp)))); }
        if self.in_active_match(&tp).is_some() { return Err(herr("busy", &format!("{} is in a match.", self.uname_str(&tp)))); }
        if self.in_active_match(&pid).is_some() { return Err(herr("busy", "Finish your match first.")); }
        self.challenge_slow(cid)?;
        // remembered so only the challenged player can accept, and only this challenge (lobby.answer)
        let l = self.lobbies.get_mut(&lid).unwrap();
        if !l["challenges"].is_object() { l["challenges"] = json!({}); }
        l["challenges"][pid.as_str()] = json!(tp);
        let mv = self.member_view(Some(&pid));
        self.to_player(&tp, json!({ "t": "lobby.challenged", "from": mv }));
        let text = format!("{} challenges {}!", self.uname_str(&pid), self.uname_str(&tp));
        self.system_chat(&lid, text);
        Ok(())
    }

    pub(crate) fn on_lobby_answer(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let pid = self.me(cid);
        let target = m.get("playerId").cloned().unwrap_or_else(undef);
        let tp = target.as_str().unwrap_or("").to_string();
        let l = self.lobbies.get_mut(&lid).unwrap();
        if !incl(&l["members"], &target) || l["challenges"].get(&tp).and_then(Value::as_str) != Some(pid.as_str()) {
            return Err(herr("bad_target", "That challenge is no longer open."));
        }
        if !t(m.get("accept").unwrap_or(&Value::Null)) {
            self.lobbies.get_mut(&lid).unwrap()["challenges"].as_object_mut().unwrap().shift_remove(&tp);
            let mv = self.member_view(Some(&pid));
            self.to_player(&tp, json!({ "t": "lobby.declined", "by": mv }));
            return Ok(());
        }
        if [&tp, &pid].iter().any(|p| self.in_active_match(p).is_some() || self.tn_busy(p).is_some()) {
            return Err(herr("busy", "One of you is playing elsewhere."));
        }
        // both now play each other: their other open challenges end too
        self.lobbies.get_mut(&lid).unwrap()["challenges"].as_object_mut().unwrap().retain(|k, _| *k != tp && *k != pid);
        self.start_match(vec![tp, pid], "lobby", Some(&lid), None);
        Ok(())
    }
}
