//! Tournament roles: Creator (`hostId`), Mods, Stream Techs, Streams, Commentators; who may do what, chat tags, the
//! per-recipient view (staff data only to staff). Spec: docs/superpowers/specs/2026-12-09-tournament-roles-design.md.
//! Public role data is top-level in the tournament JSON (`roles`, `private`, `paused`, `streamSet`, `dq`, `acting`);
//! staff-only data lives under `hub` (`log`, `invites`, `muted`, `pass`), which no view ever sends as is.
use super::util::*;
use super::*;
use crate::js::num;
use crate::tournament::Tournament;
use indexmap::IndexMap;
use std::path::PathBuf;

/// (role name in messages, key under `roles`, most per tournament)
pub const ROLES: [(&str, &str, usize); 4] = [("mod", "mods", 8), ("tech", "streamTechs", 4), ("stream", "streams", 4), ("commentator", "commentators", 8)];
pub const TN_LOG_KEEP: usize = 200;
/// the Creator gone this long (no connection): a connected Mod becomes acting Creator
pub const TN_ACTING_MS: f64 = 5.0 * 60_000.0;
/// invite code letters: A-Z without I and O, 2-9 (32 symbols; 8 of them = 40 bits)
const CODE_ABC: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_TRIES: usize = 5;
const CODE_WINDOW_MS: f64 = 60_000.0;
const CODE_LOCK_MS: f64 = 5.0 * 60_000.0;
const INVITES_KEEP: usize = 64;

