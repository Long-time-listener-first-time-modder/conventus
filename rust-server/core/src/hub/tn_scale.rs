// SPDX-License-Identifier: MIT
//! Big tournaments (up to 500 players): bracket updates as deltas instead of the whole tournament to everyone,
//! tournament icons for big events, the public bracket JSON and live feed for web pages and stream graphics.
//!
//! Deltas: a launcher that sends `caps: ["tn.delta"]` at login / resume gets the whole tournament once (`tn.state`
//! with `rev`), then `tn.delta {id, rev, base, d}` with only what changed (the same text for everyone, made once) and
//! `tn.me {id, me, staff?, crew?}` when their own roles or staff data changed. `d` holds whole
//! replacements (sets and entrants by id, names and calls by key, other fields by name), so applying one twice or on
//! a newer base is harmless. A launcher whose rev is not `base` asks again with `tn.sync {id}`. Older launchers (no
//! caps) keep getting the whole `tn.state` as before.
use super::util::*;
use super::*;
use super::tn_roles::*;
use crate::js::num;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::collections::{HashMap, HashSet};

trait CacheNull { fn is_none_or_null(&self) -> bool; }
impl CacheNull for Option<&TnCache> { fn is_none_or_null(&self) -> bool { self.map_or(true, |c| c.view.is_null()) } }

/// Tournaments of at least this size may show an icon on the tournament list.
pub const ICON_MIN_SIZE: i64 = 50;
/// Largest icon, as stored (WebP or PNG). The launcher shrinks the picture to 96 px before sending it.
pub const ICON_MAX_BYTES: usize = 10 * 1024;
/// Icon changes per tournament per hour.
const ICON_CHANGES: usize = 10;
const ICON_WINDOW_MS: f64 = 3_600_000.0;
/// The public bracket JSON is rebuilt at most this often per tournament.
const PUB_CACHE_MS: f64 = 2000.0;
/// A tournament with more people than this in it (players, staff, watchers) is big: chat goes into slow mode.
pub const BIG_TN_AUDIENCE: usize = 64;
pub const TN_SLOW_MODE_MS: f64 = 5000.0;
/// a big tournament's updates go out at most this often (changes in between go together)
pub const TN_PUSH_MS: f64 = 500.0;

#[derive(Default)]
pub struct TnCache {
    pub rev: u64,
    /// the public view (no chat) as it was at the last push
    pub view: Value,
    /// the raw calls (deadline + ready) at the last push: the view's secondsLeft changes every second
    pub calls: Value,
    /// players whose launcher holds `rev` and takes deltas
    pub synced: HashSet<String>,
    /// player -> their roles / staff / crew part as last sent (tn.me goes only when it changes)
    pub personal: HashMap<String, String>,
}

fn by_id(v: &Value) -> IndexMap<String, &Value> {
    arr(v).iter().filter_map(|x| x["id"].as_str().map(|id| (id.to_string(), x))).collect()
}

