// SPDX-License-Identifier: MIT
//! Tournament messages and calls, plus the spectator input relay (port of tournament-hub.js). Bracket rules live in
//! crate::tournament; a tournament is stored as its JSON value (bracket + `hub`: watchers, chat, calls, doneAt, watchSet).
use super::util::*;
use super::*;
use crate::js::num;
use crate::tournament::{create_tournament, Tournament, TournamentError};
use super::tn_roles::*;

pub const TN_CALL_MS: f64 = 120_000.0;
pub const TN_RECONNECT_MS: f64 = 120_000.0;
const TN_KEEP_DONE_MS: f64 = 30.0 * 60_000.0;
const TN_CHAT_KEEP: usize = 50;
const SP_CHUNK: usize = 120;
const SP_PEND_MAX: usize = 4000;
pub(crate) const SP_LATE_FRAMES: usize = 600;
/// most frames kept per spectated game: a 30-minute game (MATCH_MAX_MS) is about 108,000 (findings PA-2)
const SP_LOG_MAX: usize = 120_000;
/// frames a spectator subscription may be sent per second, and at once. An sp.sub comes over UDP, whose source
/// address can be forged: without a budget one small packet sent a whole game's log to that address (PA-1).
const SP_SUB_RATE: f64 = 600.0;
const SP_SUB_BURST: f64 = 600.0;
/// the first ORGANIZER_LIVE options work (tournament roles); the rest are still to come
pub const ORGANIZER_LIVE: usize = 4;
pub const ORGANIZER_OPTIONS: [&str; 7] = ["Manual seeding", "Kick player", "Edit result", "Private / invite only", "Custom rules",
    "Rated tournament", "Multi-day tournament"];

fn entrant_ids(tv: &Value) -> Vec<String> { arr(&tv["entrants"]).iter().filter_map(|e| e["id"].as_str().map(String::from)).collect() }
pub(crate) fn set_v<'a>(tv: &'a Value, sid: &str) -> Option<&'a Value> { arr(&tv["sets"]).iter().find(|s| s["id"].as_str() == Some(sid)) }
/// setOf: the running or called set a player is in.
fn set_of(tv: &Value, pid: &str) -> Option<Value> {
    arr(&tv["sets"]).iter().find(|s| (s["state"] == "called" || s["state"] == "playing") && (s["a"].as_str() == Some(pid) || s["b"].as_str() == Some(pid))).cloned()
}

impl Hub {
    /// Runs a bracket operation on a stored tournament (typed round trip; hub-only fields ride along in `extra`).
    pub(crate) fn bracket<R>(&mut self, tid: &str, f: impl FnOnce(&mut Tournament) -> Result<R, TournamentError>) -> Result<R, HubErr> {
        use serde::Deserialize;
        let tv = self.tournaments.get(tid).ok_or_else(|| terr("no_tournament", "No such tournament."))?;
        let mut tt = Tournament::deserialize(tv).map_err(|e| terr("server", &e.to_string()))?;
        let (sets, entrants, seeds) = (tt.sets.clone(), tt.entrants.clone(), tt.seeds.clone());
        let r = f(&mut tt);
        let tv = self.tournaments.get_mut(tid).unwrap();
        tt.write_back(tv, &sets, &entrants, &seeds);
        // debug builds: the changed-sets-only write equals writing the whole tournament
        #[cfg(debug_assertions)]
        { let whole = tt.to_json(); assert_eq!(self.tournaments[tid], whole, "write_back missed a change"); }
        Ok(r?)
    }

    pub(crate) fn tn(&self, id: &Value) -> Result<String, HubErr> {
        match id.as_str() { Some(s) if self.tournaments.contains_key(s) => Ok(s.to_string()), _ => Err(terr("no_tournament", "No such tournament.")) }
    }

    /// still in a running tournament (not eliminated): can't queue or play elsewhere
    pub(crate) fn tn_busy(&self, pid: &str) -> Option<String> {
        for (id, tv) in &self.tournaments {
            if tv["state"] != "running" || !is_entrant(tv, pid) || is_dq(tv, pid) { continue; }   // disqualified / dropped out: free
            let losses = arr(&tv["sets"]).iter().filter(|s| s["state"] == "done" && s["loser"].as_str() == Some(pid)).count();
            if losses < 2 { return Some(id.clone()); }
        }
        None
    }

    fn tn_open_for(&self, pid: &str) -> Option<String> {
        self.tournaments.iter().find(|(_, tv)| tv["state"] == "open" && is_entrant(tv, pid)).map(|(id, _)| id.clone())
    }

