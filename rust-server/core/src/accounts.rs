// SPDX-License-Identifier: MIT
//! Accounts: registration, login, sessions, unique player IDs, persisted to a JSON file (port of accounts.js).
//! The file format is the Node server's: { players: [...], sessions: { token: { playerId, expires } } }, 1-space indent,
//! passwords as scrypt(N=16384, r=8, p=1, 64 bytes) with a 16-byte salt, both base64.
use crate::js::{f, num};
use crate::rating::{rank_for, ranks};
use crate::ranked::{reliability, with_ranked_defaults};
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use indexmap::IndexMap;
use rand::RngCore;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::PathBuf;

const ID_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SESSION_TTL_MS: f64 = 30.0 * 24.0 * 3600.0 * 1000.0;
pub const SAVE_DEBOUNCE_MS: f64 = 500.0;
/// live sessions kept per player (each login adds one; the oldest go)
pub const MAX_SESSIONS_PER_PLAYER: usize = 10;

#[derive(Debug, Clone)]
pub struct AccountError { pub code: &'static str, pub message: &'static str }
const fn aerr(code: &'static str, message: &'static str) -> AccountError { AccountError { code, message } }

/// Wall-clock ms (the Node AccountStore uses Date.now(), not the hub's injected clock).
pub fn wall_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

/// A random value for the launcher's proof (hub connect).
pub(crate) fn random_nonce() -> String {
    let mut b = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}
fn random_id() -> String {
    let mut b = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut b);
    let s: String = b.iter().map(|x| ID_ALPHABET[(*x as usize) % ID_ALPHABET.len()] as char).collect();
    format!("SC6-{}-{}", &s[..4], &s[4..])
}

fn scrypt_hash(password: &str, salt: &[u8], len: usize) -> Vec<u8> {
    let params = scrypt::Params::new(14, 8, 1, len).expect("scrypt params");
    let mut out = vec![0u8; len];
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut out).expect("scrypt");
    out
}

pub fn hash_password(password: &str) -> Value {
    let mut salt = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    let hash = scrypt_hash(password, &salt, 64);
    json!({ "salt": STANDARD.encode(salt), "hash": STANDARD.encode(hash) })
}

pub fn verify_password(password: &str, rec: &Value) -> bool {
    use subtle::ConstantTimeEq;
    let (Some(salt), Some(hash)) = (rec.get("salt").and_then(Value::as_str), rec.get("hash").and_then(Value::as_str)) else { return false };
    let (Ok(salt), Ok(expected)) = (STANDARD.decode(salt), STANDARD.decode(hash)) else { return false };
    if expected.is_empty() { return false; }
    scrypt_hash(password, &salt, expected.len()).ct_eq(&expected).into()
}