/// A new invite code, CNV-XXXX-XXXX, from the operating system's random source.
fn new_code() -> String {
    use rand::RngCore;
    let mut b = [0u8; 8];
    rand::rngs::OsRng.fill_bytes(&mut b);
    let c: String = b.iter().map(|x| CODE_ABC[(*x & 31) as usize] as char).collect();
    format!("CNV-{}-{}", &c[..4], &c[4..])
}
/// What a player typed, as a code: letters and digits only, upper case, CNV- prefix and dashes put back.
fn norm_code(v: &Value) -> String {
    let mut c: String = v.as_str().unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect();
    if c.len() == 11 && c.starts_with("CNV") { c = c[3..].to_string(); }
    if c.len() != 8 { return String::new(); }
    format!("CNV-{}-{}", &c[..4], &c[4..])
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Act { NameMod, NameTech, NameCrew, Visibility, Staff, StreamPick }

pub(crate) fn terr(code: &'static str, m: &str) -> HubErr { HubErr { code: code.into(), message: m.into() } }

pub fn has_role(tv: &Value, key: &str, pid: &str) -> bool { incl_s(&tv["roles"][key], pid) }
pub fn is_creator(tv: &Value, pid: &str) -> bool { !pid.is_empty() && tv["hostId"].as_str() == Some(pid) }
pub fn is_acting(tv: &Value, pid: &str) -> bool { !pid.is_empty() && tv["acting"].as_str() == Some(pid) }
pub fn is_entrant(tv: &Value, pid: &str) -> bool { arr(&tv["entrants"]).iter().any(|e| e["id"].as_str() == Some(pid)) }
/// Disqualified by a Mod or dropped out (tv["dq"]).
pub fn is_dq(tv: &Value, pid: &str) -> bool { arr(&tv["dq"]).iter().any(|x| x.as_str() == Some(pid)) }

/// Creator, acting Creator or Mod: may use the Mod tools (and, later, switches such as allowCreations).
pub fn can_organize(tv: &Value, pid: &str) -> bool { is_creator(tv, pid) || is_acting(tv, pid) || has_role(tv, "mods", pid) }

pub fn can(tv: &Value, pid: &str, act: Act) -> bool {
    let boss = is_creator(tv, pid) || is_acting(tv, pid);
    match act {
        Act::NameMod => is_creator(tv, pid),
        Act::NameTech | Act::Visibility => boss,
        Act::NameCrew | Act::StreamPick => boss || has_role(tv, "streamTechs", pid),
        Act::Staff => can_organize(tv, pid),
    }
}

/// Every role a player holds here, highest first; "spectator" when none.
pub fn roles_of(tv: &Value, pid: &str) -> Vec<&'static str> {
    let mut r = vec![];
    if is_creator(tv, pid) { r.push("creator"); }
    if has_role(tv, "mods", pid) { r.push("mod"); }
    if has_role(tv, "streamTechs", pid) { r.push("tech"); }
    if has_role(tv, "streams", pid) { r.push("stream"); }
    if has_role(tv, "commentators", pid) { r.push("commentator"); }
    if is_entrant(tv, pid) { r.push("player"); }
    if r.is_empty() { r.push("spectator"); }
    r
}
pub fn tag_of(tv: &Value, pid: &str) -> &'static str { roles_of(tv, pid)[0] }

fn sees_crew(tv: &Value, pid: &str) -> bool { is_creator(tv, pid) || is_acting(tv, pid) || has_role(tv, "streamTechs", pid) }

/// Anyone with a role here (the Creator included).
fn role_holders(tv: &Value) -> Vec<String> {
    let mut v = vec![js_string(&tv["hostId"])];
    for (_, key, _) in ROLES { v.extend(strs(&tv["roles"][key])); }
    v
}

/// Fills the fields of this feature into a tournament (new, or loaded from an older backup).
pub fn tn_norm(tv: &mut Value) {
    if !tv["roles"].is_object() { tv["roles"] = json!({}); }
    for (_, key, _) in ROLES { if !tv["roles"][key].is_array() { tv["roles"][key] = json!([]); } }
    for k in ["private", "paused"] { if !tv[k].is_boolean() { tv[k] = json!(false); } }
    for k in ["streamSet", "acting", "voiceHost"] { if tv.get(k).is_none() { tv[k] = Value::Null; } }
    if !tv["dq"].is_array() { tv["dq"] = json!([]); }
    if !tv["streamChat"].is_array() { tv["streamChat"] = json!([]); }   // Streams whose in-game chat is on (default off)
    if !tv["hub"].is_object() { tv["hub"] = json!({ "watchers": [], "chat": [], "calls": {}, "doneAt": 0 }); }
    for k in ["log", "invites", "muted", "pass", "kicked"] { if !tv["hub"][k].is_array() { tv["hub"][k] = json!([]); } }
}

/// Kicked from this tournament (and not let back in since by a newer code).
pub fn is_kicked(tv: &Value, pid: &str) -> bool { arr(&tv["hub"]["kicked"]).iter().any(|k| k["id"].as_str() == Some(pid)) }

impl Hub {
    /// Everyone who gets this tournament's updates: Creator, entrants, role holders, watchers (each once).
    pub(crate) fn tn_audience(&self, tv: &Value) -> Vec<String> {
        let mut to: Vec<String> = vec![];
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        let ids = role_holders(tv).into_iter()
            .chain(arr(&tv["entrants"]).iter().filter_map(|e| e["id"].as_str().map(String::from)))
            .chain(strs(&tv["hub"]["watchers"]));
        for p in ids { if !p.is_empty() && seen.insert(p.clone()) { to.push(p); } }   // a set: 500 players stay cheap
        to
    }

    /// A player belongs to this tournament: Creator, entrant, role holder or watcher.
    pub(crate) fn tn_member(&self, tv: &Value, pid: &str) -> bool {
        !pid.is_empty() && (role_holders(tv).iter().any(|p| p == pid) || is_entrant(tv, pid) || incl_s(&tv["hub"]["watchers"], pid))
    }

    /// The tournament as one player may see it: staff data only for staff, crew data only for crew.
    pub(crate) fn tn_view_for(&self, tv: &Value, pid: &str) -> Value {
        let mut v = self.tn_view(tv);
        v["me"] = json!({ "roles": roles_of(tv, pid) });
        if can_organize(tv, pid) {
            v["staff"] = json!({ "log": tv["hub"]["log"], "invites": tv["hub"]["invites"], "muted": tv["hub"]["muted"] });
        }
        if sees_crew(tv, pid) { v["crew"] = json!({}); }
        v
    }

    pub(crate) fn tn_log(&mut self, tid: &str, by: &str, action: &str, target: Value, detail: Value) {
        let now = self.now;
        let Some(tv) = self.tournaments.get_mut(tid) else { return };
        let log = tv["hub"]["log"].as_array_mut().unwrap();
        log.push(json!({ "at": num(now), "by": by, "action": action, "target": target, "detail": detail }));
        if log.len() > TN_LOG_KEEP { log.remove(0); }
    }

    /// The tournament id of a staff message, after checking the sender may `act` there.
    pub(crate) fn tn_gate(&self, cid: u64, m: &Value, act: Act) -> Result<(String, String), HubErr> {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        if !can(&self.tournaments[&tid], &pid, act) { return Err(terr("not_allowed", "You don't have the role for that in this tournament.")); }
        Ok((tid, pid))
    }

    // tn.role {id, player, role, on}
    pub(crate) fn on_tn_role(&mut self, cid: u64, m: &Value) -> HR {
        let role = m["role"].as_str().unwrap_or("");
        let Some(&(_, key, max)) = ROLES.iter().find(|r| r.0 == role) else { return Err(terr("bad_role", "No such role.")) };
        let act = match role { "mod" => Act::NameMod, "tech" => Act::NameTech, _ => Act::NameCrew };
        let (tid, pid) = self.tn_gate(cid, m, act)?;
        self.fanout_slow(cid)?;   // each one sends the tournament to everyone in it (security review 2026-12-21)
        let target = m["player"].as_str().unwrap_or("").to_string();
        let on = t(&m["on"]);
        let tv = &self.tournaments[&tid];
        if target.is_empty() || !self.tn_member(tv, &target) { return Err(terr("bad_target", "That player is not in this tournament.")); }
        if on && (role == "stream" || role == "commentator") && is_entrant(tv, &target) {
            return Err(terr("bad_target", "A player in the bracket can't be a Stream or Commentator."));
        }
        let held = has_role(tv, key, &target);
        if on == held { self.tn_send_state(cid, &tid); return Ok(()); }
        if on && arr(&tv["roles"][key]).len() >= max { return Err(terr("limit", &format!("At most {max} for this role."))); }
        let tvm = self.tournaments.get_mut(&tid).unwrap();
        let list = tvm["roles"][key].as_array_mut().unwrap();
        if on { list.push(json!(target)); } else { list.retain(|x| x.as_str() != Some(&target)); }
        if !on && role == "stream" { tvm["streamChat"].as_array_mut().unwrap().retain(|x| x.as_str() != Some(&target)); }
        if !on && role == "tech" { self.tn_voice_check(&tid); }
        let detail = json!({ "role": role, "on": on });
        self.tn_log(&tid, &pid, "role", json!(target), detail);
        self.tn_push(&tid);
        Ok(())
    }

    /// May enter a private tournament: public, already in it, or holds a redeemed code.
    pub(crate) fn tn_may_enter(&self, tv: &Value, pid: &str) -> bool {
        !t(&tv["private"]) || self.tn_member(tv, pid) || incl_s(&tv["hub"]["pass"], pid)
    }

    // tn.public {id, on}: Go public / back to invite only
    pub(crate) fn on_tn_public(&mut self, cid: u64, m: &Value) -> HR {
        let (tid, pid) = self.tn_gate(cid, m, Act::Visibility)?;
        self.fanout_slow(cid)?;
        let public = t(&m["on"]);
        self.tournaments.get_mut(&tid).unwrap()["private"] = json!(!public);
        self.tn_log(&tid, &pid, if public { "public" } else { "private" }, Value::Null, Value::Null);
        self.tn_push(&tid);
        Ok(())
    }

    // tn.invite {id, uses}
    pub(crate) fn on_tn_invite(&mut self, cid: u64, m: &Value) -> HR {
        let (tid, pid) = self.tn_gate(cid, m, Act::Staff)?;
        if self.tournaments[&tid]["state"] == "done" { return Err(terr("bad_phase", "This tournament is over.")); }
        let uses = (numf(&m["uses"], 1.0).trunc() as i64).clamp(1, 16);
        let code = new_code();
        let now = self.now;
        let list = self.tournaments.get_mut(&tid).unwrap()["hub"]["invites"].as_array_mut().unwrap();
        if list.len() >= INVITES_KEEP { return Err(terr("limit", "Too many invite codes. Revoke some first.")); }
        list.push(json!({ "code": code, "uses": uses, "used": 0, "by": pid, "at": num(now) }));
        self.tn_log(&tid, &pid, "invite", json!(code), json!({ "uses": uses }));
        self.tn_push(&tid);
        Ok(())
    }

    // tn.invite.revoke {id, code}
    pub(crate) fn on_tn_invite_revoke(&mut self, cid: u64, m: &Value) -> HR {
        let (tid, pid) = self.tn_gate(cid, m, Act::Staff)?;
        let code = norm_code(&m["code"]);
        let list = self.tournaments.get_mut(&tid).unwrap()["hub"]["invites"].as_array_mut().unwrap();
        let before = list.len();
        list.retain(|x| x["code"].as_str() != Some(&code));
        if list.len() == before { return Err(terr("bad_code", "No such code.")); }
        self.tn_log(&tid, &pid, "revoke", json!(code), Value::Null);
        self.tn_push(&tid);
        Ok(())
    }

    /// At most CODE_TRIES code tries a minute per player; going over locks codes for CODE_LOCK_MS.
    fn code_slow(&mut self, pid: &str) -> HR {
        let now = self.now;
        let e = self.code_tries.entry(pid.to_string()).or_insert((vec![], 0.0));
        if now < e.1 { return Err(terr("slow_down", "Too many code tries. Wait a few minutes.")); }
        e.0.retain(|x| now - x < CODE_WINDOW_MS);
        if e.0.len() >= CODE_TRIES { e.1 = now + CODE_LOCK_MS; e.0.clear(); return Err(terr("slow_down", "Too many code tries. Wait a few minutes.")); }
        e.0.push(now);
        Ok(())
    }

    // tn.code {code}: joins while open and not full, else watches
    pub(crate) fn on_tn_code(&mut self, cid: u64, m: &Value) -> HR {
        let pid = self.me(cid);
        self.code_slow(&pid)?;
        let code = norm_code(&m["code"]);
        let found = self.tournaments.iter().find(|(_, tv)| tv["state"] != "done"
            && arr(&tv["hub"]["invites"]).iter().any(|x| x["code"].as_str() == Some(&code) && numf(&x["used"], 0.0) < numf(&x["uses"], 1.0)))
            .map(|(id, _)| id.clone());
        let Some(tid) = found.filter(|_| !code.is_empty()) else { return Err(terr("bad_code", "That code doesn't work. Check it, or ask for a new one.")) };
        let tv = self.tournaments.get_mut(&tid).unwrap();
        // a kicked player comes back only with a code made after the kick
        let made = arr(&tv["hub"]["invites"]).iter().find(|x| x["code"].as_str() == Some(&code)).map(|x| numf(&x["at"], 0.0)).unwrap_or(0.0);
        let kicked_at = arr(&tv["hub"]["kicked"]).iter().find(|k| k["id"].as_str() == Some(&pid)).map(|k| numf(&k["at"], 0.0));
        if kicked_at.is_some_and(|at| made <= at) { return Err(terr("not_allowed", "You were removed from this tournament. Ask the organizer for a new code.")); }
        tv["hub"]["kicked"].as_array_mut().unwrap().retain(|k| k["id"].as_str() != Some(&pid));
        if let Some(x) = tv["hub"]["invites"].as_array_mut().unwrap().iter_mut().find(|x| x["code"].as_str() == Some(&code)) {
            x["used"] = json!(numf(&x["used"], 0.0) as i64 + 1);
        }
        if !incl_s(&tv["hub"]["pass"], &pid) { tv["hub"]["pass"].as_array_mut().unwrap().push(json!(pid)); }
        let room = tv["state"] == "open" && (arr(&tv["entrants"]).len() as i64) < tv["size"].as_i64().unwrap_or(0);
        let name = self.name(&pid);
        self.tn_log(&tid, &pid, "code", json!(code), json!({ "name": name }));
        let idv = json!({ "id": tid });
        if room && self.on_tn_join(cid, &idv).is_ok() { return Ok(()); }
        self.on_tn_watch(cid, &idv)
    }

    /// The set a tool names, and whether the sender may change it (a Mod or acting Creator never their own set).
    fn tn_tool_set(&self, tid: &str, pid: &str, m: &Value) -> Result<(String, Value), HubErr> {
        let tv = &self.tournaments[tid];
        let sid = m["setId"].as_str().unwrap_or("");
        let s = super::tourney::set_v(tv, sid).cloned().ok_or_else(|| terr("bad_target", "No such set."))?;
        let plays = s["a"].as_str() == Some(pid) || s["b"].as_str() == Some(pid);
        if plays && !is_creator(tv, pid) { return Err(terr("not_allowed", "You play in this set, so another organizer has to change it.")); }
        Ok((sid.to_string(), s))
    }

    /// A tool decided a set while its game may still be on: the game is stopped (the bracket already moved on).
    fn tn_stop_decided(&mut self, tid: &str, sids: &[String]) {
        for sid in sids {
            let Some(s) = self.tournaments.get(tid).and_then(|tv| super::tourney::set_v(tv, sid).cloned()) else { continue };
            if s["state"] == "done" {
                if let Some(o) = self.tournaments.get_mut(tid).unwrap()["hub"]["calls"].as_object_mut() { o.shift_remove(sid); }
                if let Some(mid) = s["matchId"].as_str().map(String::from) {
                    if self.matches.get(&mid).is_some_and(|mt| mt["phase"] != "done") { self.abort_match(&mid, "set_decided", None); }
                }
            }
        }
    }

    /// Disqualifies `target` in a running tournament (a Mod's dq, or the player's own drop out: action "drop"): their
    /// running set goes to the opponent and every later set is forfeited as it comes up; logged for staff.
    pub(crate) fn tn_disqualify(&mut self, tid: &str, by: &str, target: &str, action: &str) -> HR {
        let ready = self.bracket(tid, |t| t.disqualify(target))?;
        let decided: Vec<String> = arr(&self.tournaments[tid]["sets"]).iter()
            .filter(|s| s["state"] == "done" && s["loser"].as_str() == Some(target)).filter_map(|s| s["id"].as_str().map(String::from)).collect();
        self.tn_stop_decided(tid, &decided);
        self.tn_log(tid, by, action, json!(target), Value::Null);
        self.tn_after(tid, ready);
        Ok(())
    }

    // tn.mod {id, tool, ...}: kick dq score winner recall extend pause resume seeds mute
    pub(crate) fn on_tn_mod(&mut self, cid: u64, m: &Value) -> HR {
        let (tid, pid) = self.tn_gate(cid, m, Act::Staff)?;
        self.fanout_slow(cid)?;
        let tool = m["tool"].as_str().unwrap_or("").to_string();
        let target = m["player"].as_str().unwrap_or("").to_string();
        let state = self.tournaments[&tid]["state"].as_str().unwrap_or("").to_string();
        let running = || if state == "running" { Ok(()) } else { Err(terr("bad_phase", "The tournament is not running.")) };
        let mut detail = Value::Null;
        let mut logged_target = if target.is_empty() { Value::Null } else { json!(target) };
        match tool.as_str() {
            "kick" | "dq" | "mute" => {
                let tv = &self.tournaments[&tid];
                if !self.tn_member(tv, &target) { return Err(terr("bad_target", "That player is not in this tournament.")); }
                if is_creator(tv, &target) && !is_creator(tv, &pid) { return Err(terr("not_allowed", "Only the Creator can do that to the Creator.")); }
                if tool == "dq" && target == pid && !is_creator(tv, &pid) { return Err(terr("not_allowed", "Another organizer has to do that.")); }
                match tool.as_str() {
                    "kick" => {
                        if state != "open" { return Err(terr("bad_phase", "After the start, disqualify instead.")); }
                        if is_creator(tv, &target) { return Err(terr("not_allowed", "The Creator can't be kicked.")); }
                        self.bracket(&tid, |t| t.leave(&target))?;
                        let tvm = self.tournaments.get_mut(&tid).unwrap();
                        tvm["hub"]["pass"].as_array_mut().unwrap().retain(|x| x.as_str() != Some(&target));
                        tvm["hub"]["watchers"].as_array_mut().unwrap().retain(|x| x.as_str() != Some(&target));
                        let now = self.now;
                        let kicked = tvm["hub"]["kicked"].as_array_mut().unwrap();
                        kicked.retain(|k| k["id"].as_str() != Some(&target));
                        kicked.push(json!({ "id": target, "at": num(now) }));
                        let idv = tvm["id"].clone();
                        self.to_player(&target, json!({ "t": "tn.left", "id": idv, "reason": "kicked" }));
                    }
                    "dq" => {
                        running()?;
                        return self.tn_disqualify(&tid, &pid, &target, "dq");
                    }
                    _ => {
                        let on = t(&m["on"]);
                        let list = self.tournaments.get_mut(&tid).unwrap()["hub"]["muted"].as_array_mut().unwrap();
                        list.retain(|x| x.as_str() != Some(&target));
                        if on { list.push(json!(target)); }
                        detail = json!({ "on": on });
                    }
                }
            }
            "score" => {
                running()?;
                let (sid, _) = self.tn_tool_set(&tid, &pid, m)?;
                let (a, b) = (numf(&m["a"], -1.0) as i64, numf(&m["b"], -1.0) as i64);
                let ready = self.bracket(&tid, |t| t.set_score(&sid, a, b))?;
                self.tn_stop_decided(&tid, &[sid.clone()]);
                self.tn_log(&tid, &pid, "score", json!(sid), json!({ "a": a, "b": b }));
                self.tn_after(&tid, ready);
                return Ok(());
            }
            "winner" => {
                running()?;
                let (sid, _) = self.tn_tool_set(&tid, &pid, m)?;
                let changed = self.bracket(&tid, |t| t.change_winner(&sid, &target))?;
                // a fed set already called goes out again to its (new) players
                let recall: Vec<String> = changed.into_iter()
                    .filter(|c| super::tourney::set_v(&self.tournaments[&tid], c).is_some_and(|s| s["state"] == "called")).collect();
                self.tn_call(&tid, &recall, super::tourney::TN_CALL_MS);
                logged_target = json!(sid);
                detail = json!({ "winner": target });
            }
            "recall" | "extend" => {
                running()?;
                let (sid, s) = self.tn_tool_set(&tid, &pid, m)?;
                if s["state"] != "called" && s["state"] != "playing" { return Err(terr("bad_phase", "This set is not running.")); }
                logged_target = json!(sid);
                if tool == "extend" {
                    let tvm = self.tournaments.get_mut(&tid).unwrap();
                    let c = &mut tvm["hub"]["calls"][sid.as_str()];
                    if !c.is_object() { return Err(terr("bad_phase", "This set has no match call.")); }
                    c["deadline"] = num(numf(&c["deadline"], 0.0) + super::tourney::TN_CALL_MS);
                } else {
                    let mid = s["matchId"].as_str().map(String::from);
                    match mid.filter(|x| self.matches.get(x).is_some_and(|mt| mt["phase"] != "done")) {
                        Some(mid) => self.abort_match(&mid, "recalled", None),   // re-calls the set itself
                        None => self.tn_call(&tid, &[sid.clone()], super::tourney::TN_CALL_MS),
                    }
                }
            }
            "pause" | "resume" => {
                running()?;
                let now = self.now;
                let tvm = self.tournaments.get_mut(&tid).unwrap();
                let paused = t(&tvm["paused"]);
                if (tool == "pause") == paused { return Err(terr("bad_phase", if paused { "Already paused." } else { "Not paused." })); }
                if tool == "pause" {
                    tvm["paused"] = json!(true);
                    tvm["hub"]["pausedAt"] = num(now);
                } else {
                    let gone = now - numf(&tvm["hub"]["pausedAt"], now);
                    if let Some(cs) = tvm["hub"]["calls"].as_object_mut() {
                        for c in cs.values_mut() { c["deadline"] = num(numf(&c["deadline"], now) + gone); }
                    }
                    tvm["paused"] = json!(false);
                    // after a restore no set has a call yet: the called ones get one now
                    let uncalled: Vec<String> = arr(&tvm["sets"]).iter()
                        .filter(|s| s["state"] == "called" && tvm["hub"]["calls"].get(s["id"].as_str().unwrap_or("")).is_none())
                        .filter_map(|s| s["id"].as_str().map(String::from)).collect();
                    self.tn_call(&tid, &uncalled, super::tourney::TN_CALL_MS);
                }
            }
            "seeds" => {
                if state != "open" { return Err(terr("bad_phase", "Seeds are set before the start.")); }
                let order = strs(&m["order"]);
                let tv = &self.tournaments[&tid];
                let mut seen: Vec<&String> = vec![];
                for p in &order {
                    if !is_entrant(tv, p) || seen.contains(&p) { return Err(terr("bad_target", "The seed order may only list entrants, once each.")); }
                    seen.push(p);
                }
                self.tournaments.get_mut(&tid).unwrap()["manualSeeds"] = json!(order);
                detail = json!({ "order": order });
            }
            _ => return Err(terr("bad_tool", "No such tool.")),
        }
        self.tn_log(&tid, &pid, &tool, logged_target, detail);
        self.tn_push(&tid);
        Ok(())
    }

    // tn.stream {id, setId}: the set on stream; every Stream and Commentator watches it
    pub(crate) fn on_tn_stream(&mut self, cid: u64, m: &Value) -> HR {
        let (tid, pid) = self.tn_gate(cid, m, Act::StreamPick)?;
        let sid = m["setId"].as_str().unwrap_or("").to_string();
        if super::tourney::set_v(&self.tournaments[&tid], &sid).is_none() { return Err(terr("bad_target", "No such set.")); }
        let tvm = self.tournaments.get_mut(&tid).unwrap();
        tvm["streamSet"] = json!(sid);
        let crew: Vec<String> = strs(&tvm["roles"]["streams"]).into_iter().chain(strs(&tvm["roles"]["commentators"])).collect();
        for p in crew { self.tn_watch_pid(&tid, &p, Some(sid.clone())); }
        self.tn_log(&tid, &pid, "stream", json!(sid), Value::Null);
        self.tn_push(&tid);
        Ok(())
    }

    // tn.streamChat {id, player, on}: a Stream's in-game chat (off by default: the clean feed)
    pub(crate) fn on_tn_stream_chat(&mut self, cid: u64, m: &Value) -> HR {
        let (tid, pid) = self.tn_gate(cid, m, Act::StreamPick)?;
        self.fanout_slow(cid)?;
        let target = m["player"].as_str().unwrap_or("").to_string();
        let on = t(&m["on"]);
        if !has_role(&self.tournaments[&tid], "streams", &target) { return Err(terr("bad_target", "That player is not a Stream of this tournament.")); }
        let list = self.tournaments.get_mut(&tid).unwrap()["streamChat"].as_array_mut().unwrap();
        list.retain(|x| x.as_str() != Some(&target));
        if on { list.push(json!(target)); }
        self.tn_log(&tid, &pid, "streamChat", json!(target), json!({ "on": on }));
        self.tn_push(&tid);
        Ok(())
    }

    /// A line from the server in the tournament chat (tag "system").
    pub(crate) fn tn_notice(&mut self, tid: &str, text: &str) {
        let now = self.now;
        let Some(tv) = self.tournaments.get_mut(tid) else { return };
        let line = json!({ "from": "", "name": "Conventus", "text": text, "ts": num(now), "tag": "system" });
        let chat = tv["hub"]["chat"].as_array_mut().unwrap();
        chat.push(line.clone());
        if chat.len() > 50 { chat.remove(0); }
        let tv = &self.tournaments[tid];
        let msg = json!({ "t": "tn.line", "id": tv["id"], "line": line });
        for p in self.tn_audience(tv) { self.to_player(&p, msg.clone()); }
    }

    /// Once a second: the Creator gone TN_ACTING_MS -> the earliest-named connected Mod acts for them; the Creator
    /// back -> no acting Creator.
    pub(crate) fn tn_presence_tick(&mut self, tid: &str) {
        let now = self.now;
        let tv = &self.tournaments[tid];
        let host = js_string(&tv["hostId"]);
        let acting = tv["acting"].as_str().map(String::from);
        if self.online.contains_key(&host) {
            let tvm = self.tournaments.get_mut(tid).unwrap();
            tvm["hub"]["creatorGoneAt"] = Value::Null;
            if acting.is_some() {
                tvm["acting"] = Value::Null;
                self.tn_log(tid, &host, "creator_back", Value::Null, Value::Null);
                self.tn_notice(tid, &format!("{} is back and runs the tournament again.", self.name(&host)));
                self.tn_push(tid);
            }
            return;
        }
        let gone = numf(&tv["hub"]["creatorGoneAt"], f64::NAN);
        if gone.is_nan() { self.tournaments.get_mut(tid).unwrap()["hub"]["creatorGoneAt"] = num(now); return; }
        if now - gone < TN_ACTING_MS || acting.as_ref().is_some_and(|a| self.online.contains_key(a)) { return; }
        let next = strs(&tv["roles"]["mods"]).into_iter().find(|p| self.online.contains_key(p));
        if next == acting { return; }
        self.tournaments.get_mut(tid).unwrap()["acting"] = next.clone().map(Value::String).unwrap_or(Value::Null);
        if let Some(p) = next {
            self.tn_log(tid, &p, "acting", json!(p), Value::Null);
            let text = format!("{} is acting Creator while {} is away.", self.name(&p), self.name(&host));
            self.tn_notice(tid, &text);
        }
        self.tn_push(tid);
    }

    // ---------- backup ----------
    /// Every tournament as saved to disk: no watchers, calls or match data (games in flight are lost on a restart).
    pub fn tn_snapshot(&self) -> Value {
        let list: Vec<Value> = self.tournaments.values().map(|tv| {
            let mut v = tv.clone();
            for (k, e) in [("watchers", json!([])), ("calls", json!({})), ("watchSet", json!({}))] { v["hub"][k] = e; }
            v
        }).collect();
        json!({ "version": 1, "tournaments": list, "icons": self.icons_snapshot(), "upcoming": self.upcoming })
    }

    /// Replaces every tournament with a snapshot's (server start). Running ones come back paused, a game that was on
    /// is not counted and its set is called again on Resume. A bad snapshot changes nothing.
    pub fn tn_restore(&mut self, v: Value, now: f64) -> Result<usize, String> {
        self.now = now;
        let list = v["tournaments"].as_array().ok_or("not a tournament backup")?;
        let mut out: IndexMap<String, Value> = IndexMap::new();
        for tv in list {
            Tournament::from_json(tv.clone()).map_err(|e| format!("bad tournament in backup: {e}"))?;
            let id = tv["id"].as_str().filter(|s| !s.is_empty()).ok_or("tournament without id")?.to_string();
            let mut tv = tv.clone();
            tn_norm(&mut tv);
            for (k, e) in [("watchers", json!([])), ("calls", json!({})), ("watchSet", json!({})), ("creatorGoneAt", Value::Null)] { tv["hub"][k] = e; }
            if tv["state"] == "open" {             // a check-in means "here now": after a restart everyone checks in again
                if let Some(es) = tv["entrants"].as_array_mut() { for e in es { e["checkedIn"] = json!(false); } }
            }
            if tv["state"] == "running" {
                tv["paused"] = json!(true);
                tv["hub"]["pausedAt"] = num(now);
                for s in tv["sets"].as_array_mut().unwrap() {
                    if s["state"] == "playing" { s["state"] = json!("called"); s["matchId"] = Value::Null; }
                }
            }
            out.insert(id, tv);
        }
        self.tournaments = out;
        self.tn_cache.clear();
        self.icons_restore(&v["icons"]);
        self.news_restore(&v["upcoming"]);
        let ids: Vec<String> = self.tournaments.keys().cloned().collect();
        for id in &ids { self.tn_log(id, "", "restored", Value::Null, json!({ "note": "restored after server restart" })); }
        Ok(ids.len())
    }
}

/// The tournaments file next to the accounts file: read at start, written when the snapshot changed.
pub struct TnBackup { pub file: Option<PathBuf>, last: String }

impl TnBackup {
    pub fn new(file: Option<PathBuf>) -> TnBackup { TnBackup { file, last: String::new() } }

    /// Loads the file into the hub (none: nothing). An unreadable file is moved to `<file>.bad`. Returns a log line.
    pub fn load(&mut self, h: &mut Hub, now: f64) -> String {
        let Some(file) = self.file.clone() else { return String::new() };
        let Ok(text) = std::fs::read_to_string(&file) else { return "no tournament backup".into() };
        let res = serde_json::from_str::<Value>(&text).map_err(|e| e.to_string()).and_then(|v| h.tn_restore(v, now));
        match res {
            Ok(n) => { self.last = serde_json::to_string(&h.tn_snapshot()).unwrap_or_default(); format!("restored {n} tournament(s), paused") }
            Err(e) => {
                let mut bad = file.clone().into_os_string();
                bad.push(".bad");
                let _ = std::fs::rename(&file, &bad);
                format!("tournament backup unreadable ({e}); kept as {}", PathBuf::from(bad).display())
            }
        }
    }

    /// Writes the snapshot when it differs from the last one written (temp file + rename). True when written.
    pub fn save_if_changed(&mut self, h: &Hub) -> std::io::Result<bool> {
        let Some(file) = self.file.clone() else { return Ok(false) };
        let text = serde_json::to_string(&h.tn_snapshot()).unwrap_or_default();
        if text == self.last { return Ok(false); }
        if let Some(dir) = file.parent() { if !dir.as_os_str().is_empty() { std::fs::create_dir_all(dir)?; } }
        let mut tmp = file.clone().into_os_string();
        tmp.push(".tmp");
        std::fs::write(&tmp, &text)?;
        std::fs::rename(&tmp, &file)?;
        self.last = text;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::AccountStore;

    fn hub() -> Hub { Hub::new(AccountStore::new(None).unwrap(), HubOpts::default()) }

    #[test]
    fn backup_file_round_trip_and_bad_file_kept() {
        let dir = std::env::temp_dir().join(format!("sc6-tn-backup-{}", uid(6)));
        let file = dir.join("tournaments.json");
        let mut h = hub();
        let mut tv = json!({ "id": "abc", "name": "Cup", "hostId": "p1", "size": 8, "state": "open", "entrants": [], "seeds": {},
            "sets": [], "champion": null });
        tn_norm(&mut tv);
        h.tournaments.insert("abc".into(), tv);
        let mut b = TnBackup::new(Some(file.clone()));
        assert!(b.save_if_changed(&h).unwrap());
        assert!(!b.save_if_changed(&h).unwrap());            // unchanged: not written again
        let mut h2 = hub();
        let mut b2 = TnBackup::new(Some(file.clone()));
        assert!(b2.load(&mut h2, 5.0).starts_with("restored 1"));
        assert_eq!(h2.tournaments["abc"]["name"], "Cup");
        std::fs::write(&file, "{ not json").unwrap();
        let mut h3 = hub();
        let msg = TnBackup::new(Some(file.clone())).load(&mut h3, 5.0);
        assert!(msg.contains("unreadable"), "{msg}");
        assert!(h3.tournaments.is_empty());
        assert!(dir.join("tournaments.json.bad").exists() && !file.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