/// What changed from `a` to `b` (both public views without chat). Null when nothing did.
pub fn view_delta(a: &Value, b: &Value, calls_a: &Value, calls_b: &Value, calls_view: &Value) -> Value {
    let mut d = serde_json::Map::new();
    let (ao, bo) = (a.as_object().cloned().unwrap_or_default(), b.as_object().cloned().unwrap_or_default());
    let mut set = serde_json::Map::new();
    let mut unset: Vec<Value> = vec![];
    for (k, v) in &bo {
        if matches!(k.as_str(), "sets" | "entrants" | "names" | "calls") { continue; }
        if ao.get(k) != Some(v) { set.insert(k.clone(), v.clone()); }
    }
    for k in ao.keys() { if !bo.contains_key(k) && !matches!(k.as_str(), "sets" | "entrants" | "names" | "calls") { unset.push(json!(k)); } }
    // sets: a set is never removed or moved once the bracket exists, so they line up by position (a new bracket, at
    // the start, comes whole)
    let (sa, sb) = (arr(&a["sets"]), arr(&b["sets"]));
    if sa.len() == sb.len() && !sa.is_empty() && sa.iter().zip(sb).all(|(x, y)| x["id"] == y["id"]) {
        let up: Vec<Value> = sa.iter().zip(sb).filter(|(x, y)| x != y).map(|(_, y)| y.clone()).collect();
        if !up.is_empty() { d.insert("sets".into(), Value::Array(up)); }
    } else if a["sets"] != b["sets"] {
        set.insert("sets".into(), b["sets"].clone());
    }
    // entrants: order matters (seeds). Joins append, leaves remove: send those; anything else, the whole list.
    let (xa, xb) = (arr(&a["entrants"]), arr(&b["entrants"]));
    if xa.len() == xb.len() && xa.iter().zip(xb).all(|(x, y)| x["id"] == y["id"]) {
        let up: Vec<Value> = xa.iter().zip(xb).filter(|(x, y)| x != y).map(|(_, y)| y.clone()).collect();
        if !up.is_empty() { d.insert("entrants".into(), json!({ "del": [], "up": up })); }
    } else {
        let (ea, eb) = (by_id(&a["entrants"]), by_id(&b["entrants"]));
        let kept: Vec<&String> = ea.keys().filter(|id| eb.contains_key(*id)).collect();
        let prefix_ok = eb.keys().take(kept.len()).zip(kept.iter()).all(|(x, y)| x == *y);
        if prefix_ok {
            let del: Vec<Value> = ea.keys().filter(|id| !eb.contains_key(*id)).map(|id| json!(id)).collect();
            let up: Vec<Value> = eb.iter().filter(|(id, e)| ea.get(*id) != Some(e)).map(|(_, e)| (*e).clone()).collect();
            if !del.is_empty() || !up.is_empty() { d.insert("entrants".into(), json!({ "del": del, "up": up })); }
        } else {
            set.insert("entrants".into(), b["entrants"].clone());
        }
    }
    // names, calls: by key
    let keyed = |x: &Value, y: &Value, show: &Value| -> Option<Value> {
        let (xo, yo) = (x.as_object().cloned().unwrap_or_default(), y.as_object().cloned().unwrap_or_default());
        let up: serde_json::Map<String, Value> = yo.iter().filter(|(k, v)| xo.get(*k) != Some(v))
            .map(|(k, v)| (k.clone(), show.get(k).cloned().unwrap_or_else(|| v.clone()))).collect();
        let del: Vec<Value> = xo.keys().filter(|k| !yo.contains_key(*k)).map(|k| json!(k)).collect();
        (!up.is_empty() || !del.is_empty()).then(|| json!({ "up": up, "del": del }))
    };
    if let Some(n) = keyed(&a["names"], &b["names"], &b["names"]) { d.insert("names".into(), n); }
    if let Some(c) = keyed(calls_a, calls_b, calls_view) { d.insert("calls".into(), c); }
    if !set.is_empty() { d.insert("set".into(), Value::Object(set)); }
    if !unset.is_empty() { d.insert("unset".into(), Value::Array(unset)); }
    if d.is_empty() { Value::Null } else { Value::Object(d) }
}

/// The raw calls for comparing: deadline and who pressed Ready.
fn raw_calls(tv: &Value) -> Value {
    let mut m = serde_json::Map::new();
    if let Some(cs) = tv["hub"]["calls"].as_object() {
        for (k, c) in cs { m.insert(k.clone(), json!({ "deadline": c["deadline"], "ready": c["ready"] })); }
    }
    Value::Object(m)
}

/// A round's name from a set id (W1-2, L3-1, GF, GF2), given each side's last round, for the public JSON and the feed.
fn round_label(id: &str, last_w: i64, last_l: i64) -> String {
    if id == "GF" { return "Grand final".into(); }
    if id == "GF2" { return "Grand final reset".into(); }
    let side = id.get(..1).unwrap_or("");
    let r: i64 = id.get(1..).and_then(|x| x.split('-').next()).and_then(|x| x.parse().ok()).unwrap_or(0);
    let (name, last) = if side == "W" { ("Winners", last_w) } else { ("Losers", last_l) };
    if r == last { format!("{name} final") } else { format!("{name} round {r}") }
}

impl Hub {
    fn caps_delta(&self, pid: &str) -> bool {
        self.online.get(pid).and_then(|c| self.conns.get(c)).is_some_and(|c| c.tn_delta)
    }