fn valid_username(u: &str) -> bool {
    (3..=16).contains(&u.len()) && u.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

pub struct AccountStore {
    pub file: Option<PathBuf>,
    pub players: IndexMap<String, Value>,
    pub by_name: HashMap<String, String>,
    pub sessions: IndexMap<String, Value>,
    /// Wall-clock ms at which a debounced save is due (saveSoon), if any.
    pub save_due: Option<f64>,
    /// Secret key for the hashes of the addresses accounts were made from (`regAddr`, addr_hash), kept in the file
    /// as `addrKey`: the file never holds a player's address itself.
    pub addr_key: Vec<u8>,
}

type R<T> = Result<T, AccountError>;

impl AccountStore {
    /// `file` = JSON file to persist to; None = memory only (tests).
    pub fn new(file: Option<PathBuf>) -> Result<Self, String> {
        let mut key = vec![0u8; 32];
        rand::thread_rng().fill_bytes(&mut key);
        let mut s = AccountStore { file, players: IndexMap::new(), by_name: HashMap::new(), sessions: IndexMap::new(), save_due: None, addr_key: key };
        if let Some(p) = s.file.clone() {
            if p.exists() { s.load(&p)?; }
        }
        Ok(s)
    }

    fn load(&mut self, p: &PathBuf) -> Result<(), String> {
        let text = std::fs::read_to_string(p).map_err(|e| format!("{}: {}", p.display(), e))?;
        let data: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("{}: {}", p.display(), e))?;
        let mut migrated = 0;
        for pl in data.get("players").and_then(Value::as_array).cloned().unwrap_or_default() {
            let mut pl = pl;
            if pl.is_object() && pl.get("ladders").is_none() { migrated += 1; }
            with_ranked_defaults(&mut pl);
            let (Some(id), Some(name)) = (pl.get("id").and_then(Value::as_str).map(String::from), pl.get("username").and_then(Value::as_str).map(str::to_lowercase)) else { continue };
            if crate::namefilter::is_blocked(&name) { eprintln!("accounts: existing account {id} has a name the filter would refuse (kept)"); }
            self.by_name.insert(name, id.clone());
            self.players.insert(id, pl);
        }
        if let Some(k) = data.get("addrKey").and_then(Value::as_str).and_then(|k| STANDARD.decode(k).ok()).filter(|k| k.len() >= 16) { self.addr_key = k; }
        let now = wall_ms();
        if let Some(Value::Object(ss)) = data.get("sessions") {
            for (tok, s) in ss { if f(s, "expires", 0.0) > now { self.sessions.insert(tok.clone(), s.clone()); } }
        }
        if migrated > 0 {
            let mut bak = p.clone().into_os_string();
            bak.push(".pre-ladders.bak");
            let bak = PathBuf::from(bak);
            if !bak.exists() { std::fs::copy(p, &bak).map_err(|e| format!("{}: {}", bak.display(), e))?; }
            eprintln!("accounts: migrated {} records to ladders (backup: {})", migrated, bak.display());
        }
        Ok(())
    }

    pub fn to_file_json(&self) -> String {
        let v = json!({
            "players": self.players.values().cloned().collect::<Vec<_>>(),
            "sessions": Value::Object(self.sessions.iter().map(|(k, v)| (k.clone(), v.clone())).collect::<Map<_, _>>()),
            "addrKey": STANDARD.encode(&self.addr_key),
        });
        let mut out = Vec::new();
        let fmt = serde_json::ser::PrettyFormatter::with_indent(b" ");
        let mut ser = serde_json::Serializer::with_formatter(&mut out, fmt);
        serde::Serialize::serialize(&v, &mut ser).unwrap();
        String::from_utf8(out).unwrap()
    }

    /// Writes the file now (atomically: temp file, then rename). Memory-only stores do nothing.
    pub fn save(&mut self) -> std::io::Result<()> {
        self.save_due = None;
        let Some(file) = self.file.clone() else { return Ok(()) };
        if let Some(dir) = file.parent() { if !dir.as_os_str().is_empty() { std::fs::create_dir_all(dir)?; } }
        let mut tmp = file.clone().into_os_string();
        tmp.push(".tmp");
        std::fs::write(&tmp, self.to_file_json())?;
        std::fs::rename(&tmp, &file)
    }

    /// Debounced save so a burst of rating updates writes once (the runtime calls `save_if_due`).
    pub fn save_soon(&mut self) {
        if self.file.is_none() || self.save_due.is_some() { return; }
        self.save_due = Some(wall_ms() + SAVE_DEBOUNCE_MS);
    }

    pub fn save_if_due(&mut self, now_wall: f64) -> std::io::Result<()> {
        match self.save_due { Some(t) if now_wall >= t => self.save(), _ => Ok(()) }
    }

    fn save_now(&mut self) { let _ = self.save(); }

    pub fn register(&mut self, username: &Value, password: &Value) -> R<(Value, String)> {
        self.register_check(username, password)?;
        let pw = hash_password(password.as_str().unwrap_or(""));
        self.register_hashed(username, password, pw)
    }

    /// The cheap part of register: name and password rules, name free. (The lobby server runs it before hashing.)
    pub fn register_check(&self, username: &Value, password: &Value) -> R<()> {
        let Some(username) = username.as_str().filter(|u| valid_username(u)) else {
            return Err(aerr("bad_username", "Name must be 3-16 letters, digits, _ or -."));
        };
        if password.as_str().filter(|p| { let n = p.encode_utf16().count(); (6..=128).contains(&n) }).is_none() {
            return Err(aerr("bad_password", "Password must be 6-128 characters."));
        }
        if crate::namefilter::is_blocked(username) { return Err(aerr("bad_name", "That name isn't allowed. Please pick another.")); }
        if self.by_name.contains_key(&username.to_lowercase()) { return Err(aerr("name_taken", "That name is already taken.")); }
        Ok(())
    }

    /// Register with a password record already hashed (hash_password, run outside the server's lock).
    pub fn register_hashed(&mut self, username: &Value, password: &Value, pw: Value) -> R<(Value, String)> {
        self.register_check(username, password)?;             // again: the name may have been taken meanwhile
        let username = username.as_str().unwrap_or("");
        let mut id = random_id();
        while self.players.contains_key(&id) { id = random_id(); }
        let mut rec = json!({
            "id": id, "username": username, "pw": pw, "created": num(wall_ms()),
            "wins": 0, "losses": 0, "casualGames": 0, "title": "Wandering Soul",
            "ladders": { "purist": crate::ladders::default_ladder(), "nhb": crate::ladders::default_ladder() },
        });
        with_ranked_defaults(&mut rec);
        self.players.insert(id.clone(), rec);
        self.by_name.insert(username.to_lowercase(), id.clone());
        let token = self.new_session(&id);
        self.save_now();
        Ok((self.public_profile(&id), token))
    }

    /// A keyed hash of a client address (scrypt with the store's secret key as salt): the same address always gives
    /// the same hash on this server, and the hash does not give the address back.
    pub fn addr_hash(&self, addr: &str) -> String {
        let params = scrypt::Params::new(10, 8, 1, 24).expect("scrypt params");
        let mut out = [0u8; 24];
        scrypt::scrypt(addr.as_bytes(), &self.addr_key, &params, &mut out).expect("scrypt");
        URL_SAFE_NO_PAD.encode(out)
    }

    /// How many existing accounts were made from the address with this hash (accounts from before the cap have none).
    pub fn accounts_from(&self, hash: &str) -> usize {
        self.players.values().filter(|p| p.get("regAddr").and_then(Value::as_str) == Some(hash)).count()
    }

    /// Erases an account for good: the record, its sessions, its name (free again), and its id in every other
    /// player's friends, requests and block lists. Saved at once.
    pub fn delete(&mut self, id: &str) -> bool {
        let Some(rec) = self.players.shift_remove(id) else { return false };
        if let Some(n) = rec.get("username").and_then(Value::as_str) { self.by_name.remove(&n.to_lowercase()); }
        self.sessions.retain(|_, s| s.get("playerId").and_then(Value::as_str) != Some(id));
        for p in self.players.values_mut() {
            for k in ["friends", "friendIn", "friendOut", "blocked"] {
                let Some(a) = p.get_mut(k).and_then(Value::as_array_mut) else { continue };
                a.retain(|v| v.as_str() != Some(id));
                if a.is_empty() { if let Some(o) = p.as_object_mut() { o.shift_remove(k); } }
            }
        }
        self.save_now();
        true
    }

    pub fn login(&mut self, username: &Value, password: &Value) -> R<(Value, String)> {
        let ok = match (self.pw_record(username), password.as_str()) { (Some(r), Some(pw)) => verify_password(pw, &r), _ => false };
        self.login_verified(username, ok)
    }

    /// The stored password record of a name, if it exists (the lobby server verifies it outside its lock).
    pub fn pw_record(&self, username: &Value) -> Option<Value> {
        let id = username.as_str().and_then(|u| self.by_name.get(&u.to_lowercase()))?;
        self.players.get(id).map(|r| r["pw"].clone())
    }

    /// Finishes a login whose password check (`ok`) was done by the caller.
    pub fn login_verified(&mut self, username: &Value, ok: bool) -> R<(Value, String)> {
        let id = username.as_str().and_then(|u| self.by_name.get(&u.to_lowercase())).cloned();
        let Some(id) = id.filter(|_| ok) else { return Err(aerr("bad_login", "Wrong name or password.")) };
        let token = self.new_session(&id);
        self.save_soon();
        Ok((self.public_profile(&id), token))
    }

    pub fn resume(&self, token: &Value) -> R<(Value, String)> {
        let s = token.as_str().and_then(|t| self.sessions.get(t));
        match s {
            Some(s) if f(s, "expires", 0.0) >= wall_ms() => {
                let pid = s.get("playerId").and_then(Value::as_str).unwrap_or("");
                Ok((self.public_profile(pid), token.as_str().unwrap().to_string()))
            }
            _ => Err(aerr("bad_session", "Session expired. Please log in.")),
        }
    }

    pub fn logout(&mut self, token: &str) { self.sessions.shift_remove(token); self.save_soon(); }

    /// The player a live session token belongs to, else None (HTTP endpoints such as POST /report).
    pub fn player_for_token(&self, token: &str) -> Option<String> {
        let s = self.sessions.get(token)?;
        if f(s, "expires", 0.0) >= wall_ms() { s.get("playerId").and_then(Value::as_str).map(String::from) } else { None }
    }

    fn new_session(&mut self, player_id: &str) -> String {
        // expired sessions go, and the player keeps only the newest MAX_SESSIONS_PER_PLAYER - 1 besides this one
        let now = wall_ms();
        self.sessions.retain(|_, s| f(s, "expires", 0.0) >= now);
        let mine: Vec<String> = self.sessions.iter().filter(|(_, s)| s.get("playerId").and_then(Value::as_str) == Some(player_id)).map(|(k, _)| k.clone()).collect();
        for k in mine.iter().take((mine.len() + 1).saturating_sub(MAX_SESSIONS_PER_PLAYER)) { self.sessions.shift_remove(k); }
        let mut b = [0u8; 24];
        rand::thread_rng().fill_bytes(&mut b);
        let token = URL_SAFE_NO_PAD.encode(b);
        self.sessions.insert(token.clone(), json!({ "playerId": player_id, "expires": num(wall_ms() + SESSION_TTL_MS) }));
        token
    }

    /// This account's launcher has seen the game run (chat, hub chat_game); kept with the account.
    pub fn mark_game(&mut self, id: &str) {
        if self.has_game(id) { return; }
        if let Some(p) = self.players.get_mut(id) { p["hasGame"] = json!(true); self.save_soon(); }
    }
    pub fn has_game(&self, id: &str) -> bool {
        let Some(p) = self.players.get(id) else { return false };
        p["hasGame"] == json!(true) || f(p, "casualGames", 0.0) > 0.0
            || crate::ladders::LADDERS.iter().any(|n| f(crate::ladders::ladder(p, n), "rankedGames", 0.0) > 0.0)
    }

    pub fn get(&self, id: &str) -> Option<&Value> { self.players.get(id) }
    pub fn get_mut(&mut self, id: &str) -> Option<&mut Value> { self.players.get_mut(id) }

    /// The record without pw/recent/filters, plus per-ladder views `ladders.{purist,nhb}` = { rating, rank, rankIndex,
    /// peakRankName, rankedGames, wins, losses, placement } and a top-level read-only mirror of Purist (rating, rank,
    /// rankIndex, peakRankName), plus reliability. Null if no such player.
    pub fn public_profile(&self, id: &str) -> Value {
        let Some(p) = self.players.get(id) else { return Value::Null };
        let mut o: Map<String, Value> = p.as_object().cloned().unwrap_or_default();
        for k in ["pw", "recent", "filters", "friends", "friendIn", "friendOut", "blocked", "regAddr", "hasGame"] { o.shift_remove(k); }
        let mut views = Map::new();
        for name in crate::ladders::LADDERS {
            let l = crate::ladders::ladder(p, name);
            let rating = f(l, "rating", 1500.0);
            let rank = rank_for(rating);
            let placement = f(l, "placementLeft", f64::NAN) > 0.0;
            let peak = l.get("peakRank").and_then(Value::as_f64).filter(|x| x.fract() == 0.0 && *x >= 0.0)
                .and_then(|x| ranks().get(x as usize)).map(|r| r.name.clone()).unwrap_or_else(|| rank.name.clone());
            views.insert(name.into(), json!({
                "rating": num(rating), "rank": if placement { "Unranked (placement)".to_string() } else { rank.name.clone() },
                "rankIndex": rank.index, "peakRankName": peak, "rankedGames": num(f(l, "rankedGames", 0.0)),
                "wins": num(f(l, "wins", 0.0)), "losses": num(f(l, "losses", 0.0)), "placement": placement,
            }));
        }
        let pu = views["purist"].clone();
        for k in ["rating", "rank", "rankIndex", "peakRankName", "rankedGames"] { o.insert(k.into(), pu[k].clone()); }   // older launchers read these
        o.insert("ladders".into(), Value::Object(views));
        o.insert("reliability".into(), reliability(p).map(num).unwrap_or(Value::Null));
        Value::Object(o)
    }
}