    pub(crate) fn tn_view(&self, tv: &Value) -> Value {
        let mut names = serde_json::Map::new();
        for id in entrant_ids(tv) { names.insert(id.clone(), json!(self.name(&id))); }
        let host = js_string(&tv["hostId"]);
        names.insert(host.clone(), json!(self.name(&host)));
        for (_, key, _) in ROLES { for p in strs(&tv["roles"][key]) { names.insert(p.clone(), json!(self.name(&p))); } }
        let mut bracket = tv.as_object().cloned().unwrap_or_default();
        let hub = bracket.shift_remove("hub").unwrap_or(Value::Null);
        let mut calls = serde_json::Map::new();
        let now = if t(&tv["paused"]) { numf(&hub["pausedAt"], self.now) } else { self.now };   // paused: the clock stands
        if let Some(cs) = hub["calls"].as_object() {
            for (sid, c) in cs {
                let left = ((numf(&c["deadline"], f64::NAN) - now) / 1000.0).ceil().max(0.0);
                let ready: Vec<Value> = c["ready"].as_object().map(|o| o.keys().map(|k| json!(k)).collect()).unwrap_or_default();
                calls.insert(sid.clone(), json!({ "secondsLeft": num(left), "ready": ready }));
            }
        }
        let mut v = Value::Object(bracket);
        v["names"] = Value::Object(names);
        v["chat"] = hub["chat"].clone();
        v["watchers"] = json!(arr(&hub["watchers"]).len());
        v["calls"] = Value::Object(calls);
        v["organizer"] = Value::Array(ORGANIZER_OPTIONS.iter().enumerate()
            .map(|(i, n)| json!({ "name": n, "status": if i < ORGANIZER_LIVE { "Ready" } else { "In development" } })).collect());
        v
    }

    /// Sends the tournament's change to everyone in it. A big one (more than BIG_TN_AUDIENCE people) goes out at most
    /// every TN_PUSH_MS: changes in between wait and go together (flush_tournaments, after each message and tick).
    pub(crate) fn tn_push(&mut self, tid: &str) {
        let big = self.tournaments.get(tid).is_some_and(|tv| self.tn_audience(tv).len() > super::tn_scale::BIG_TN_AUDIENCE);
        let last = self.tn_last_push.get(tid).copied().unwrap_or(f64::NEG_INFINITY);
        if big && self.now - last < super::tn_scale::TN_PUSH_MS { self.tn_dirty.insert(tid.to_string()); return; }
        self.tn_dirty.remove(tid);
        self.tn_last_push.insert(tid.to_string(), self.now);
        self.tn_push_scaled(tid);
    }

    /// Big tournaments with a change waiting whose last push is TN_PUSH_MS old: pushed now.
    pub(crate) fn flush_tournaments(&mut self) {
        if self.tn_dirty.is_empty() { return; }
        let now = self.now;
        let due: Vec<String> = self.tn_dirty.iter()
            .filter(|t| now - self.tn_last_push.get(*t).copied().unwrap_or(f64::NEG_INFINITY) >= super::tn_scale::TN_PUSH_MS).cloned().collect();
        for tid in due {
            self.tn_dirty.remove(&tid);
            if !self.tournaments.contains_key(&tid) { continue; }
            self.tn_last_push.insert(tid.clone(), now);
            self.tn_push_scaled(&tid);
        }
    }

    /// The tournament's state to one connection only (a request that changed nothing).
    pub(crate) fn tn_send_state(&mut self, cid: u64, tid: &str) {
        let pid = self.me(cid);
        if let Some(msg) = self.tn_full_for(tid, &pid) { self.send(cid, msg); }
    }

    fn tn_call_msg(&self, tv: &Value, s: &Value, pid: &str) -> Value {
        let c = &tv["hub"]["calls"][s["id"].as_str().unwrap_or("")];
        let opp = if s["a"].as_str() == Some(pid) { s["b"].as_str() } else { s["a"].as_str() };
        let left = ((numf(&c["deadline"], f64::NAN) - self.now) / 1000.0).ceil().max(0.0);
        json!({ "t": "tn.call", "id": tv["id"], "setId": s["id"], "bestOf": s["bestOf"], "wins": s["wins"],
            "opponent": self.member_view(opp), "secondsLeft": num(left) })
    }

    pub(crate) fn tn_call(&mut self, tid: &str, set_ids: &[String], ms: f64) {
        let now = self.now;
        for sid in set_ids {
            let Some(tv) = self.tournaments.get_mut(tid) else { return };
            let Some(s) = tv["sets"].as_array_mut().and_then(|a| a.iter_mut().find(|s| s["id"].as_str() == Some(sid))) else { continue };
            if s["state"] == "done" { continue; }
            s["state"] = json!("called");
            s["matchId"] = Value::Null;
            let (a, b) = (s["a"].clone(), s["b"].clone());
            tv["hub"]["calls"][sid.as_str()] = json!({ "deadline": num(now + ms), "ready": {} });
            // only what the call message needs (a whole 500-player tournament per set made the start slow)
            let tv = &self.tournaments[tid];
            let s = set_v(tv, sid).cloned().unwrap();
            let tv = json!({ "id": tv["id"], "hub": { "calls": { sid.as_str(): tv["hub"]["calls"][sid.as_str()].clone() } } });
            for pid in [a, b] {
                let p = js_string(&pid);
                let msg = self.tn_call_msg(&tv, &s, &p);
                self.to_player(&p, msg);
            }
        }
    }