    /// The public view the deltas are made from: tn_view without chat (chat lines go out as tn.line), built without
    /// copying the hub-only fields.
    fn tn_pub(&self, tv: &Value) -> Value {
        let mut names = serde_json::Map::new();
        for e in arr(&tv["entrants"]) { if let Some(id) = e["id"].as_str() { names.insert(id.to_string(), json!(self.name(id))); } }
        let host = js_string(&tv["hostId"]);
        names.insert(host.clone(), json!(self.name(&host)));
        for (_, key, _) in ROLES { for p in strs(&tv["roles"][key]) { names.insert(p.clone(), json!(self.name(&p))); } }
        let mut o = serde_json::Map::new();
        if let Some(src) = tv.as_object() { for (k, v) in src { if k != "hub" { o.insert(k.clone(), v.clone()); } } }
        let hub = &tv["hub"];
        let now = if t(&tv["paused"]) { numf(&hub["pausedAt"], self.now) } else { self.now };
        let mut calls = serde_json::Map::new();
        if let Some(cs) = hub["calls"].as_object() {
            for (sid, c) in cs {
                let left = ((numf(&c["deadline"], f64::NAN) - now) / 1000.0).ceil().max(0.0);
                let ready: Vec<Value> = c["ready"].as_object().map(|o| o.keys().map(|k| json!(k)).collect()).unwrap_or_default();
                calls.insert(sid.clone(), json!({ "secondsLeft": num(left), "ready": ready }));
            }
        }
        o.insert("names".into(), Value::Object(names));
        o.insert("watchers".into(), json!(arr(&hub["watchers"]).len()));
        o.insert("calls".into(), Value::Object(calls));
        o.insert("organizer".into(), Value::Array(super::tourney::ORGANIZER_OPTIONS.iter().enumerate()
            .map(|(i, n)| json!({ "name": n, "status": if i < super::tourney::ORGANIZER_LIVE { "Ready" } else { "In development" } })).collect()));
        Value::Object(o)
    }

    /// The per-person part of a view (as tn_view_for adds it): roles, and staff / crew data for those who may see it.
    fn tn_personal(&self, tv: &Value, pid: &str) -> serde_json::Map<String, Value> {
        let mut m = serde_json::Map::new();
        m.insert("me".into(), json!({ "roles": roles_of(tv, pid) }));
        if can_organize(tv, pid) {
            m.insert("staff".into(), json!({ "log": tv["hub"]["log"], "invites": tv["hub"]["invites"], "muted": tv["hub"]["muted"] }));
        }
        if is_creator(tv, pid) || is_acting(tv, pid) || has_role(tv, "streamTechs", pid) { m.insert("crew".into(), json!({})); }
        m
    }

    /// tn_personal for many people: the entrant check from a set instead of a scan of 500 entrants each.
    fn tn_personal_fast(&self, tv: &Value, pid: &str, entrants: &HashSet<&str>) -> serde_json::Map<String, Value> {
        let roles_quick = !is_creator(tv, pid) && !is_acting(tv, pid) && ROLES.iter().all(|(_, k, _)| !has_role(tv, k, pid));
        if !roles_quick { return self.tn_personal(tv, pid); }      // staff: the full check
        let mut m = serde_json::Map::new();
        m.insert("me".into(), json!({ "roles": [if entrants.contains(pid) { "player" } else { "spectator" }] }));
        m
    }

    /// The whole tournament for one person, stamped with the current rev (they can take deltas from here).
    pub(crate) fn tn_full_for(&mut self, tid: &str, pid: &str) -> Option<Value> {
        let tv = self.tournaments.get(tid)?;
        let mut v = self.tn_view_for(tv, pid);
        let mine = serde_json::to_string(&self.tn_personal(tv, pid)).unwrap_or_default();
        let first = self.tn_cache.get(tid).is_none_or_null();
        let pv = if first { Some(self.tn_pub(tv)) } else { None };
        let calls = raw_calls(tv);
        let caps = self.caps_delta(pid);
        let c = self.tn_cache.entry(tid.to_string()).or_default();
        if let Some(pv) = pv { c.view = pv; c.calls = calls; }
        v["rev"] = json!(c.rev);
        if caps { c.synced.insert(pid.to_string()); c.personal.insert(pid.to_string(), mine); }
        Some(json!({ "t": "tn.state", "tournament": v }))
    }

