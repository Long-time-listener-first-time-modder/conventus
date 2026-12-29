// SPDX-License-Identifier: MIT
//! Hub + AccountStore for the JS facades: one native object per JS AccountStore; a JS Hub reuses its store's object.
use napi_derive::napi;
use sc6_core::accounts::{AccountError, AccountStore};
use sc6_core::hub::{util::strip, Hub, HubOpts, Out};
use serde_json::{json, Value};

fn outs(v: Vec<Out>) -> Value {
    Value::Array(v.into_iter().map(|o| match o {
        Out::Ws(c, m) => json!({ "k": "ws", "c": c, "m": m }),
        Out::Udp(ep, m) => json!({ "k": "udp", "ep": ep, "m": m }),
        Out::Log(s) => json!({ "k": "log", "s": s }),
        Out::Shared(c, text) => json!({ "k": "ws", "c": c, "m": serde_json::from_str::<Value>(&text).unwrap_or(Value::Null) }),
        Out::Feed(id, e) => json!({ "k": "feed", "id": id, "m": e }),
        // never here: the JS hub hashes inline (HubOpts::defer_auth stays false)
        Out::Auth(c, _) => json!({ "k": "log", "s": format!("unexpected deferred auth for connection {c}") }),
    }).collect())
}

fn acct(r: Result<(Value, String), AccountError>) -> Value {
    match r {
        Ok((pl, t)) => json!({ "ok": { "player": pl, "token": t } }),
        Err(e) => json!({ "error": { "code": e.code, "message": e.message } }),
    }
}

#[napi(js_name = "NHub")]
pub struct NHub { h: Hub }

#[napi]
impl NHub {
    #[napi(constructor)]
    pub fn new(file: Option<String>) -> napi::Result<Self> {
        let store = AccountStore::new(file.map(Into::into)).map_err(napi::Error::from_reason)?;
        Ok(NHub { h: Hub::new(store, HubOpts::default()) })
    }
    /// { minVersion, downloadUrl, offerMs, fixedRandom, netcode }
    #[napi]
    pub fn configure(&mut self, o: Value) {
        let s = |k: &str| o.get(k).and_then(Value::as_str).map(String::from);
        self.h.min_version = s("minVersion").filter(|x| !x.is_empty());
        self.h.download_url = s("downloadUrl");
        self.h.launcher_keys = o.get("launcherKeys").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
        self.h.chat_needs_game = o.get("chatNeedsGame").and_then(Value::as_bool).unwrap_or(false);
        if let Some(ms) = o.get("offerMs").and_then(Value::as_f64).filter(|x| *x != 0.0) { self.h.offer_ms = ms; }
        self.h.fixed_random = o.get("fixedRandom").and_then(Value::as_f64);
        self.h.netcode = o.get("netcode").and_then(Value::as_i64);
    }
    #[napi] pub fn connect(&mut self, cid: f64, remote: Value, now: f64) -> Value { self.h.connect(cid as u64, remote, now); outs(self.h.drain()) }
    #[napi] pub fn disconnect(&mut self, cid: f64, now: f64) -> Value { self.h.disconnect(cid as u64, now); outs(self.h.drain()) }
    #[napi] pub fn handle(&mut self, cid: f64, msg: Value, now: f64) -> Value { self.h.handle(cid as u64, &msg, now); outs(self.h.drain()) }
    #[napi] pub fn on_udp(&mut self, pkt: Value, ep: Value, now: f64) -> Value { self.h.on_udp(&pkt, &ep, now); outs(self.h.drain()) }
    #[napi] pub fn tick(&mut self, now: f64) -> Value { self.h.tick_matchmaking(now); outs(self.h.drain()) }
    #[napi]
    pub fn start_match(&mut self, players: Vec<String>, mode: String, now: f64) -> Value {
        self.h.now = now;
        let m = self.h.start_match(players, &mode, None, None);
        json!({ "match": strip(m), "out": outs(self.h.drain()) })
    }
    #[napi] pub fn matches(&self) -> Value { Value::Object(self.h.matches.iter().map(|(k, v)| (k.clone(), strip(v.clone()))).collect()) }
    #[napi] pub fn tn_snapshot(&self) -> Value { self.h.tn_snapshot() }
    #[napi] pub fn tn_public_json(&mut self, id: String, now: f64) -> Option<String> { self.h.tn_public_json(&id, now) }
    #[napi] pub fn tn_restore(&mut self, v: Value, now: f64) -> napi::Result<u32> { self.h.tn_restore(v, now).map(|n| n as u32).map_err(napi::Error::from_reason) }
    #[napi] pub fn tournaments(&self) -> Value { Value::Object(self.h.tournaments.iter().map(|(k, v)| (k.clone(), v.clone())).collect()) }
    #[napi] pub fn queue(&self, kind: String) -> Value { json!(self.h.queues.get(&kind)) }
    #[napi] pub fn queue_push(&mut self, kind: String, entry: Value) { self.h.queues.get_mut(&kind).push(entry); }
    #[napi] pub fn online_count(&self) -> u32 { self.h.online.len() as u32 }

    // accounts
    #[napi] pub fn register(&mut self, u: Value, p: Value) -> Value { acct(self.h.accounts.register(&u, &p)) }
    #[napi] pub fn login(&mut self, u: Value, p: Value) -> Value { acct(self.h.accounts.login(&u, &p)) }
    #[napi] pub fn resume(&mut self, t: Value) -> Value { acct(self.h.accounts.resume(&t)) }
    #[napi] pub fn logout(&mut self, t: String) { self.h.accounts.logout(&t); }
    #[napi] pub fn player_for_token(&self, t: Value) -> Option<String> { t.as_str().and_then(|t| self.h.accounts.player_for_token(t)) }
    #[napi] pub fn public_profile(&self, id: String) -> Value { self.h.accounts.public_profile(&id) }
    #[napi] pub fn account_get(&self, id: String) -> Value { self.h.accounts.get(&id).cloned().unwrap_or(Value::Null) }
    #[napi] pub fn account_ids(&self) -> Vec<String> { self.h.accounts.players.keys().cloned().collect() }
    #[napi]
    pub fn account_set(&mut self, id: String, key: String, value: Option<Value>) {
        if let Some(r) = self.h.accounts.get_mut(&id).and_then(Value::as_object_mut) { r.insert(key, value.unwrap_or(Value::Null)); }
        self.h.boards.clear();
    }
    #[napi]
    pub fn account_delete(&mut self, id: String, key: String) {
        if let Some(r) = self.h.accounts.get_mut(&id).and_then(Value::as_object_mut) { r.shift_remove(&key); }
        self.h.boards.clear();
    }
    #[napi] pub fn save(&mut self) -> napi::Result<()> { self.h.accounts.save().map_err(|e| napi::Error::from_reason(e.to_string())) }
    #[napi] pub fn save_soon(&mut self) { self.h.accounts.save_soon(); }
}