    pub(crate) fn tn_after(&mut self, tid: &str, ready: Vec<String>) {
        let now = self.now;
        if let Some(tv) = self.tournaments.get_mut(tid) {
            if tv["state"] == "done" { tv["hub"]["doneAt"] = num(now); tv["hub"]["calls"] = json!({}); }
        }
        self.tn_call(tid, &ready, TN_CALL_MS);
        self.tn_push(tid);
    }

    /// a player logged in again: the bracket and any call waiting for them
    pub(crate) fn tn_resend(&mut self, pid: &str) {
        let ids: Vec<String> = self.tournaments.keys().cloned().collect();
        for id in ids {
            let tv = self.tournaments[&id].clone();
            if tv["state"] == "done" || !self.tn_member(&tv, pid) { continue; }
            if let Some(msg) = self.tn_full_for(&id, pid) { self.to_player(pid, msg); }
            if let Some(s) = set_of(&tv, pid) {
                if tv["hub"]["calls"].get(s["id"].as_str().unwrap_or("")).is_some() {
                    let msg = self.tn_call_msg(&tv, &s, pid);
                    self.to_player(pid, msg);
                }
            }
        }
    }

    // ---------- messages ----------
    pub(crate) fn on_tn_list(&mut self, cid: u64) {
        let now = self.now;
        let pid = self.me(cid);
        let items: Vec<Value> = self.tournaments.values()
            .filter(|tv| tv["state"] != "done" || now - numf(&tv["hub"]["doneAt"], f64::NAN) < TN_KEEP_DONE_MS)
            .filter(|tv| !t(&tv["private"]) || self.tn_member(tv, &pid))
            .map(|tv| json!({ "id": tv["id"], "name": tv["name"], "host": self.name(&js_string(&tv["hostId"])),
                "count": arr(&tv["entrants"]).len(), "size": tv["size"], "state": tv["state"],
                "icon": if tv["size"].as_i64().unwrap_or(0) >= super::tn_scale::ICON_MIN_SIZE { tv["icon"].clone() } else { Value::Null } })).collect();
        self.send(cid, json!({ "t": "tn.list", "items": items }));
    }

    pub(crate) fn on_tn_create(&mut self, cid: u64, m: &Value) -> HR {
        let pid = self.me(cid);
        if self.tn_busy(&pid).is_some() || self.tn_open_for(&pid).is_some() { return Err(terr("busy", "You are already in a tournament.")); }
        let mut name = clean(m.get("name"), 32);
        if name.is_empty() { name = format!("{}'s tournament", self.name(&pid)); }
        let id = uid(6);
        let mut tt = create_tournament(json!(id), json!(name), json!(pid), m.get("size"));
        tt.extra.insert("hub".into(), json!({ "watchers": [], "chat": [], "calls": {}, "doneAt": 0 }));
        let mut tv = tt.to_json();
        tn_norm(&mut tv);
        tv["allowCreations"] = json!(m.get("allowCreations") == Some(&json!(true)));
        tv["private"] = json!(t(&m["private"]));
        self.tournaments.insert(id.clone(), tv);
        let rating = self.accounts.get(&pid).map(|p| crate::ladders::ladder_rating(p, "purist")).unwrap_or(0.0);
        self.bracket(&id, |t| t.join(&pid, rating))?;
        self.tn_push(&id);
        Ok(())
    }

    /// Who may change the tournament's settings: the host for now (the tournament-roles work adds Mods).
    fn can_organize(&self, tid: &str, pid: &str) -> bool { can_organize(&self.tournaments[tid], pid) }

    /// `tn.settings {id, allowCreations}`: before the start only.
    pub(crate) fn on_tn_settings(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        if !self.can_organize(&tid, &pid) { return Err(terr("not_host", "Only the host can change the tournament's settings.")); }
        if self.tournaments[&tid]["state"] != "open" { return Err(terr("closed", "This tournament has already started.")); }
        self.tournaments.get_mut(&tid).unwrap()["allowCreations"] = json!(m.get("allowCreations") == Some(&json!(true)));
        self.tn_push(&tid);
        Ok(())
    }