    /// Sends the change to everyone in the tournament: a delta to launchers that hold the last rev, the whole
    /// tournament to the rest. (tn_push decides when; this does it.)
    pub fn tn_push_scaled(&mut self, tid: &str) {
        let Some(tv) = self.tournaments.get(tid) else { return };
        let audience = self.tn_audience(tv);
        let pv = self.tn_pub(tv);
        let calls = raw_calls(tv);
        let chat = tv["hub"]["chat"].clone();
        let tidv = tv["id"].clone();
        let entrants: HashSet<&str> = arr(&tv["entrants"]).iter().filter_map(|e| e["id"].as_str()).collect();
        let personal: Vec<(String, serde_json::Map<String, Value>, bool, Option<u64>)> = audience.iter()
            .map(|p| (p.clone(), self.tn_personal_fast(tv, p, &entrants), self.caps_delta(p), self.online.get(p).copied().filter(|c| self.conns.contains_key(c)))).collect();
        let cache = self.tn_cache.entry(tid.to_string()).or_default();
        let fresh = cache.view.is_null();
        let delta = if fresh { Value::Null } else { view_delta(&cache.view, &pv, &cache.calls, &calls, &pv["calls"]) };
        let base = cache.rev;
        cache.rev += 1;
        let rev = cache.rev;
        let aud: HashSet<&String> = audience.iter().collect();
        cache.synced.retain(|p| aud.contains(p));
        cache.personal.retain(|p, _| aud.contains(p));
        let old_view = std::mem::replace(&mut cache.view, Value::Null);
        cache.calls = calls;
        let shared = std::sync::Arc::new(strip(json!({ "t": "tn.delta", "id": tidv, "rev": rev, "base": base, "d": delta })).to_string());
        let mut sends: Vec<Out> = vec![];
        let mut full: Vec<(String, serde_json::Map<String, Value>)> = vec![];
        for (p, mine, caps, cid) in personal {
            let Some(cid) = cid else { cache.synced.remove(&p); cache.personal.remove(&p); continue };   // offline: whole state on return
            if !fresh && caps && cache.synced.contains(&p) {
                sends.push(Out::Shared(cid, shared.clone()));
                let text = serde_json::to_string(&mine).unwrap_or_default();
                if cache.personal.get(&p) != Some(&text) {
                    let mut msg = json!({ "t": "tn.me", "id": tidv, "rev": rev });
                    for (k, v) in mine { msg[k] = v; }
                    sends.push(Out::Ws(cid, strip(msg)));
                    cache.personal.insert(p, text);
                }
            } else {
                if caps { cache.synced.insert(p.clone()); cache.personal.insert(p.clone(), serde_json::to_string(&mine).unwrap_or_default()); }
                full.push((p, mine));
            }
        }
        self.out.extend(sends);
        if !old_view.is_null() { self.tn_feed(tid, &delta, &old_view, &pv); }
        for (p, mine) in full {
            let mut v = pv.clone();
            v["chat"] = chat.clone();
            for (k, x) in mine { v[k] = x; }
            v["rev"] = json!(rev);
            self.to_player(&p, json!({ "t": "tn.state", "tournament": v }));
        }
        self.tn_cache.get_mut(tid).unwrap().view = pv;
        self.tn_pub_cache.remove(tid);
    }

    /// `tn.sync {id}`: the whole tournament again (a launcher that missed a delta).
    pub(crate) fn on_tn_sync(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        if !self.tn_member(&self.tournaments[&tid], &pid) && !self.tn_may_enter(&self.tournaments[&tid], &pid) {
            return Err(terr("private", "This tournament is invite only. Ask the organizer for a code."));
        }
        if let Some(msg) = self.tn_full_for(&tid, &pid) { self.send(cid, msg); }
        Ok(())
    }

    /// Slow mode for big tournaments: one chat line per person per TN_SLOW_MODE_MS (staff are not slowed).
    pub(crate) fn tn_chat_slow(&mut self, tid: &str, pid: &str) -> HR {
        let tv = &self.tournaments[tid];
        if can_organize(tv, pid) || self.tn_audience(tv).len() <= BIG_TN_AUDIENCE { return Ok(()); }
        let key = format!("tn:{tid}:{pid}");
        let now = self.now;
        if let Some(t0) = self.chat_last.get(&key) { if now - t0 < TN_SLOW_MODE_MS { return Err(terr("slow_mode", "Slow mode: one message every 5 seconds in big tournaments.")); } }
        self.chat_last.insert(key, now);
        Ok(())
    }

