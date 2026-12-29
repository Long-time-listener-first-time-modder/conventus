// SPDX-License-Identifier: MIT
//! Friends: requests by player name, accept / decline / cancel / remove, block, and the list with online status.
//! Stored on the player record (so in the accounts file): `friends`, `friendIn` (requests to me), `friendOut`
//! (requests I sent), `blocked`, each an array of player ids. Never part of a public profile (accounts.rs strips them).
use super::*;

pub(crate) const FRIENDS_MAX: usize = 200;
/// pending requests in each direction, and blocked players
pub(crate) const FRIEND_PENDING_MAX: usize = 50;
pub(crate) const BLOCKED_MAX: usize = 200;
/// friend requests per player per FRIEND_WINDOW_MS (each one writes the accounts file and notifies the target)
pub(crate) const FRIEND_WINDOW_MS: f64 = 60_000.0;
pub(crate) const FRIEND_MAX_IN_WINDOW: usize = 8;

pub(crate) fn fids(p: &Value, k: &str) -> Vec<String> {
    p.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}
fn fset(p: &mut Value, k: &str, v: Vec<String>) {
    if v.is_empty() { if let Some(o) = p.as_object_mut() { o.shift_remove(k); } } else { p[k] = json!(v); }
}
fn fadd(p: &mut Value, k: &str, id: &str) {
    let mut v = fids(p, k);
    if !v.iter().any(|x| x == id) { v.push(id.to_string()); fset(p, k, v); }
}
fn fdel(p: &mut Value, k: &str, id: &str) {
    let v = fids(p, k);
    if v.iter().any(|x| x == id) { fset(p, k, v.into_iter().filter(|x| x != id).collect()); }
}

impl Hub {
    fn frec(&self, pid: &str, k: &str) -> Vec<String> { self.accounts.get(pid).map(|p| fids(p, k)).unwrap_or_default() }
    fn fedit(&mut self, pid: &str, f: impl FnOnce(&mut Value)) { if let Some(p) = self.accounts.get_mut(pid) { f(p); } }

    pub(crate) fn are_friends(&self, a: &str, b: &str) -> bool { self.frec(a, "friends").iter().any(|x| x == b) }