    pub(crate) fn on_tn_join(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        let other = self.tn_busy(&pid).or_else(|| self.tn_open_for(&pid));
        if other.is_some_and(|o| o != tid) { return Err(terr("busy", "You are already in a tournament.")); }
        if is_entrant(&self.tournaments[&tid], &pid) { self.tn_send_state(cid, &tid); return Ok(()); }   // nothing changes: no broadcast
        let tv = &self.tournaments[&tid];
        if is_kicked(tv, &pid) { return Err(terr("not_allowed", "You were removed from this tournament. Ask the organizer for a new code.")); }
        if !self.tn_may_enter(tv, &pid) { return Err(terr("private", "This tournament is invite only. Ask the organizer for a code.")); }
        if has_role(tv, "streams", &pid) || has_role(tv, "commentators", &pid) {
            return Err(terr("not_allowed", "A Stream or Commentator can't also play in the bracket."));
        }
        self.fanout_slow(cid)?;
        let rating = self.accounts.get(&pid).map(|p| crate::ladders::ladder_rating(p, "purist")).unwrap_or(0.0);
        self.bracket(&tid, |t| t.join(&pid, rating))?;
        self.tn_push(&tid);
        Ok(())
    }

    pub(crate) fn on_tn_leave(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        if is_entrant(&self.tournaments[&tid], &pid) { self.fanout_slow(cid)?; }
        if self.tournaments[&tid]["state"] == "running" && is_entrant(&self.tournaments[&tid], &pid) {
            // dropping out of a running cup: disqualified (sets forfeited), free for other modes, the bracket goes on
            if !is_dq(&self.tournaments[&tid], &pid) { self.tn_disqualify(&tid, &pid, &pid, "drop")?; }
            let tidv = self.tournaments[&tid]["id"].clone();
            self.to_player(&pid, json!({ "t": "tn.left", "id": tidv, "reason": "dropped" }));
            return Ok(());
        }
        self.bracket(&tid, |t| t.leave(&pid))?;
        let tidv = self.tournaments[&tid]["id"].clone();
        self.to_player(&pid, json!({ "t": "tn.left", "id": tidv }));
        let tv = self.tournaments.get_mut(&tid).unwrap();
        if arr(&tv["entrants"]).is_empty() { self.tournaments.shift_remove(&tid); return Ok(()); }
        if tv["hostId"].as_str() == Some(&pid) {
            // the first Mod takes over (and is a Mod no more), else the first entrant
            let first_mod = tv["roles"]["mods"].get(0).cloned();
            match first_mod {
                Some(p) => { tv["hostId"] = p.clone(); tv["roles"]["mods"].as_array_mut().unwrap().retain(|x| *x != p); }
                None => tv["hostId"] = tv["entrants"][0]["id"].clone(),
            }
        }
        self.tn_push(&tid);
        Ok(())
    }

    pub(crate) fn on_tn_checkin(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        let done = arr(&self.tournaments[&tid]["entrants"]).iter().any(|e| e["id"].as_str() == Some(&pid) && t(&e["checkedIn"]));
        if done { self.tn_send_state(cid, &tid); return Ok(()); }   // already checked in: no broadcast
        self.fanout_slow(cid)?;
        self.bracket(&tid, |t| t.check_in(&pid))?;
        self.tn_push(&tid);
        Ok(())
    }

    pub(crate) fn on_tn_start(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        if self.tournaments[&tid]["hostId"].as_str() != Some(&pid) { return Err(terr("not_host", "Only the host can start the tournament.")); }
        let before = entrant_ids(&self.tournaments[&tid]);
        let ready = self.bracket(&tid, |t| t.start())?;
        let tv = self.tournaments[&tid].clone();
        let after = entrant_ids(&tv);
        for p in &before { if !after.contains(p) { self.to_player(p, json!({ "t": "tn.dropped", "id": tv["id"], "reason": "not_checked_in" })); } }
        for e in &after { self.leave_queue(e); }
        let lids: Vec<String> = self.lobbies.keys().cloned().collect();
        for lid in lids {
            let l = self.lobbies.get_mut(&lid).unwrap();
            let q: Vec<Value> = arr(&l["queue"]).iter().filter(|p| !p.as_str().map(|p| after.iter().any(|e| e == p)).unwrap_or(false)).cloned().collect();
            if q.len() != arr(&l["queue"]).len() { l["queue"] = Value::Array(q); self.push_lobby(&lid); }
        }
        self.log(format!("tournament {} \"{}\" started with {} players", tid, js_string(&tv["name"]), after.len()));
        self.tn_after(&tid, ready);
        Ok(())
    }