    // ---------- icons ----------
    /// `tn.icon {id, data}`: the tournament's icon (base64 WebP or PNG, at most ICON_MAX_BYTES), or `data: null` to
    /// remove it. Creator, acting Creator or Mod, and only for tournaments of ICON_MIN_SIZE or more.
    pub(crate) fn on_tn_icon(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        let tv = &self.tournaments[&tid];
        if !can_organize(tv, &pid) { return Err(terr("not_allowed", "Only the Creator or a Mod can change the tournament's icon.")); }
        if tv["size"].as_i64().unwrap_or(0) < ICON_MIN_SIZE { return Err(terr("too_small", &format!("Icons are for tournaments of {ICON_MIN_SIZE} players or more."))); }
        let now = self.now;
        let times = self.icon_times.entry(tid.clone()).or_default();
        times.retain(|t| now - t < ICON_WINDOW_MS);
        if times.len() >= ICON_CHANGES { return Err(terr("slow_down", "Too many icon changes. Try again in an hour.")); }
        let hash = match m.get("data") {
            None | Some(Value::Null) => { self.tn_icons.remove(&tid); Value::Null }
            Some(d) => {
                let bytes = d.as_str().and_then(|s| STANDARD.decode(s).ok()).ok_or_else(|| terr("bad_icon", "That picture could not be read."))?;
                if bytes.len() > ICON_MAX_BYTES { return Err(terr("bad_icon", "The icon is too large (10 KB at most).")); }
                let png = bytes.starts_with(&[0x89, b'P', b'N', b'G']);
                let webp = bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP";
                if !png && !webp { return Err(terr("bad_icon", "Only WebP or PNG pictures.")); }
                let h = crate::avatars::hash(&bytes);
                self.tn_icons.insert(tid.clone(), (h.clone(), bytes));
                json!(h)
            }
        };
        self.icon_times.get_mut(&tid).unwrap().push(now);
        self.tournaments.get_mut(&tid).unwrap()["icon"] = hash.clone();
        self.tn_log(&tid, &pid, "icon", Value::Null, json!({ "on": !hash.is_null() }));
        self.tn_push(&tid);
        Ok(())
    }

    /// The icon's bytes for GET /tn-icon/<id> (none, or blocked by the server owner: None).
    pub fn tn_icon_bytes(&self, tid: &str) -> Option<Vec<u8>> { self.tn_icons.get(tid).map(|(_, b)| b.clone()) }

    // ---------- public bracket for web pages ----------
    /// The bracket of a public tournament as plain JSON (names, not ids) for web pages and stream graphics.
    /// None for a private or unknown one.
    pub fn tn_public_json(&mut self, tid: &str, now: f64) -> Option<String> {
        if let Some((t0, s)) = self.tn_pub_cache.get(tid) { if now - t0 < PUB_CACHE_MS { return Some(s.clone()); } }
        let tv = self.tournaments.get(tid)?;
        if t(&tv["private"]) { return None; }
        let v = self.tn_public_value(tv);
        let s = v.to_string();
        self.tn_pub_cache.insert(tid.to_string(), (now, s.clone()));
        Some(s)
    }

    pub(crate) fn tn_public_value(&self, tv: &Value) -> Value {
        let nm = |id: &Value| -> Value {
            match id.as_str() { None => Value::Null, Some("BYE") => json!("BYE"), Some(p) => json!(self.name(p)) }
        };
        let seeds = &tv["seeds"];
        let entrants: Vec<Value> = arr(&tv["entrants"]).iter().map(|e| {
            let id = e["id"].as_str().unwrap_or("");
            json!({ "name": self.name(id), "seed": seeds.get(id).cloned().unwrap_or(Value::Null), "checkedIn": e["checkedIn"], "out": is_dq(tv, id) })
        }).collect();
        let last = |side: &str| arr(&tv["sets"]).iter().filter(|x| x["side"] == side).filter_map(|x| x["round"].as_i64()).max().unwrap_or(0);
        let (lw, ll) = (last("W"), last("L"));
        let sets: Vec<Value> = arr(&tv["sets"]).iter().map(|s| self.tn_public_set_with(tv, s, &nm, lw, ll)).collect();
        json!({
            "id": tv["id"], "name": tv["name"], "state": tv["state"], "size": tv["size"], "format": "Double elimination",
            "players": arr(&tv["entrants"]).len(), "champion": nm(&tv["champion"]), "paused": t(&tv["paused"]),
            "onStream": tv["streamSet"], "icon": tv["icon"], "entrants": entrants, "sets": sets,
        })
    }