    /// What a player is doing: offline, menu, queue, match or tournament.
    pub(crate) fn presence(&self, pid: &str) -> &'static str {
        if !self.online.contains_key(pid) { return "offline"; }
        if self.in_active_match(pid).is_some() { return "match"; }
        if self.tn_busy(pid).is_some() { return "tournament"; }
        if self.queues.casual.iter().chain(self.queues.ranked.iter()).any(|e| e["playerId"].as_str() == Some(pid)) { return "queue"; }
        "menu"
    }

    fn name_ref(&self, pid: &str) -> Value { json!({ "id": pid, "username": self.name(pid) }) }

    fn friend_card(&self, pid: &str) -> Value {
        let mut v = self.member_view(Some(pid));
        let st = self.presence(pid);
        v["online"] = json!(st != "offline");
        v["status"] = json!(st);
        v
    }

    pub(crate) fn friend_list_msg(&self, pid: &str) -> Value {
        let mut friends: Vec<Value> = self.frec(pid, "friends").iter().filter(|i| self.accounts.get(i).is_some()).map(|i| self.friend_card(i)).collect();
        friends.sort_by_key(|f| (!f["online"].as_bool().unwrap_or(false), f["username"].as_str().unwrap_or("").to_lowercase()));
        let refs = |k: &str| -> Vec<Value> { self.frec(pid, k).iter().filter(|i| self.accounts.get(i).is_some()).map(|i| self.name_ref(i)).collect() };
        json!({ "t": "friend.list", "friends": friends, "incoming": refs("friendIn"), "outgoing": refs("friendOut"), "blocked": refs("blocked"), "max": FRIENDS_MAX })
    }

    /// What a player's friend lists hold (to tell whether a request changed anything for them).
    fn flinks(&self, pid: &str) -> [Vec<String>; 4] { ["friends", "friendIn", "friendOut", "blocked"].map(|k| self.frec(pid, k)) }

    /// After a decline / cancel / remove / block: save and tell each side only when their lists changed. These name any
    /// player and used to push the target's list every time, even with no link between them: a flood filled the
    /// target's send queue until the server dropped them, a forfeit in a running ranked or tournament game (security
    /// review 2026-12-21). The sender always gets their own list.
    fn friend_changed(&mut self, me: &str, other: &str, before: ([Vec<String>; 4], [Vec<String>; 4])) {
        let (mine, theirs) = (self.flinks(me) != before.0, self.flinks(other) != before.1);
        if mine || theirs { self.accounts.save_soon(); }
        self.push_friend_list(me);
        if theirs { self.push_friend_list(other); }
    }

    fn push_friend_list(&mut self, pid: &str) {
        if !self.online.contains_key(pid) { return; }
        let m = self.friend_list_msg(pid);
        self.to_player(pid, m);
    }

    fn friend_slow(&mut self, pid: &str) -> HR {
        let now = self.now;
        let ts = self.friend_times.entry(pid.to_string()).or_default();
        ts.retain(|t| now - t < FRIEND_WINDOW_MS);
        if ts.len() >= FRIEND_MAX_IN_WINDOW { return Err(herr("slow_down", "You are sending friend requests too fast.")); }
        ts.push(now);
        Ok(())
    }

    fn friend_target(&self, m: &Value) -> Result<String, HubErr> {
        if let Some(n) = m.get("name").and_then(Value::as_str) {
            return self.accounts.by_name.get(&n.trim().to_lowercase()).cloned().ok_or_else(|| herr("no_player", "No player with that name."));
        }
        if let Some(i) = m.get("id").and_then(Value::as_str) { if self.accounts.get(i).is_some() { return Ok(i.to_string()); } }
        Err(herr("no_player", "No player with that name."))
    }

    fn drop_links(&mut self, a: &str, b: &str) {
        for (x, y) in [(a, b), (b, a)] {
            self.fedit(x, |p| { for k in ["friends", "friendIn", "friendOut"] { fdel(p, k, y); } });
        }
    }

    fn make_friends(&mut self, a: &str, b: &str) {
        self.drop_links(a, b);
        self.fedit(a, |p| fadd(p, "friends", b));
        self.fedit(b, |p| fadd(p, "friends", a));
    }

    pub(crate) fn on_friend_list(&mut self, cid: u64) -> HR {
        let me = self.me(cid);
        let m = self.friend_list_msg(&me);
        self.send(cid, m);
        Ok(())
    }

    pub(crate) fn on_friend_request(&mut self, cid: u64, m: &Value) -> HR {
        let me = self.me(cid);
        self.friend_slow(&me)?;
        let to = self.friend_target(m)?;
        if to == me { return Err(herr("bad_target", "That is you.")); }
        if self.frec(&me, "blocked").contains(&to) { return Err(herr("blocked", "You blocked this player. Unblock them first.")); }
        if self.frec(&me, "friends").contains(&to) { return Err(herr("already_friends", "You are already friends.")); }
        if self.frec(&me, "friendOut").contains(&to) { return Err(herr("already_requested", "You already asked this player.")); }
        // they asked me first: that is a yes
        if self.frec(&me, "friendIn").contains(&to) { return self.friend_accept_of(cid, &me, &to); }
        if self.frec(&me, "friends").len() >= FRIENDS_MAX { return Err(herr("friends_full", "Your friends list is full.")); }
        if self.frec(&me, "friendOut").len() >= FRIEND_PENDING_MAX { return Err(herr("too_many_requests", "Too many pending requests. Wait for answers or cancel some.")); }
        if self.frec(&to, "friends").len() >= FRIENDS_MAX { return Err(herr("friends_full", "That player's friends list is full.")); }
        let to_ref = self.name_ref(&to);
        // a player who blocked me, or whose inbox is full, is not told: I see "requested" like any other
        let silent = self.frec(&to, "blocked").contains(&me) || self.frec(&to, "friendIn").len() >= FRIEND_PENDING_MAX;
        if !silent {
            self.fedit(&me, |p| fadd(p, "friendOut", &to));
            self.fedit(&to, |p| fadd(p, "friendIn", &me));
            self.accounts.save_soon();
            let from = self.friend_card(&me);
            self.to_player(&to, json!({ "t": "friend.request", "from": from }));
            self.push_friend_list(&to);
        }
        self.send(cid, json!({ "t": "friend.requested", "player": to_ref }));
        self.push_friend_list(&me);
        Ok(())
    }

    fn friend_accept_of(&mut self, cid: u64, me: &str, from: &str) -> HR {
        if self.frec(me, "friends").len() >= FRIENDS_MAX { return Err(herr("friends_full", "Your friends list is full.")); }
        if self.frec(from, "friends").len() >= FRIENDS_MAX { return Err(herr("friends_full", "That player's friends list is full.")); }
        self.make_friends(me, from);
        self.accounts.save_soon();
        let (a, b) = (self.friend_card(me), self.friend_card(from));
        self.send(cid, json!({ "t": "friend.added", "player": b }));
        self.to_player(from, json!({ "t": "friend.added", "player": a }));
        self.push_friend_list(me);
        self.push_friend_list(from);
        Ok(())
    }

    pub(crate) fn on_friend_accept(&mut self, cid: u64, m: &Value) -> HR {
        let me = self.me(cid);
        let from = self.friend_target(m)?;
        if !self.frec(&me, "friendIn").contains(&from) { return Err(herr("no_request", "That player has not asked to be your friend.")); }
        self.friend_accept_of(cid, &me, &from)
    }

    pub(crate) fn on_friend_decline(&mut self, cid: u64, m: &Value) -> HR {
        let me = self.me(cid);
        let from = self.friend_target(m)?;
        let before = (self.flinks(&me), self.flinks(&from));
        self.fedit(&me, |p| fdel(p, "friendIn", &from));
        self.fedit(&from, |p| fdel(p, "friendOut", &me));
        self.friend_changed(&me, &from, before);
        Ok(())
    }

    pub(crate) fn on_friend_cancel(&mut self, cid: u64, m: &Value) -> HR {
        let me = self.me(cid);
        let to = self.friend_target(m)?;
        let before = (self.flinks(&me), self.flinks(&to));
        self.fedit(&me, |p| fdel(p, "friendOut", &to));
        self.fedit(&to, |p| fdel(p, "friendIn", &me));
        self.friend_changed(&me, &to, before);
        Ok(())
    }

    pub(crate) fn on_friend_remove(&mut self, cid: u64, m: &Value) -> HR {
        let me = self.me(cid);
        let id = self.friend_target(m)?;
        let before = (self.flinks(&me), self.flinks(&id));
        self.drop_links(&me, &id);
        self.friend_changed(&me, &id, before);
        Ok(())
    }

    pub(crate) fn on_friend_block(&mut self, cid: u64, m: &Value) -> HR {
        let me = self.me(cid);
        let id = self.friend_target(m)?;
        if id == me { return Err(herr("bad_target", "That is you.")); }
        if !self.frec(&me, "blocked").contains(&id) && self.frec(&me, "blocked").len() >= BLOCKED_MAX { return Err(herr("blocked_full", "Your block list is full.")); }
        let before = (self.flinks(&me), self.flinks(&id));
        self.drop_links(&me, &id);
        self.fedit(&me, |p| fadd(p, "blocked", &id));
        self.friend_changed(&me, &id, before);
        Ok(())
    }

    pub(crate) fn on_friend_unblock(&mut self, cid: u64, m: &Value) -> HR {
        let me = self.me(cid);
        let id = self.friend_target(m)?;
        let before = (self.flinks(&me), self.flinks(&id));
        self.fedit(&me, |p| fdel(p, "blocked", &id));
        self.friend_changed(&me, &id, before);
        Ok(())
    }
}