    pub(crate) fn on_tn_ready(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        let tv = &self.tournaments[&tid];
        let s = set_of(tv, &pid);
        let has_call = s.as_ref().map(|s| tv["hub"]["calls"].get(s["id"].as_str().unwrap_or("")).is_some()).unwrap_or(false);
        if !has_call { return Err(terr("bad_phase", "You have no match call.")); }
        if t(&tv["paused"]) { return Err(terr("paused", "The tournament is paused. Wait for the organizer to resume it.")); }
        if self.in_active_match(&pid).is_some() { return Err(terr("busy", "Finish your current match first.")); }
        let s = s.unwrap();
        let sid = js_string(&s["id"]);
        let tv = self.tournaments.get_mut(&tid).unwrap();
        // a repeat changes nothing: it used to send the whole tournament to every entrant, staff member and watcher each
        // time, a flood that could drop players in other sets (a forfeit; security review 2026-12-21)
        if t(&tv["hub"]["calls"][sid.as_str()]["ready"][pid.as_str()]) { return Ok(()); }
        tv["hub"]["calls"][sid.as_str()]["ready"][pid.as_str()] = json!(true);
        let call = &tv["hub"]["calls"][sid.as_str()]["ready"];
        let (a, b) = (js_string(&s["a"]), js_string(&s["b"]));
        if !t(&call[a.as_str()]) || !t(&call[b.as_str()]) { self.tn_push(&tid); return Ok(()); }
        tv["hub"]["calls"].as_object_mut().unwrap().shift_remove(&sid);
        if let Some(sv) = tv["sets"].as_array_mut().unwrap().iter_mut().find(|x| x["id"].as_str() == Some(&sid)) { sv["state"] = json!("playing"); }
        let mt = self.start_match(vec![a, b], "tournament", None, Some(json!({ "tournamentId": tid, "setId": sid,
            "allowCreations": self.tournaments[&tid]["allowCreations"] == true })));
        let mid = js_string(&mt["id"]);
        self.tn_set_match(&tid, &json!(sid), &mid);
        self.tn_push(&tid);
        Ok(())
    }

    pub(crate) fn tn_set_match(&mut self, tid: &str, sid: &Value, mid: &str) {
        let Some(tv) = self.tournaments.get_mut(tid) else { return };
        if let Some(s) = tv["sets"].as_array_mut().and_then(|a| a.iter_mut().find(|x| x["id"] == *sid)) { s["matchId"] = json!(mid); }
    }

    pub(crate) fn on_tn_chat(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let text = clean(m.get("text"), 240);
        if text.is_empty() { return Ok(()); }
        if incl_s(&self.tournaments[&tid]["hub"]["muted"], &self.me(cid)) { return Err(terr("muted", "An organizer muted you in this tournament's chat.")); }
        self.chat_game(cid)?;
        self.chat_slow(cid)?;
        let pid = self.me(cid);
        self.tn_chat_slow(&tid, &pid)?;
        let tag = tag_of(&self.tournaments[&tid], &pid);
        let entry = json!({ "from": pid, "name": self.name(&pid), "text": text, "ts": num(self.now), "tag": tag });
        let chat = self.tournaments.get_mut(&tid).unwrap()["hub"]["chat"].as_array_mut().unwrap();
        chat.push(entry.clone());
        if chat.len() > TN_CHAT_KEEP { chat.remove(0); }
        // one line to everyone, not the whole tournament (spec: cheaper updates for many watchers)
        let tv = &self.tournaments[&tid];
        let msg = json!({ "t": "tn.line", "id": tv["id"], "line": entry });
        for p in self.tn_audience(tv) { self.to_player(&p, msg.clone()); }
        Ok(())
    }

    pub(crate) fn on_tn_watch(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        if !self.tn_may_enter(&self.tournaments[&tid], &pid) { return Err(terr("private", "This tournament is invite only. Ask the organizer for a code.")); }
        let set_id = m.get("setId").and_then(Value::as_str).map(String::from);
        self.tn_watch_pid(&tid, &pid, set_id);
        Ok(())
    }

    /// Makes a player a watcher of the tournament (of one set when given) and starts its in-game relay for them.
    pub(crate) fn tn_watch_pid(&mut self, tid: &str, pid: &str, set_id: Option<String>) {
        let tid = tid.to_string();
        let pid = pid.to_string();
        let tv = self.tournaments.get_mut(&tid).unwrap();
        if !incl_s(&tv["hub"]["watchers"], &pid) { tv["hub"]["watchers"].as_array_mut().unwrap().push(json!(pid)); }
        if tv["hub"].get("watchSet").map(Value::is_null).unwrap_or(true) { tv["hub"]["watchSet"] = json!({}); }
        match &set_id {
            Some(s) => tv["hub"]["watchSet"][pid.as_str()] = json!(s),
            None => { tv["hub"]["watchSet"].as_object_mut().unwrap().shift_remove(&pid); }
        }
        let tv = self.tournaments[&tid].clone();
        if let Some(msg) = self.tn_full_for(&tid, &pid) { self.to_player(&pid, msg); }
        let Some(sid) = set_id else { return };
        let Some(s) = set_v(&tv, &sid) else { return };
        let Some(mid) = s.get("matchId").and_then(Value::as_str).filter(|x| !x.is_empty()).map(String::from) else { return };
        let Some(mt) = self.matches.get(&mid) else { return };
        if mt["phase"] == "connecting" || mt["phase"] == "playing" {
            if arr(&mt["inputLog"]).len() > SP_LATE_FRAMES {
                let msg = json!({ "t": "sp.wait", "id": tv["id"], "setId": s["id"], "matchId": mt["id"] });
                self.to_player(&pid, msg);
            } else {
                self.tn_spec_start(&mid, Some(vec![pid]));
            }
        }
    }

