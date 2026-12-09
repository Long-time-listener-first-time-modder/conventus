//! Tournament roles: Creator (`hostId`), Mods, Stream Techs, Streams, Commentators; who may do what, chat tags, the
//! per-recipient view (staff data only to staff). Spec: docs/superpowers/specs/2026-12-09-tournament-roles-design.md.
//! Public role data is top-level in the tournament JSON (`roles`, `private`, `paused`, `streamSet`, `dq`, `acting`);
//! staff-only data lives under `hub` (`log`, `invites`, `muted`, `pass`), which no view ever sends as is.
use super::util::*;
use super::*;
use crate::js::num;

/// (role name in messages, key under `roles`, most per tournament)
pub const ROLES: [(&str, &str, usize); 4] = [("mod", "mods", 8), ("tech", "streamTechs", 4), ("stream", "streams", 4), ("commentator", "commentators", 8)];
pub const TN_LOG_KEEP: usize = 200;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Act { NameMod, NameTech, NameCrew, Visibility, Staff, StreamPick }

pub(crate) fn terr(code: &'static str, m: &str) -> HubErr { HubErr { code: code.into(), message: m.into() } }

pub fn has_role(tv: &Value, key: &str, pid: &str) -> bool { incl_s(&tv["roles"][key], pid) }
pub fn is_creator(tv: &Value, pid: &str) -> bool { !pid.is_empty() && tv["hostId"].as_str() == Some(pid) }
pub fn is_acting(tv: &Value, pid: &str) -> bool { !pid.is_empty() && tv["acting"].as_str() == Some(pid) }
pub fn is_entrant(tv: &Value, pid: &str) -> bool { arr(&tv["entrants"]).iter().any(|e| e["id"].as_str() == Some(pid)) }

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
    for k in ["streamSet", "acting"] { if tv.get(k).is_none() { tv[k] = Value::Null; } }
    if !tv["dq"].is_array() { tv["dq"] = json!([]); }
    if !tv["hub"].is_object() { tv["hub"] = json!({ "watchers": [], "chat": [], "calls": {}, "doneAt": 0 }); }
    for k in ["log", "invites", "muted", "pass"] { if !tv["hub"][k].is_array() { tv["hub"][k] = json!([]); } }
}

impl Hub {
    /// Everyone who gets this tournament's updates: Creator, entrants, role holders, watchers (each once).
    pub(crate) fn tn_audience(&self, tv: &Value) -> Vec<String> {
        let mut to: Vec<String> = vec![];
        let ids = role_holders(tv).into_iter()
            .chain(arr(&tv["entrants"]).iter().filter_map(|e| e["id"].as_str().map(String::from)))
            .chain(strs(&tv["hub"]["watchers"]));
        for p in ids { if !p.is_empty() && !to.contains(&p) { to.push(p); } }
        to
    }

    /// A player belongs to this tournament: Creator, entrant, role holder or watcher.
    pub(crate) fn tn_member(&self, tv: &Value, pid: &str) -> bool { self.tn_audience(tv).iter().any(|p| p == pid) }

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
        let detail = json!({ "role": role, "on": on });
        self.tn_log(&tid, &pid, "role", json!(target), detail);
        self.tn_push(&tid);
        Ok(())
    }
}
