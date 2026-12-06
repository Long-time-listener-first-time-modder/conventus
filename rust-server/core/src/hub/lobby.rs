//! Lobbies, lobby chat, winner-stays rotation and direct challenges (hub.js "lobbies").
use super::util::*;
use super::*;

impl Hub {
    pub(crate) fn lobby_summary(&self, l: &Value) -> Value {
        let host = l["host"].as_str().unwrap_or("");
        json!({
            "id": l["id"], "name": l["name"], "host": { "id": l["host"], "username": self.username(host) },
            "players": arr(&l["members"]).len(), "maxPlayers": l["maxPlayers"], "locked": t(&l["password"]),
            "region": l["region"], "created": l["created"], "inMatch": t(&l["matchId"]),
        })
    }

    fn lobby_state(&self, l: &Value) -> Value {
        let mut s = self.lobby_summary(l);
        let host = &l["host"];
        let members: Vec<Value> = arr(&l["members"]).iter().map(|pid| {
            let mut v = self.member_view(pid.as_str());
            v["host"] = json!(pid == host);
            v
        }).collect();
        s["members"] = Value::Array(members);
        s["queue"] = l["queue"].clone();
        s["matchId"] = l["matchId"].clone();
        s
    }

    pub(crate) fn push_lobby(&mut self, lid: &str) {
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
        let max_players = 8f64.min(2f64.max(mp));
        let password = if t(m.get("password").unwrap_or(&Value::Null)) { json!(js_slice(&js_string(&m["password"]), 32)) } else { Value::Null };
        let mut region = clean(m.get("region"), 8);
        if region.is_empty() { region = "ANY".into(); }
        let id = uid(6);
        let l = json!({ "id": id, "name": name, "host": pid, "members": [pid], "maxPlayers": crate::js::num(max_players),
            "password": password, "region": region, "created": crate::js::num(self.now), "queue": [], "matchId": null, "chat": [] });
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
        if arr(&l["members"]).len() as f64 >= numf(&l["maxPlayers"], f64::NAN) { return Err(herr("lobby_full", "Lobby is full.")); }
        // the stored password is cut to 32 characters at create: cut the offered one the same way
        let offered = match m.get("password") { Some(Value::String(s)) => json!(js_slice(s, 32)), Some(v) => v.clone(), None => undef() };
        if t(&l["password"]) {   // one guess a second per connection (findings PA-7)
            let c = self.conns.get_mut(&cid).unwrap();
            if self.now - c.pw_guess < 1000.0 { return Err(herr("slow_down", "Wait a second before you try again.")); }
            if l["password"] != offered { c.pw_guess = self.now; return Err(herr("bad_password", "Wrong lobby password.")); }
        }
        self.fanout_slow(cid)?;
        if self.conns[&cid].lobby_id.is_some() { self.leave_lobby(cid); }
        self.leave_queue(&pid);
        let l = self.lobbies.get_mut(&lid).unwrap();
        l["members"].as_array_mut().unwrap().push(json!(pid));
        let chat = arr(&l["chat"]);
        let hist: Vec<Value> = chat[chat.len().saturating_sub(50)..].to_vec();
        self.conns.get_mut(&cid).unwrap().lobby_id = Some(lid.clone());
        self.send(cid, json!({ "t": "lobby.history", "chat": hist }));
        self.push_lobby(&lid);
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
        l["queue"] = Value::Array(arr(&l["queue"]).iter().filter(|x| **x != pv).cloned().collect());
        // challenges by or to the leaver end with their stay (an old notice must not start a match later)
        if let Some(ch) = l["challenges"].as_object_mut() { ch.retain(|k, v| Value::String(k.clone()) != pv && *v != pv); }
        if arr(&l["members"]).is_empty() { self.lobbies.shift_remove(&lid); self.broadcast_stats(); return; }
        if l["host"] == pv {
            l["host"] = l["members"][0].clone();
            let h = l["host"].as_str().unwrap_or("").to_string();
            let text = format!("{} is now the host.", self.uname_str(&h));
            self.system_chat(&lid, text);
        }
        let text = format!("{} left.", self.uname_str(pid.as_deref().unwrap_or("")));
        self.system_chat(&lid, text);
        self.push_lobby(&lid);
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
        self.chat_slow(cid)?;
        let now = self.now;
        let pid = self.me(cid);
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

    // Winner-stays rotation: players join the lobby's queue; the first two play.
    pub(crate) fn on_lobby_queue(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let pid = self.me(cid);
        let leave = m.get("join") == Some(&Value::Bool(false));
        self.fanout_slow(cid)?;
        if !leave && self.tn_busy(&pid).is_some() { return Err(herr("busy", "You are playing in a tournament.")); }
        let l = self.lobbies.get_mut(&lid).unwrap();
        if leave { l["queue"] = Value::Array(arr(&l["queue"]).iter().filter(|x| x.as_str() != Some(&pid)).cloned().collect()); }
        else if !incl_s(&l["queue"], &pid) { l["queue"].as_array_mut().unwrap().push(json!(pid)); }
        self.push_lobby(&lid);
        self.try_lobby_match(&lid);
        Ok(())
    }

    pub(crate) fn on_lobby_challenge(&mut self, cid: u64, m: &Value) -> HR {
        let lid = self.my_lobby(cid)?;
        let pid = self.me(cid);
        let target = m.get("playerId").cloned().unwrap_or_else(undef);
        let l = &self.lobbies[&lid];
        if !incl(&l["members"], &target) || target.as_str() == Some(&pid) { return Err(herr("bad_target", "Player is not here.")); }
        if t(&l["matchId"]) { return Err(herr("busy", "A match is already running in this lobby.")); }
        let tp = target.as_str().unwrap_or("").to_string();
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
        if t(&self.lobbies[&lid]["matchId"]) { return Err(herr("busy", "A match is already running in this lobby.")); }
        if [&tp, &pid].iter().any(|p| self.in_active_match(p).is_some() || self.tn_busy(p).is_some()) {
            return Err(herr("busy", "One of you is playing elsewhere."));
        }
        // both now play each other: their other open challenges end too
        self.lobbies.get_mut(&lid).unwrap()["challenges"].as_object_mut().unwrap().retain(|k, _| *k != tp && *k != pid);
        self.start_match(vec![tp, pid], "lobby", Some(&lid), None);
        Ok(())
    }

    pub(crate) fn try_lobby_match(&mut self, lid: &str) {
        let Some(l) = self.lobbies.get(lid) else { return };
        if t(&l["matchId"]) || arr(&l["queue"]).len() < 2 { return; }
        if t(&l["nextMatchAt"]) && self.now < numf(&l["nextMatchAt"], f64::NAN) { return; }
        let (a, b) = (l["queue"][0].as_str().unwrap_or("").to_string(), l["queue"][1].as_str().unwrap_or("").to_string());
        self.start_match(vec![a, b], "lobby", Some(lid), None);
    }
}