    pub(crate) fn on_tn_unwatch(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        let tv = self.tournaments.get_mut(&tid).unwrap();
        tv["hub"]["watchers"] = Value::Array(arr(&tv["hub"]["watchers"]).iter().filter(|p| p.as_str() != Some(&pid)).cloned().collect());
        if let Some(ws) = tv["hub"].get_mut("watchSet").and_then(Value::as_object_mut) { ws.shift_remove(&pid); }
        Ok(())
    }

    // ---------- spectator input relay ----------
    pub(crate) fn tn_spec_start(&mut self, mid: &str, only: Option<Vec<String>>) {
        let Some(m) = self.matches.get(mid).cloned() else { return };
        let players: Vec<Value> = strs(&m["players"]).iter().enumerate().map(|(j, p)| {
            let mut v = self.member_view(Some(p));
            v["side"] = json!(j + 1);
            v["char"] = opt(m["picks"].get(p.as_str()));
            if let Some(c) = super::matches::creation_view(&m, p, true) { v["creation"] = c; }
            v
        }).collect();
        let mut root = m.clone();
        while let Some(f) = root["from"].as_str().and_then(|f| self.matches.get(f)) { root = f.clone(); }
        let series_id = root["id"].clone();
        {
            let mm = self.matches.get_mut(mid).unwrap();
            if mm.get("specKeys").map(Value::is_null).unwrap_or(true) { mm["specKeys"] = json!({}); }
        }
        let to = only.unwrap_or_else(|| self.tn_watchers(&m));
        for pid in to {
            let key = {
                let mm = self.matches.get_mut(mid).unwrap();
                if mm["specKeys"].get(&pid).map(Value::is_null).unwrap_or(true) { mm["specKeys"][pid.as_str()] = json!(uid(9)); }
                mm["specKeys"][pid.as_str()].clone()
            };
            self.to_player(&pid, json!({ "t": "sp.start", "matchId": m["id"], "mode": m["mode"], "key": key, "seed": m["seed"], "stage": m["stage"],
                "players": players, "setId": opt(m.get("setId")), "lobbyId": opt(m.get("lobbyId")), "set": opt(m.get("set")), "seriesId": series_id,
                "round": if m["round"].is_null() { json!(0) } else { m["round"].clone() },
                "kind": if m["kind"].is_null() { json!("same") } else { m["kind"].clone() } }));
        }
    }

    pub(crate) fn tn_spec_end(&mut self, mid: &str) {
        let Some(m) = self.matches.get(mid) else { return };
        let ks: Vec<String> = m["specKeys"].as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
        for pid in ks { self.to_player(&pid, json!({ "t": "sp.end", "matchId": mid })); }
    }