    fn tn_public_set_with(&self, tv: &Value, s: &Value, nm: &dyn Fn(&Value) -> Value, last_w: i64, last_l: i64) -> Value {
        let id = s["id"].as_str().unwrap_or("");
        let wins = |p: &Value| p.as_str().and_then(|p| s["wins"].get(p)).cloned().unwrap_or(json!(0));
        let dest = |d: &Value| if d.is_null() { Value::Null } else { json!({ "set": d["set"], "slot": d["slot"] }) };
        json!({
            "id": id, "side": s["side"], "round": s["round"], "roundName": round_label(id, last_w, last_l), "bestOf": s["bestOf"], "state": s["state"],
            "a": { "name": nm(&s["a"]), "wins": wins(&s["a"]) }, "b": { "name": nm(&s["b"]), "wins": wins(&s["b"]) },
            "winner": nm(&s["winner"]), "loser": nm(&s["loser"]), "winnerTo": dest(&s["toW"]), "loserTo": dest(&s["toL"]),
            "onStream": tv["streamSet"].as_str() == Some(id),
        })
    }

    /// Live feed events (public tournaments): one `set` event per set that changed (score or result), and a
    /// `tournament` event when the state, champion or set on stream changed. Made from the delta's changed sets.
    /// The server binary passes them to /tournament/<id>/live listeners.
    fn tn_feed(&mut self, tid: &str, delta: &Value, old: &Value, new: &Value) {
        let events = {
            let Some(tv) = self.tournaments.get(tid) else { return };
            if t(&tv["private"]) { return; }
            let nm = |id: &Value| -> Value { match id.as_str() { None => Value::Null, Some("BYE") => json!("BYE"), Some(p) => json!(self.name(p)) } };
            let mut events = vec![];
            let changed = arr(&delta["sets"]);
            if !changed.is_empty() {
                let olds = arr(&old["sets"]);
                let pos: HashMap<&str, usize> = olds.iter().enumerate().filter_map(|(i, s)| s["id"].as_str().map(|id| (id, i))).collect();
                let last_w = arr(&tv["sets"]).iter().filter(|s| s["side"] == "W").filter_map(|s| s["round"].as_i64()).max().unwrap_or(0);
                let last_l = arr(&tv["sets"]).iter().filter(|s| s["side"] == "L").filter_map(|s| s["round"].as_i64()).max().unwrap_or(0);
                for s in changed {
                    if s["a"].as_str() == Some("BYE") || s["b"].as_str() == Some("BYE") { continue; }
                    let id = s["id"].as_str().unwrap_or("");
                    let o = pos.get(id).map(|i| &olds[*i]);
                    let mut e = self.tn_public_set_with(tv, s, &nm, last_w, last_l);
                    e["finished"] = json!(s["state"] == "done" && o.map_or(true, |o| o["state"] != "done"));
                    events.push(json!({ "type": "set", "tournament": tv["id"], "set": e }));
                }
            }
            if old["state"] != new["state"] || old["champion"] != new["champion"] || old["streamSet"] != new["streamSet"] || old["paused"] != new["paused"] {
                events.push(json!({ "type": "tournament", "tournament": tv["id"], "state": new["state"], "champion": nm(&new["champion"]),
                    "onStream": new["streamSet"], "paused": t(&new["paused"]) }));
            }
            events
        };
        for e in events { self.out.push(Out::Feed(tid.to_string(), e)); }
    }

    // ---------- backup ----------
    pub(crate) fn icons_snapshot(&self) -> Value {
        let m: serde_json::Map<String, Value> = self.tn_icons.iter().filter(|(k, _)| self.tournaments.contains_key(*k))
            .map(|(k, (_, b))| (k.clone(), json!(STANDARD.encode(b)))).collect();
        Value::Object(m)
    }
    pub(crate) fn icons_restore(&mut self, v: &Value) {
        self.tn_icons.clear();
        if let Some(o) = v.as_object() {
            for (k, b) in o {
                if !self.tournaments.contains_key(k) { continue; }
                if let Some(bytes) = b.as_str().and_then(|s| STANDARD.decode(s).ok()).filter(|b| b.len() <= ICON_MAX_BYTES) {
                    let h = crate::avatars::hash(&bytes);
                    self.tournaments.get_mut(k).unwrap()["icon"] = json!(h);
                    self.tn_icons.insert(k.clone(), (h, bytes));
                }
            }
        }
    }

    /// Forgets the push cache of tournaments that are gone.
    pub(crate) fn tn_cache_gc(&mut self) {
        let ids: HashSet<String> = self.tournaments.keys().cloned().collect();
        self.tn_cache.retain(|k, _| ids.contains(k));
        self.tn_icons.retain(|k, _| ids.contains(k));
        self.tn_pub_cache.retain(|k, _| ids.contains(k));
        let _ = num(0.0);
    }
}