    pub(crate) fn sp_udp(&mut self, packet: &Value, endpoint: &Value) {
        let Some(mid) = packet.get("matchId").and_then(Value::as_str).map(String::from) else { return };
        let Some(m) = self.matches.get_mut(&mid) else { return };
        let pv = packet.get("playerId").cloned().unwrap_or_else(undef);
        let pkey = js_string(&pv);
        if packet["t"] == "sp.in" {
            if !incl(&m["players"], &pv) || m["keys"].get(&pkey).cloned().unwrap_or_else(undef) != *packet.get("key").unwrap_or(&undef()) { return; }
            if !t(&m["tournamentId"]) && !t(&m["lobbyId"]) { return; }   // only tournament and lobby games have spectators
            let (Some(inputs), true) = (packet["inputs"].as_array(), is_integer(&packet["from"]) && packet["from"].as_f64().unwrap() >= 0.0) else { return };
            let from = packet["from"].as_f64().unwrap() as i64;
            if m.get("inputLog").map(Value::is_null).unwrap_or(true) { m["inputLog"] = json!([]); }
            let pend = self.input_pend.entry(mid.clone()).or_default();
            let log = m["inputLog"].as_array_mut().unwrap();
            for (k, x) in inputs.iter().enumerate() {
                let f = from + k as i64;
                if f >= log.len() as i64 && f < SP_LOG_MAX as i64 && pend.len() < SP_PEND_MAX {
                    if let Some(xa) = x.as_array() {
                        let a = to_int32(xa.first().unwrap_or(&undef())) & 0xffff;
                        let b = to_int32(xa.get(1).unwrap_or(&undef())) & 0xffff;
                        pend.insert(f, json!([a, b]));
                    }
                }
            }
            while let Some(v) = pend.remove(&(log.len() as i64)) { log.push(v); }
            // a checksum is kept only for a frame near the log's end (not for any frame number a player names)
            let last = from + inputs.len() as i64 - 1;
            let near = last >= 0 && last < SP_LOG_MAX as i64 && last < (log.len() + SP_PEND_MAX) as i64;
            // hex only: launchers parse it as a number (a non-hex one ended spectators' launchers; review 2026-12-21)
            if let Some(sum) = packet["sum"].as_str().filter(|s| near && !s.is_empty() && s.len() <= 16 && s.bytes().all(|b| b.is_ascii_hexdigit())) {
                if m.get("inputSums").map(Value::is_null).unwrap_or(true) { m["inputSums"] = json!({}); }
                let k = (from + inputs.len() as i64 - 1).to_string();
                m["inputSums"][k.as_str()] = json!(sum);
            }
            self.sp_flush(&mid);
            return;
        }
        if packet["t"] == "sp.sub" {
            let ok = m["specKeys"].get(&pkey).map(t).unwrap_or(false) && m["specKeys"][pkey.as_str()] == *packet.get("key").unwrap_or(&undef());
            if !ok { return; }
            let log_len = arr(&m["inputLog"]).len();
            if m.get("specSubs").map(Value::is_null).unwrap_or(true) { m["specSubs"] = json!({}); }
            if m["specSubs"].get(&pkey).map(Value::is_null).unwrap_or(true) { m["specSubs"][pkey.as_str()] = json!({ "sent": 0 }); }
            let sub = &mut m["specSubs"][pkey.as_str()];
            sub["ep"] = json!({ "address": endpoint["address"], "port": endpoint["port"] });
            sub["au"] = json!(packet.get("au") == Some(&json!(true)));   // listens to the commentary (sp.au, tn_voice.rs)
            if is_integer(&packet["have"]) && packet["have"].as_f64().unwrap() >= 0.0 {
                sub["sent"] = json!((packet["have"].as_f64().unwrap() as usize).min(log_len));
            }
            self.sp_flush(&mid);
        }
    }

    fn sp_flush(&mut self, mid: &str) {
        let now = self.now;
        let Some(m) = self.matches.get_mut(mid) else { return };
        // the subscriptions are taken out for the loop so the log and sums can be read in place (no copy per packet)
        let Some(mut subs) = m.get_mut("specSubs").filter(|s| s.is_object()).map(std::mem::take) else { return };
        let empty = vec![];
        let log = m["inputLog"].as_array().unwrap_or(&empty);
        let sums = &m["inputSums"];
        let mut out = vec![];
        {
            for sub in subs.as_object_mut().unwrap().values_mut() {
                // send budget in frames (SP_SUB_RATE a second, at most SP_SUB_BURST): a chunk goes only when it fits
                let at = numf(&sub["at"], f64::NAN);
                let mut tok = if at.is_nan() { SP_SUB_BURST } else { (numf(&sub["tok"], 0.0) + (now - at).max(0.0) / 1000.0 * SP_SUB_RATE).min(SP_SUB_BURST) };
                sub["at"] = num(now);
                while t(&sub["ep"]) && (numf(&sub["sent"], 0.0) as usize) < log.len() {
                    let sent = numf(&sub["sent"], 0.0) as usize;
                    let end = log.len().min(sent + SP_CHUNK);
                    if tok < (end - sent) as f64 { break; }
                    tok -= (end - sent) as f64;
                    let sum = sums.get((end - 1).to_string()).cloned().unwrap_or(Value::Null);
                    out.push((sub["ep"].clone(), json!({ "t": "sp.in", "matchId": mid, "from": sent, "inputs": log[sent..end], "sum": sum })));
                    sub["sent"] = json!(end);
                }
                sub["tok"] = num(tok);
            }
        }
        m["specSubs"] = subs;
        for (ep, msg) in out { self.udp_send(ep, msg); }
    }

    /// A tournament game finished (winner None = it did not count). Returns true when the set is decided.
    pub(crate) fn tn_game_over(&mut self, mid: &str, winner: Option<&str>) -> bool {
        self.tn_spec_end(mid);
        let m = &self.matches[mid];
        let (tid, sid, mid_v) = (js_string(&m["tournamentId"]), m["setId"].clone(), m["id"].clone());
        let Some(tv) = self.tournaments.get(&tid) else { return true };
        let Some(s) = arr(&tv["sets"]).iter().find(|x| x["id"] == sid) else { return true };
        if s["state"] != "playing" || s.get("matchId") != Some(&mid_v) { return true; }
        let sid = js_string(&sid);
        let ready = match winner {
            Some(w) => self.bracket(&tid, |t| t.record_game(&sid, w)),
            None => self.bracket(&tid, |t| t.void_game(&sid)),
        }.unwrap_or_default();
        let done = set_v(&self.tournaments[&tid], &sid).map(|s| s["state"] == "done").unwrap_or(true);
        if !done && winner.is_none() { self.tn_call(&tid, &[sid.clone()], TN_CALL_MS); }
        self.tn_after(&tid, ready);
        set_v(&self.tournaments[&tid], &sid).map(|s| s["state"] == "done").unwrap_or(true)
    }

    /// The game of a running set ended without a game result (aborted, rematch fell through): call the set again.
    pub(crate) fn tn_recall(&mut self, mid: &str) {
        self.tn_spec_end(mid);
        let m = &self.matches[mid];
        let (tid, sid, mid_v) = (js_string(&m["tournamentId"]), m["setId"].clone(), m["id"].clone());
        let Some(tv) = self.tournaments.get(&tid) else { return };
        let Some(s) = arr(&tv["sets"]).iter().find(|x| x["id"] == sid) else { return };
        if s["state"] == "done" || s.get("matchId") != Some(&mid_v) { return; }
        let sid = js_string(&sid);
        self.tn_call(&tid, &[sid], TN_RECONNECT_MS);
        self.tn_push(&tid);
    }

    pub(crate) fn tn_watchers(&self, m: &Value) -> Vec<String> {
        if let Some(l) = m["lobbyId"].as_str().filter(|s| !s.is_empty()).and_then(|id| self.lobbies.get(id)) {
            return self.lobby_watchers_of(l, m);
        }
        let Some(tv) = m["tournamentId"].as_str().filter(|s| !s.is_empty()).and_then(|id| self.tournaments.get(id)) else { return vec![] };
        let players = &m["players"];
        strs(&tv["hub"]["watchers"]).into_iter()
            .filter(|p| !incl_s(players, p) && tv["hub"]["watchSet"].get(p.as_str()).cloned().unwrap_or_else(undef) == *m.get("setId").unwrap_or(&undef()))
            .collect()
    }

    pub(crate) fn tick_tournaments(&mut self, now: f64) {
        self.tn_cache_gc();
        let ids: Vec<String> = self.tournaments.keys().cloned().collect();
        for tid in ids {
            if self.tournaments.get(&tid).is_some_and(|tv| tv["state"] != "done") { self.tn_presence_tick(&tid); }
            let Some(tv) = self.tournaments.get(&tid) else { continue };
            if tv["state"] == "done" {
                if now - numf(&tv["hub"]["doneAt"], f64::NAN) > TN_KEEP_DONE_MS { self.tournaments.shift_remove(&tid); }
                continue;
            }
            if tv["state"] != "running" || t(&tv["paused"]) { continue; }
            let calls: Vec<(String, Value)> = tv["hub"]["calls"].as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
            for (sid, call) in calls {
                if now < numf(&call["deadline"], f64::NAN) { continue; }
                let tv = self.tournaments.get_mut(&tid).unwrap();
                if let Some(o) = tv["hub"]["calls"].as_object_mut() { o.shift_remove(&sid); }
                let Some(s) = set_v(tv, &sid).cloned() else { continue };
                if s["state"] == "done" { continue; }
                let (a, b) = (s["a"].as_str().map(String::from), s["b"].as_str().map(String::from));
                let ra = a.as_ref().map(|x| t(&call["ready"][x.as_str()])).unwrap_or(false);
                let rb = b.as_ref().map(|x| t(&call["ready"][x.as_str()])).unwrap_or(false);
                let loser = if ra { b.clone() } else if rb { a.clone() } else {
                    let tt = Tournament::from_json(tv.clone()).ok();
                    let hs = tt.as_ref().and_then(|t| t.higher_seed(a.as_deref(), b.as_deref()).map(String::from));
                    if hs == a { b.clone() } else { a.clone() }
                };
                let ln = loser.clone().unwrap_or_default();
                self.log(format!("tournament {}: set {} - {} did not answer the call", tid, sid, self.name(&ln)));
                let ready = self.bracket(&tid, |t| t.forfeit_set(&sid, &ln)).unwrap_or_default();
                self.tn_after(&tid, ready);
                if self.tournaments[&tid]["state"] == "done" { break; }
            }
        }
    }
}
