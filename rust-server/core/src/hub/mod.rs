// SPDX-License-Identifier: MIT
//! Hub: all lobby / chat / matchmaking / character-select / match state (port of hub.js + tournament-hub.js).
//! Transport-agnostic: the server binary feeds it WebSocket and UDP messages; tests feed it directly. All output goes
//! to an outbox (`drain`). The clock is passed in on every call (`now`, ms); nothing here sleeps or does I/O except
//! the account store's own file saves.
pub mod util;
mod lobby;
mod mm;
mod matches;
mod tourney;
mod friends;
pub mod tn_roles;
mod tn_voice;
pub mod tn_scale;

use crate::accounts::{AccountError, AccountStore};
use crate::rating::{rank_for, tier_for};
use crate::roster;
use crate::tournament::TournamentError;
use indexmap::IndexMap;
use rand::Rng;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
pub use util::compare_versions;
use util::*;

pub(crate) const CHAT_MAX: usize = 240;
pub(crate) const LOBBY_NAME_MAX: usize = 32;
/// Fighters a lobby may hold (spectators are not counted).
pub(crate) const LOBBY_FIGHTERS_MAX: f64 = 50.0;
/// Everyone in one lobby, fighters and spectators: a ceiling so one lobby's updates stay small.
pub(crate) const LOBBY_MEMBERS_MAX: usize = 150;
/// A lobby with more members than this is big: its member list goes out at most once per LOBBY_PUSH_MS, chat is in
/// slow mode (one line per person per SLOW_MODE_MS) and joins / leaves post no chat line.
pub(crate) const BIG_LOBBY: usize = 16;
pub(crate) const LOBBY_PUSH_MS: f64 = 1000.0;
pub(crate) const SLOW_MODE_MS: f64 = 4000.0;
/// Chat lines one lobby may carry per LOBBY_CHAT_WINDOW_MS (all senders together), so it stays readable.
pub(crate) const LOBBY_CHAT_WINDOW_MS: f64 = 5000.0;
pub(crate) const LOBBY_CHAT_MAX_IN_WINDOW: usize = 10;
pub(crate) const SELECT_SECONDS: f64 = 45.0;
pub(crate) const CONNECT_SECONDS: f64 = 30.0;
/// Once both fighters are in and the stage picker has not chosen yet: this long, then a random stage.
pub(crate) const STAGE_SECONDS: f64 = 15.0;
pub(crate) const LOST_WAIT_MS: f64 = 20_000.0;
pub(crate) const REPORT_WAIT_MS: f64 = 90_000.0;
pub(crate) const REMATCH_WAIT_MS: f64 = 170_000.0;
pub(crate) const REMATCH_VOID_MS: f64 = 20_000.0;
pub(crate) const MATCH_MAX_MS: f64 = 30.0 * 60_000.0;
pub(crate) const RANKED_RATED_ROUNDS: f64 = 3.0;
pub(crate) const CHAT_WINDOW_MS: f64 = 10_000.0;
pub(crate) const CHAT_MAX_IN_WINDOW: usize = 8;
/// lobby challenges per connection per CHAT_WINDOW_MS (each posts a system line to the whole lobby)
pub(crate) const CHALLENGE_MAX_IN_WINDOW: usize = 4;
/// requests that send an update to other players (lobby queue and joins, tournament join / leave / check-in, queue
/// searches, select-screen hovers) per player per FANOUT_WINDOW_MS (findings PA-12)
pub(crate) const FANOUT_WINDOW_MS: f64 = 1000.0;
pub(crate) const FANOUT_MAX_IN_WINDOW: usize = 8;
/// other players' profiles a player may open per PROFILE_LOOK_WINDOW_MS
pub(crate) const PROFILE_LOOK_WINDOW_MS: f64 = 60_000.0;
pub(crate) const PROFILE_LOOK_MAX_IN_WINDOW: usize = 30;
/// lobby.net: at most one change of a member's ping / connection type per this many ms (pushed to the whole lobby)
pub(crate) const LOBBY_NET_MIN_MS: f64 = 5_000.0;
/// rendezvous: a player's unchanged address re-sends the peer message to both players at most this often
pub(crate) const PEER_RESEND_MS: f64 = 1_000.0;
/// ... and when an address changed, at most this often (a sender could alternate its "local" field)
pub(crate) const PEER_CHANGE_MS: f64 = 250.0;
/// login / register attempts per connection (each costs a scrypt hash under the hub lock)
pub(crate) const AUTH_WINDOW_MS: f64 = 30_000.0;
pub(crate) const AUTH_MAX_IN_WINDOW: usize = 5;
/// wrong passwords per account before it is locked for the rest of the window (brute force, from any connection)
pub(crate) const LOGIN_FAIL_WINDOW_MS: f64 = 10.0 * 60_000.0;
pub(crate) const LOGIN_FAIL_MAX: usize = 10;
/// new accounts per client address per REGISTER_WINDOW_MS (each one rewrites the accounts file; findings PA-4)
pub(crate) const REGISTER_WINDOW_MS: f64 = 60.0 * 60_000.0;
pub(crate) const REGISTER_MAX_PER_ADDR: usize = 5;
/// accounts that may exist at once from one client address (counted by `regAddr`; deleting one frees its place)
pub(crate) const ACCOUNTS_PER_ADDR: usize = 5;
pub const OFFER_MS: f64 = 15_000.0;
pub(crate) const PROBE_MS: f64 = 2_000.0;
pub(crate) const PROBE_LINK_MS: f64 = 5_000.0;
pub(crate) const PROBE_SLACK_MS: f64 = 1_000.0;
pub(crate) const PAIR_CACHE_MS: f64 = 600_000.0;
pub(crate) const DECLINE_BLOCK_MS: f64 = 600_000.0;

pub struct Conn {
    /// the build stamp the launcher sent at login / register / resume (0 = none: an older launcher)
    pub netcode: i64,
    /// what the launcher must sign (launcher_keys), and whether it did
    pub nonce: String, pub proven: bool,
    pub id: u64, pub player_id: Option<String>, pub lobby_id: Option<String>, pub chat_times: Vec<f64>, pub remote: Value,
    /// times of this connection's login / register attempts (AUTH_WINDOW_MS)
    pub auth_times: Vec<f64>,
    /// the session token this connection logged in with (revoked by logout)
    pub token: Option<String>,
    /// times of this connection's lobby challenges (CHALLENGE_MAX_IN_WINDOW per CHAT_WINDOW_MS)
    pub challenge_times: Vec<f64>,
    /// times of this connection's requests that send updates to others (FANOUT_MAX_IN_WINDOW per FANOUT_WINDOW_MS)
    pub fanout_times: Vec<f64>,
    /// time of this connection's last wrong lobby password (one guess a second, findings PA-7)
    pub pw_guess: f64,
    /// the launcher takes tournament deltas (sent caps ["tn.delta"] at login / register / resume)
    pub tn_delta: bool,
}

#[derive(Debug, Clone)]
pub enum Out {
    /// A WebSocket message for a connection.
    Ws(u64, Value),
    /// A UDP datagram for an endpoint `{ address, port }`.
    Udp(Value, Value),
    Log(String),
    /// Password work (scrypt) for a connection, to run outside the hub's lock; finish with `Hub::auth_done`.
    /// Only with `HubOpts::defer_auth`.
    Auth(u64, AuthJob),
    /// The same text for many connections (a big tournament's update), serialized once.
    Shared(u64, std::sync::Arc<String>),
    /// A live feed event of a public tournament (tournament id, event) for /tournament/<id>/live listeners.
    Feed(String, Value),
}

/// Password hashing a login or register needs (see Out::Auth).
#[derive(Debug, Clone)]
pub enum AuthJob {
    /// verify `msg.password` against `rec` (None: no such name)
    Login { msg: Value, rec: Option<Value> },
    /// hash `msg.password` for a new account
    Register { msg: Value },
}

/// The outcome of an AuthJob: whether the password matched, or the new password record.
#[derive(Debug, Clone)]
pub enum AuthResult { Login(bool), Register(Value) }

/// This build's stamp (version guard). Bump with SC6_NETCODE (hook/sc6hook.c), MOD_NETCODE (main.lua) and NETCODE
/// (bridge/src/config.js) whenever the netcode, input format, control files or the bridge protocol change.
pub const NETCODE: i64 = 1;
pub const UPDATE_REQUIRED_MSG: &str = "Update required: a newer Conventus is out. Download it from GitHub to play online matches.";
pub const SERVER_OUTDATED_MSG: &str = "This lobby server runs an older Conventus than your launcher. Online matches are off until the server is updated.";

pub const NOT_OFFICIAL_MSG: &str = "This server only accepts the official Conventus launcher. Please install it from the Conventus releases page.";

#[derive(Debug, Clone)]
pub struct HubErr { pub code: String, pub message: String }
pub(crate) fn herr(code: &str, message: &str) -> HubErr { HubErr { code: code.into(), message: message.into() } }
impl From<AccountError> for HubErr { fn from(e: AccountError) -> Self { herr(e.code, e.message) } }
impl From<TournamentError> for HubErr { fn from(e: TournamentError) -> Self { HubErr { code: e.code.into(), message: e.message } } }
pub(crate) type HR = Result<(), HubErr>;

#[derive(Debug, Clone, Default)]
pub struct HubOpts {
    /// The version guard: launchers must send this netcode to matchmake (the lobby server binary passes NETCODE).
    /// None = no gate (unit tests that predate it).
    pub netcode: Option<i64>,
    pub min_version: Option<String>,
    pub download_url: Option<String>,
    /// Only launchers that prove one of these keys get in (the official launcher, bridge/src/launcherproof.js). Empty = any.
    pub launcher_keys: Vec<String>,
    /// Chat only for accounts whose launcher has seen the game run.
    pub chat_needs_game: bool,
    pub offer_ms: Option<f64>,
    /// Tests: a fixed value for every Math.random() call. None = real randomness.
    pub fixed_random: Option<f64>,
    /// The lobby server: login / register hand their scrypt work out (Out::Auth) instead of hashing under the lock.
    pub defer_auth: bool,
}

#[derive(Default)]
pub struct Queues { pub casual: Vec<Value>, pub ranked: Vec<Value> }
impl Queues {
    pub fn get(&self, mode: &str) -> &Vec<Value> { if mode == "ranked" { &self.ranked } else { &self.casual } }
    pub fn get_mut(&mut self, mode: &str) -> &mut Vec<Value> { if mode == "ranked" { &mut self.ranked } else { &mut self.casual } }
}

pub struct Hub {
    pub accounts: AccountStore,
    pub netcode: Option<i64>,
    pub min_version: Option<String>,
    pub download_url: Option<String>,
    pub launcher_keys: Vec<String>,
    pub chat_needs_game: bool,
    pub offer_ms: f64,
    pub fixed_random: Option<f64>,
    pub defer_auth: bool,
    /// The clock for the call in progress (set by every entry point).
    pub now: f64,
    pub conns: IndexMap<u64, Conn>,
    pub online: IndexMap<String, u64>,
    pub lobbies: IndexMap<String, Value>,
    pub queues: Queues,
    pub probes: IndexMap<String, Value>,
    pub offers: IndexMap<String, Value>,
    pub pair_info: IndexMap<String, Value>,
    pub blocks: IndexMap<String, f64>,
    pub matches: IndexMap<String, Value>,
    /// match id -> frames waiting for a gap to be filled (JS m.inputPend, a Map)
    pub input_pend: HashMap<String, BTreeMap<i64, Value>>,
    /// match / probe id -> when match.peer / probe.peer last went to its players (on_udp; security review 2026-12-21)
    pub peer_sent: HashMap<String, f64>,
    pub tournaments: IndexMap<String, Value>,
    /// lower-case username -> times of recent wrong passwords (LOGIN_FAIL_WINDOW_MS)
    pub login_fails: HashMap<String, Vec<f64>>,
    /// client address -> times of accounts registered from it (REGISTER_WINDOW_MS)
    pub register_times: HashMap<String, Vec<f64>>,
    /// player id -> (chat, challenge, fan-out times) kept while offline, so reconnecting does not reset the flood limits
    pub floods: HashMap<String, (Vec<f64>, Vec<f64>, Vec<f64>)>,
    /// player id -> times of their recent tn.rtc voice messages (tn_voice::RTC_WINDOW_MS)
    pub rtc_times: HashMap<String, Vec<f64>>,
    /// match id -> (sp.au packets it may still pass on, time of the last one): the commentary budget per game
    pub au_budget: HashMap<String, (f64, f64)>,
    /// player id -> (times of invite code tries in the last minute, locked until)
    pub code_tries: HashMap<String, (Vec<f64>, f64)>,
    /// player id -> times of their recent friend requests (FRIEND_WINDOW_MS)
    pub friend_times: HashMap<String, Vec<f64>>,
    /// stats changed since the last tick (broadcast_stats)
    pub stats_due: bool,
    /// lobby id -> (member list changed since its last push, time of that push): big lobbies push at most once a second
    pub lobby_push: HashMap<String, (bool, f64)>,
    /// lobby id -> times of its recent chat lines (LOBBY_CHAT_MAX_IN_WINDOW)
    pub lobby_chat: HashMap<String, Vec<f64>>,
    /// player -> time of their last line in a big lobby (slow mode)
    pub chat_last: HashMap<String, f64>,
    /// ladder -> its leaderboard top 50; cleared when a rating or a shown profile changes (findings PA-13)
    pub boards: HashMap<&'static str, Value>,
    /// player id -> times they opened another player's profile (PROFILE_LOOK_WINDOW_MS): nobody pages through every id
    pub profile_looks: HashMap<String, Vec<f64>>,
    /// tournament id -> the last pushed view and who holds it (tn_scale: deltas)
    pub tn_cache: HashMap<String, tn_scale::TnCache>,
    /// tournament id -> (hash, bytes) of its icon (big tournaments)
    pub tn_icons: HashMap<String, (String, Vec<u8>)>,
    /// tournament id -> times its icon changed
    pub icon_times: HashMap<String, Vec<f64>>,
    /// tournament id -> (built at, JSON) of its public bracket
    pub tn_pub_cache: HashMap<String, (f64, String)>,
    /// big tournaments with a change not yet pushed, and when each was last pushed (tn_push)
    pub tn_dirty: std::collections::HashSet<String>,
    pub tn_last_push: HashMap<String, f64>,
    pub out: Vec<Out>,
}

impl Hub {
    pub fn new(accounts: AccountStore, o: HubOpts) -> Hub {
        Hub {
            accounts, netcode: o.netcode, min_version: o.min_version.filter(|s| !s.is_empty()), download_url: o.download_url, launcher_keys: o.launcher_keys, chat_needs_game: o.chat_needs_game,
            offer_ms: o.offer_ms.filter(|x| *x != 0.0 && !x.is_nan()).unwrap_or(OFFER_MS), fixed_random: o.fixed_random, defer_auth: o.defer_auth, now: 0.0,
            conns: IndexMap::new(), online: IndexMap::new(), lobbies: IndexMap::new(), queues: Queues::default(),
            probes: IndexMap::new(), offers: IndexMap::new(), pair_info: IndexMap::new(), blocks: IndexMap::new(),
            matches: IndexMap::new(), input_pend: HashMap::new(), peer_sent: HashMap::new(), tournaments: IndexMap::new(), login_fails: HashMap::new(), register_times: HashMap::new(), floods: HashMap::new(), rtc_times: HashMap::new(), au_budget: HashMap::new(), code_tries: HashMap::new(), friend_times: HashMap::new(), stats_due: false, lobby_push: HashMap::new(), lobby_chat: HashMap::new(), chat_last: HashMap::new(), boards: HashMap::new(), profile_looks: HashMap::new(), tn_cache: HashMap::new(), tn_icons: HashMap::new(), icon_times: HashMap::new(), tn_pub_cache: HashMap::new(), tn_dirty: Default::default(), tn_last_push: HashMap::new(), out: Vec::new(),
        }
    }

    pub fn drain(&mut self) -> Vec<Out> { std::mem::take(&mut self.out) }
    pub(crate) fn random(&self) -> f64 { self.fixed_random.unwrap_or_else(|| rand::thread_rng().gen::<f64>()) }
    pub(crate) fn log(&mut self, s: String) { self.out.push(Out::Log(s)); }
    pub(crate) fn send(&mut self, cid: u64, v: Value) { self.out.push(Out::Ws(cid, strip(v))); }
    pub(crate) fn udp_send(&mut self, ep: Value, v: Value) { self.out.push(Out::Udp(ep, strip(v))); }
    pub(crate) fn to_player(&mut self, pid: &str, v: Value) {
        if let Some(cid) = self.online.get(pid).copied() { if self.conns.contains_key(&cid) { self.send(cid, v); } }
    }
    pub(crate) fn pid_of(&self, cid: u64) -> Option<String> { self.conns.get(&cid).and_then(|c| c.player_id.clone()) }
    pub(crate) fn me(&self, cid: u64) -> String { self.pid_of(cid).unwrap_or_default() }

    // ---------- connection lifecycle ----------
    pub fn connect(&mut self, cid: u64, remote: Value, now: f64) {
        self.now = now;
        let nonce = (!self.launcher_keys.is_empty()).then(crate::accounts::random_nonce);
        self.conns.insert(cid, Conn { netcode: 0, nonce: nonce.clone().unwrap_or_default(), proven: nonce.is_none(), id: cid, player_id: None, lobby_id: None, chat_times: vec![], remote, auth_times: vec![], token: None, challenge_times: vec![], fanout_times: vec![], pw_guess: f64::NEG_INFINITY, tn_delta: false });
        self.send(cid, match nonce {
            Some(n) => json!({ "t": "hello", "roster": roster::roster_json(), "version": 1, "nonce": n }),
            None => json!({ "t": "hello", "roster": roster::roster_json(), "version": 1 }),
        });
    }

    pub fn disconnect(&mut self, cid: u64, now: f64) {
        self.now = now;
        let Some(c) = self.conns.get(&cid) else { return };
        if c.player_id.is_some() { self.go_offline(cid); }
        self.conns.shift_remove(&cid);
    }

    pub(crate) fn go_offline(&mut self, cid: u64) {
        let Some(pid) = self.pid_of(cid) else { return };
        self.leave_queue(&pid);
        if self.conns[&cid].lobby_id.is_some() { self.leave_lobby(cid); }
        let ids: Vec<String> = self.matches.keys().cloned().collect();
        for id in ids {
            let Some(m) = self.matches.get(&id) else { continue };
            let inm = incl_s(&m["players"], &pid);
            if inm && m["phase"] != "done" { self.abort_match(&id, "opponent_left", Some(&pid)); }
            else if inm && t(&m["rematchDeadline"]) && !t(&m["next"]) && !t(&m["rematchOff"]) { self.rematch_off(&id, "left", Some(&pid)); }
        }
        if self.online.get(&pid) == Some(&cid) { self.online.shift_remove(&pid); }
        if let Some(c) = self.conns.get_mut(&cid) {
            c.player_id = None;
            // the flood limits belong to the player: kept for their next connection (findings PA-5)
            let times = (std::mem::take(&mut c.chat_times), std::mem::take(&mut c.challenge_times), std::mem::take(&mut c.fanout_times));
            self.floods.insert(pid.clone(), times);
        }
        self.broadcast_stats();
    }

    // ---------- message routing ----------
    pub fn handle(&mut self, cid: u64, msg: &Value, now: f64) {
        self.now = now;
        if !self.conns.contains_key(&cid) { return; }
        let Some(tt) = msg.get("t").and_then(Value::as_str) else { return };
        let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.route(cid, tt, msg)));
        match res {
            Ok(Ok(())) => {}
            Ok(Err(e)) => self.err(cid, &e.code, &e.message, msg),
            Err(_) => self.err(cid, "server", "Server error.", msg),
        }
        self.flush_tournaments();
        self.flush_lobbies();
    }

    fn route(&mut self, cid: u64, tt: &str, m: &Value) -> HR {
        if tt == "launcher.proof" { self.on_launcher_proof(cid, m); return Ok(()); }
        if tt != "ping" && !self.proven(cid) {
            // an official launcher from before the proof is only out of date
            if matches!(tt, "register" | "login" | "resume") && !self.version_ok(cid, m) { return Ok(()); }
            return Err(herr("not_official", NOT_OFFICIAL_MSG));
        }
        let auth_free = matches!(tt, "register" | "login" | "resume" | "ping");
        if !auth_free && self.pid_of(cid).is_none() { self.err(cid, "not_logged_in", "Log in first.", m); return Ok(()); }
        if matches!(tt, "register" | "login" | "resume") {
            let n = m.get("netcode").and_then(Value::as_i64).unwrap_or(0);
            let delta = m["caps"].as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some("tn.delta")));
            if let Some(c) = self.conns.get_mut(&cid) { c.netcode = n; c.tn_delta = delta; }
        }
        let plays = matches!(tt, "mm.queue" | "lobby.queue" | "lobby.challenge" | "tn.join" | "tn.code" | "tn.checkin" | "tn.ready" | "match.rematch")
            || (tt == "lobby.answer" && m.get("accept").and_then(Value::as_bool) == Some(true));
        if plays {
            self.netcode_ok(cid)?;
        }
        let name = tt.replacen('.', "_", 1);
        match name.as_str() {
            "ping" => { self.send(cid, json!({ "t": "pong", "ts": opt(m.get("ts")) })); Ok(()) }
            "register" => {
                if !self.version_ok(cid, m) { return Ok(()); }
                self.auth_slow(cid)?;
                self.accounts.register_check(&m["username"], &m["password"])?;
                self.register_slow(cid)?;
                if self.defer_auth { self.out.push(Out::Auth(cid, AuthJob::Register { msg: m.clone() })); return Ok(()); }
                let r = self.accounts.register(&m["username"], &m["password"])?;
                self.note_reg_addr(cid, &r.0);
                self.authed(cid, r);
                Ok(())
            }
            "game_seen" => { let pid = self.me(cid); self.accounts.mark_game(&pid); Ok(()) }
            "account_delete" => self.on_account_delete(cid, m),
            "login" => {
                if !self.version_ok(cid, m) { return Ok(()); }
                self.auth_slow(cid)?;
                self.login_unlocked(cid, m)?;
                if self.defer_auth {
                    let rec = self.accounts.pw_record(&m["username"]);
                    self.out.push(Out::Auth(cid, AuthJob::Login { msg: m.clone(), rec }));
                    return Ok(());
                }
                let ok = match (self.accounts.pw_record(&m["username"]), m["password"].as_str()) {
                    (Some(r), Some(pw)) => crate::accounts::verify_password(pw, &r), _ => false };
                let r = self.login_finish(cid, m, ok)?;
                self.authed(cid, r);
                Ok(())
            }
            "resume" => { if self.version_ok(cid, m) { let r = self.accounts.resume(&m["token"])?; self.authed(cid, r); } Ok(()) }
            "logout" => {
                if let Some(tok) = self.conns.get_mut(&cid).and_then(|c| c.token.take()) { self.accounts.logout(&tok); }
                self.go_offline(cid); self.send(cid, json!({ "t": "logged_out" })); Ok(()) }
            "friend_list" => self.on_friend_list(cid),
            "friend_request" => self.on_friend_request(cid, m),
            "friend_accept" => self.on_friend_accept(cid, m),
            "friend_decline" => self.on_friend_decline(cid, m),
            "friend_cancel" => self.on_friend_cancel(cid, m),
            "friend_remove" => self.on_friend_remove(cid, m),
            "friend_block" => self.on_friend_block(cid, m),
            "friend_unblock" => self.on_friend_unblock(cid, m),
            "profile" => self.on_profile(cid, m),
            "profile_set" => self.on_profile_set(cid, m),
            "leaderboard" => { self.on_leaderboard(cid, m); Ok(()) }
            "lobby_list" => { self.on_lobby_list(cid); Ok(()) }
            "lobby_create" => { self.on_lobby_create(cid, m); Ok(()) }
            "lobby_join" => self.on_lobby_join(cid, m),
            "lobby_leave" => { if self.conns[&cid].lobby_id.is_some() { self.leave_lobby(cid); } self.send(cid, json!({ "t": "lobby.left" })); Ok(()) }
            "lobby_kick" => self.on_lobby_kick(cid, m),
            "lobby_chat" => self.on_lobby_chat(cid, m),
            "lobby_invite" => self.on_lobby_invite(cid, m),
            "lobby_invite.decline" => { self.on_lobby_invite_decline(cid, m); Ok(()) }
            "lobby_queue" => self.on_lobby_queue(cid, m),
            "lobby_challenge" => self.on_lobby_challenge(cid, m),
            "lobby_answer" => self.on_lobby_answer(cid, m),
            "lobby_settings" => self.on_lobby_settings(cid, m),
            "lobby_watch" => self.on_lobby_watch(cid, m),
            "lobby_net" => self.on_lobby_net(cid, m),
            "lobby_looking" => self.on_lobby_looking(cid, m),
            "mm_queue" => self.on_mm_queue(cid, m),
            "mm_cancel" => { let p = self.me(cid); self.leave_queue(&p); self.send(cid, json!({ "t": "mm.status", "searching": false })); self.broadcast_stats(); Ok(()) }
            "mm_probe_result" => { self.on_mm_probe_result(cid, m); Ok(()) }
            "mm_answer" => { self.on_mm_answer(cid, m); Ok(()) }
            "cs_hover" => self.on_cs_hover(cid, m),
            "cs_lock" => self.on_cs_lock(cid, m),
            "cs_unlock" => self.on_cs_unlock(cid, m),
            "cs_thumb" => self.on_cs_thumb(cid, m),
            "cs_stage" => self.on_cs_stage(cid, m),
            "match_ready" => self.on_match_ready(cid, m),
            "match_report" => self.on_match_report(cid, m),
            "match_disconnect" => self.on_match_disconnect(cid, m),
            "match_creations" => self.on_match_creations(cid, m),
            "match_rematch" => self.on_match_rematch(cid, m),
            "match_rematch_cancel" => self.on_match_rematch_cancel(cid, m),
            "tn_list" => { self.on_tn_list(cid); Ok(()) }
            "tn_sync" => self.on_tn_sync(cid, m),
            "tn_icon" => self.on_tn_icon(cid, m),
            "tn_create" => self.on_tn_create(cid, m),
            "tn_join" => self.on_tn_join(cid, m),
            "tn_leave" => self.on_tn_leave(cid, m),
            "tn_checkin" => self.on_tn_checkin(cid, m),
            "tn_start" => self.on_tn_start(cid, m),
            "tn_settings" => self.on_tn_settings(cid, m),
            "tn_ready" => self.on_tn_ready(cid, m),
            "tn_chat" => self.on_tn_chat(cid, m),
            "tn_watch" => self.on_tn_watch(cid, m),
            "tn_unwatch" => self.on_tn_unwatch(cid, m),
            "tn_role" => self.on_tn_role(cid, m),
            "tn_public" => self.on_tn_public(cid, m),
            "tn_invite" => self.on_tn_invite(cid, m),
            "tn_invite.revoke" => self.on_tn_invite_revoke(cid, m),
            "tn_code" => self.on_tn_code(cid, m),
            "tn_mod" => self.on_tn_mod(cid, m),
            "tn_stream" => self.on_tn_stream(cid, m),
            "tn_streamChat" => self.on_tn_stream_chat(cid, m),
            "tn_voice" => self.on_tn_voice(cid, m),
            "tn_rtc" => self.on_tn_rtc(cid, m),
            _ => { self.err(cid, "unknown", &format!("Unknown message {}", tt), m); Ok(()) }
        }
    }

    pub(crate) fn name(&self, pid: &str) -> String {
        self.accounts.players.get(pid).and_then(|p| p.get("username")).and_then(Value::as_str).map(String::from).unwrap_or_else(|| pid.to_string())
    }
    pub(crate) fn username(&self, pid: &str) -> Value { opt(self.accounts.get(pid).and_then(|p| p.get("username"))) }
    pub(crate) fn uname_str(&self, pid: &str) -> String {
        // `${this.accounts.get(pid)?.username}` in a template: undefined prints as "undefined"
        match self.accounts.get(pid).and_then(|p| p.get("username")) { Some(v) => js_string(v), None => "undefined".into() }
    }
    fn err(&mut self, cid: u64, code: &str, message: &str, req: &Value) {
        // a refused match / rematch / lobby step is worth a line in the server log (why a series or report went missing)
        let kind = req.get("t").and_then(Value::as_str).unwrap_or("");
        if kind.starts_with("match") || kind.starts_with("cs") || kind.starts_with("lobby") {
            let who = self.pid_of(cid).map(|p| self.name(&p)).unwrap_or_else(|| "?".into());
            self.log(format!("refused {} from {}: {}", kind, who, code));
        }
        self.send(cid, json!({ "t": "error", "code": code, "message": message, "re": opt(req.get("t")) }));
    }

    // ---------- auth ----------
    /// At most AUTH_MAX_IN_WINDOW login / register attempts per connection per AUTH_WINDOW_MS.
    fn auth_slow(&mut self, cid: u64) -> HR {
        let now = self.now;
        let c = self.conns.get_mut(&cid).unwrap();
        c.auth_times.retain(|t| now - t < AUTH_WINDOW_MS);
        if c.auth_times.len() >= AUTH_MAX_IN_WINDOW { return Err(herr("slow_down", "Too many attempts. Wait a moment, then try again.")); }
        c.auth_times.push(now);
        Ok(())
    }

    /// Wrong passwords are counted per name and client address: a guesser locks only itself out of that name
    /// (behind Caddy the address comes from X-Forwarded-For, see the server's ws_upgrade).
    fn login_fail_key(&self, cid: u64, m: &Value) -> String {
        let name = m["username"].as_str().map(str::to_lowercase).unwrap_or_default();
        format!("{name}|{}", self.addr_key(cid))
    }

    /// The connection's client address as a limit key. IPv6: one /64 is one subscriber (addresses inside it are free
    /// to rotate), so it counts as one address.
    fn addr_key(&self, cid: u64) -> String {
        let addr = self.conns.get(&cid).and_then(|c| c.remote["address"].as_str()).unwrap_or("");
        match addr.parse::<std::net::Ipv6Addr>() {
            Ok(a) if a.to_ipv4_mapped().is_none() => { let s = a.segments(); format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3]) }
            Ok(a) => a.to_canonical().to_string(),
            Err(_) => addr.to_string(),
        }
    }

    /// At most REGISTER_MAX_PER_ADDR new accounts per client address per REGISTER_WINDOW_MS. A connection with no
    /// address, or a loopback one (a server run on this PC without the proxy: development, tests), is not limited.
    fn register_slow(&mut self, cid: u64) -> HR {
        let addr = self.addr_key(cid);
        let local = addr.is_empty() || addr.parse::<std::net::IpAddr>().map(|a| a.is_loopback()).unwrap_or(false);
        if local { return Ok(()); }
        if self.accounts.accounts_from(&self.accounts.addr_hash(&addr)) >= ACCOUNTS_PER_ADDR {
            return Err(herr("too_many_accounts", "This network already has 5 accounts. Delete one (Options > Account) to make a new one."));
        }
        let now = self.now;
        let times = self.register_times.entry(addr).or_default();
        times.retain(|t| now - t < REGISTER_WINDOW_MS);
        if times.len() >= REGISTER_MAX_PER_ADDR { return Err(herr("slow_down", "Too many new accounts from this network. Try again later.")); }
        times.push(now);
        Ok(())
    }

    /// Refused while this name has had LOGIN_FAIL_MAX wrong passwords from this address within LOGIN_FAIL_WINDOW_MS.
    fn login_unlocked(&mut self, cid: u64, m: &Value) -> HR {
        let now = self.now;
        let key = self.login_fail_key(cid, m);
        if let Some(f) = self.login_fails.get_mut(&key) {
            f.retain(|t| now - t < LOGIN_FAIL_WINDOW_MS);
            if f.len() >= LOGIN_FAIL_MAX { return Err(herr("locked", "Too many wrong passwords for this name. Try again in a few minutes.")); }
        }
        Ok(())
    }

    /// Ends a login whose password check gave `ok`: a wrong password for an existing name is counted.
    fn login_finish(&mut self, cid: u64, m: &Value, ok: bool) -> Result<(Value, String), HubErr> {
        let r = self.accounts.login_verified(&m["username"], ok);
        if r.is_err() && self.accounts.pw_record(&m["username"]).is_some() {
            let key = self.login_fail_key(cid, m);
            self.login_fails.entry(key).or_default().push(self.now);
        }
        Ok(r?)
    }

    /// Finishes a login / register whose password work (Out::Auth) is done. Ignored if the connection is gone.
    pub fn auth_done(&mut self, cid: u64, job: &AuthJob, res: AuthResult, now: f64) {
        self.now = now;
        if !self.conns.contains_key(&cid) { return; }
        let (msg, r) = match (job, res) {
            (AuthJob::Login { msg, .. }, AuthResult::Login(ok)) => (msg, self.login_finish(cid, msg, ok)),
            (AuthJob::Register { msg }, AuthResult::Register(pw)) =>
                (msg, self.accounts.register_hashed(&msg["username"], &msg["password"], pw).map_err(HubErr::from)),
            (j, _) => { let msg = match j { AuthJob::Login { msg, .. } | AuthJob::Register { msg } => msg }; (msg, Err(herr("server", "Server error."))) }
        };
        if let (AuthJob::Register { .. }, Ok(r)) = (job, &r) { self.note_reg_addr(cid, &r.0); }
        match r { Ok(r) => self.authed(cid, r), Err(e) => self.err(cid, &e.code, &e.message, msg) }
    }

    /// A new account remembers (as a keyed hash) the address it was made from, for the ACCOUNTS_PER_ADDR cap.
    fn note_reg_addr(&mut self, cid: u64, player: &Value) {
        let addr = self.addr_key(cid);
        if addr.is_empty() || addr.parse::<std::net::IpAddr>().map(|a| a.is_loopback()).unwrap_or(false) { return; }
        let h = self.accounts.addr_hash(&addr);
        let Some(id) = player["id"].as_str() else { return };
        if let Some(rec) = self.accounts.get_mut(id) { rec["regAddr"] = json!(h); self.accounts.save_soon(); }
    }

    /// Deletes the logged-in player's own account for good, after their password. Not while they are in a match or
    /// a running tournament. Their name is free again and the address's account count goes down by one.
    fn on_account_delete(&mut self, cid: u64, m: &Value) -> HR {
        let Some(pid) = self.pid_of(cid) else { return Err(herr("not_logged_in", "Log in first.")) };
        self.auth_slow(cid)?;                                  // password guesses: the login limit
        let name = self.username(&pid);
        let ok = match (self.accounts.pw_record(&name), m["password"].as_str()) {
            (Some(r), Some(pw)) => crate::accounts::verify_password(pw, &r), _ => false };
        if !ok { return Err(herr("bad_password", "Wrong password. The account was not deleted.")); }
        if self.in_active_match(&pid).is_some() { return Err(herr("busy", "Finish your match first.")); }
        if self.tn_busy(&pid).is_some() { return Err(herr("busy", "Leave your tournament first.")); }
        self.go_offline(cid);
        let friends: Vec<String> = self.accounts.players.values()
            .filter(|p| ["friends", "friendIn", "friendOut"].iter().any(|k| friends::fids(p, k).contains(&pid)))
            .filter_map(|p| p["id"].as_str().map(String::from)).collect();
        self.accounts.delete(&pid);
        if let Some(c) = self.conns.get_mut(&cid) { c.player_id = None; c.token = None; }
        self.floods.remove(&pid); self.profile_looks.remove(&pid); self.friend_times.remove(&pid);
        self.boards.clear();
        self.send(cid, json!({ "t": "account.deleted" }));
        for f in friends { if let Some(&fc) = self.online.get(&f) { let msg = self.friend_list_msg(&f); self.send(fc, msg); } }
        self.broadcast_stats();
        Ok(())
    }

    /// Forgets wrong-password records that are out of the window (every matchmaking tick).
    pub(crate) fn prune_login_fails(&mut self) {
        let now = self.now;
        self.login_fails.retain(|_, f| { f.retain(|t| now - t < LOGIN_FAIL_WINDOW_MS); !f.is_empty() });
        self.friend_times.retain(|_, f| { f.retain(|t| now - t < friends::FRIEND_WINDOW_MS); !f.is_empty() });
        self.profile_looks.retain(|_, f| { f.retain(|t| now - t < PROFILE_LOOK_WINDOW_MS); !f.is_empty() });
        self.register_times.retain(|_, f| { f.retain(|t| now - t < REGISTER_WINDOW_MS); !f.is_empty() });
        self.floods.retain(|_, (c, k, f)| c.iter().chain(k.iter()).chain(f.iter()).any(|t| now - t < CHAT_WINDOW_MS));
        self.lobby_chat.retain(|_, v| { v.retain(|t| now - t < LOBBY_CHAT_WINDOW_MS); !v.is_empty() });
        self.chat_last.retain(|_, t| now - *t < SLOW_MODE_MS);
        let lobbies = &self.lobbies;
        self.lobby_push.retain(|id, _| lobbies.contains_key(id));
    }

    /// Flood limit for lobby challenges (each one posts a system line to the whole lobby).
    pub(crate) fn challenge_slow(&mut self, cid: u64) -> HR {
        let now = self.now;
        let c = self.conns.get_mut(&cid).unwrap();
        c.challenge_times.retain(|t| now - t < CHAT_WINDOW_MS);
        if c.challenge_times.len() >= CHALLENGE_MAX_IN_WINDOW { return Err(herr("slow_down", "You are sending challenges too fast.")); }
        c.challenge_times.push(now);
        Ok(())
    }

    /// Whether a request that sends updates to other players may do so now (and counts it): FANOUT_MAX_IN_WINDOW per
    /// FANOUT_WINDOW_MS per player. Each such request is cheap to send and costs the server one message per receiver.
    pub(crate) fn fanout_ok(&mut self, cid: u64) -> bool {
        let now = self.now;
        let Some(c) = self.conns.get_mut(&cid) else { return false };
        c.fanout_times.retain(|t| now - t < FANOUT_WINDOW_MS);
        if c.fanout_times.len() >= FANOUT_MAX_IN_WINDOW { return false; }
        c.fanout_times.push(now);
        true
    }

    /// fanout_ok as a refusal.
    pub(crate) fn fanout_slow(&mut self, cid: u64) -> HR {
        if self.fanout_ok(cid) { Ok(()) } else { Err(herr("slow_down", "You are sending requests too fast.")) }
    }

    /// Shared flood limit for chat a player broadcasts to others: lobby chat, tournament chat.
    pub(crate) fn chat_slow(&mut self, cid: u64) -> HR {
        let now = self.now;
        let c = self.conns.get_mut(&cid).unwrap();
        c.chat_times.retain(|t| now - t < CHAT_WINDOW_MS);
        if c.chat_times.len() >= CHAT_MAX_IN_WINDOW { return Err(herr("slow_down", "You are sending messages too fast.")); }
        c.chat_times.push(now);
        Ok(())
    }

    /// Version guard: a launcher whose build stamp differs from this server's can log in (friends, chat, brackets) but
    /// not play: matchmaking, lobby queue / challenges, tournament entry and rematches answer update_required.
    fn netcode_ok(&self, cid: u64) -> HR {
        let Some(need) = self.netcode else { return Ok(()) };
        let have = self.conns.get(&cid).map(|c| c.netcode).unwrap_or(0);
        if have == need { return Ok(()); }
        if have < need { return Err(herr("update_required", UPDATE_REQUIRED_MSG)); }
        Err(herr("server_outdated", SERVER_OUTDATED_MSG))
    }

    /// Told once at login: the launcher shows its "update required" banner and keeps it up.
    fn netcode_notice(&mut self, cid: u64) {
        let Some(need) = self.netcode else { return };
        let have = self.conns.get(&cid).map(|c| c.netcode).unwrap_or(0);
        if have == need { return; }
        let (code, msg) = if have < need { ("update_required", UPDATE_REQUIRED_MSG) } else { ("server_outdated", SERVER_OUTDATED_MSG) };
        self.send(cid, json!({ "t": "version.guard", "code": code, "message": msg, "netcode": need, "yours": have }));
    }

    /// Whether this connection may talk to the hub: it proved a launcher key, or none is asked for.
    pub fn proven(&self, cid: u64) -> bool { self.conns.get(&cid).is_some_and(|c| c.proven) }

    fn on_launcher_proof(&mut self, cid: u64, m: &Value) {
        use hmac::Mac;
        let Some(c) = self.conns.get_mut(&cid) else { return };
        let Some(sent) = m["proof"].as_str() else { return };
        for key in &self.launcher_keys {
            let mut h = <hmac::Hmac<sha2::Sha256> as Mac>::new_from_slice(key.as_bytes()).expect("any key length");
            h.update(b"conventus-launcher:"); h.update(c.nonce.as_bytes());
            let want: String = h.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
            if bool::from(subtle::ConstantTimeEq::ct_eq(want.as_bytes(), sent.as_bytes())) { c.proven = true; }
        }
    }

    /// Chat is for players: refused until this account's launcher has seen SOULCALIBUR VI run (or it has played online).
    pub(crate) fn chat_game(&self, cid: u64) -> HR {
        if !self.chat_needs_game || self.accounts.has_game(&self.me(cid)) { return Ok(()); }
        Err(herr("no_game", "Chat opens once SOULCALIBUR VI has started from this launcher."))
    }

    fn version_ok(&mut self, cid: u64, m: &Value) -> bool {
        let Some(min) = self.min_version.clone() else { return true };
        if let Some(v) = m.get("version").and_then(Value::as_str) { if compare_versions(v, &min) >= 0 { return true; } }
        let url = self.download_url.clone().map(Value::String).unwrap_or(Value::Null);
        self.send(cid, json!({ "t": "error", "code": "outdated", "url": url, "re": opt(m.get("t")), "message": "A newer pre-alpha build is out. Please install it." }));
        false
    }

    fn authed(&mut self, cid: u64, (player, token): (Value, String)) {
        if self.pid_of(cid).is_some() { self.go_offline(cid); }
        let pid = player["id"].as_str().unwrap_or("").to_string();
        if let Some(prev) = self.online.get(&pid).copied() {
            if prev != cid && self.conns.contains_key(&prev) {
                self.send(prev, json!({ "t": "kicked", "reason": "Logged in from another place." }));
                self.go_offline(prev);
            }
        }
        let floods = self.floods.remove(&pid);
        let c = self.conns.get_mut(&cid).unwrap();
        c.player_id = Some(pid.clone());
        c.token = Some(token.clone());
        if let Some((chat, chal, fan)) = floods { c.chat_times = chat; c.challenge_times = chal; c.fanout_times = fan; }
        self.online.insert(pid.clone(), cid);
        let filters = opt(self.accounts.players.get(&pid).and_then(|p| p.get("filters")));
        let prof = self.profile(&pid);
        self.send(cid, json!({ "t": "welcome", "token": token, "player": prof, "filters": filters }));
        self.netcode_notice(cid);
        self.tn_resend(&pid);
        self.broadcast_stats();
    }

    pub(crate) fn profile(&self, pid: &str) -> Value {
        let mut p = self.accounts.public_profile(pid);
        if p.is_null() { return Value::Null; }
        let tier = tier_for(numf(&p["rating"], f64::NAN)).name;   // p.rating = the Purist mirror
        p["tier"] = json!(tier);
        p
    }

    fn on_profile(&mut self, cid: u64, m: &Value) -> HR {
        let me = self.me(cid);
        let pid = match m.get("playerId") { None | Some(Value::Null) => me.clone(), Some(Value::String(s)) => s.clone(), Some(_) => String::from("\u{0}none") };
        if pid != me {
            // another player's profile page: a limit per minute, and a player who blocked you shows as not found
            let now = self.now;
            let looks = self.profile_looks.entry(me.clone()).or_default();
            looks.retain(|t| now - t < PROFILE_LOOK_WINDOW_MS);
            if looks.len() >= PROFILE_LOOK_MAX_IN_WINDOW { return Err(herr("slow_down", "You are opening profiles too fast. Try again in a minute.")); }
            looks.push(now);
            if self.accounts.get(&pid).is_some_and(|p| friends::fids(p, "blocked").contains(&me)) { return Err(herr("no_player", "No such player.")); }
        }
        let p = self.profile(&pid);
        if p.is_null() { return Err(herr("no_player", "No such player.")); }
        let online = self.online.contains_key(&pid);
        self.send(cid, json!({ "t": "profile", "player": p, "online": online }));
        Ok(())
    }

    /// The ids of the top 10 rated players of a ladder. `over` replaces records (by id) that are being updated right now.
    pub(crate) fn top10(&self, ladder: &str, over: &[&Value]) -> Vec<String> {
        use crate::ladders::ladder as lad;
        let mut ps: Vec<&Value> = self.accounts.players.values()
            .map(|p| over.iter().find(|o| o["id"] == p["id"]).copied().unwrap_or(p))
            .filter(|p| numf(&lad(p, ladder)["rankedGames"], f64::NAN) > 0.0 && !(numf(&lad(p, ladder)["placementLeft"], f64::NAN) > 0.0)).collect();
        ps.sort_by(|a, b| cmp_desc(numf(&lad(a, ladder)["rating"], f64::NAN), numf(&lad(b, ladder)["rating"], f64::NAN)));
        ps.into_iter().take(10).filter_map(|p| p["id"].as_str().map(String::from)).collect()
    }

    fn on_profile_set(&mut self, cid: u64, m: &Value) -> HR {
        let pid = self.me(cid);
        let Some(rec) = self.accounts.players.get_mut(&pid) else { return Ok(()) };
        if let Some(st) = m.get("shownTitle") {
            if !st.is_null() && !incl(&rec["titles"], st) { return Err(herr("locked", "You have not unlocked that title yet.")); }
            rec["shownTitle"] = st.clone();
        }
        if let Some(th) = m.get("profileTheme") {
            match th {
                Value::Null => { rec["profileTheme"] = Value::Null; }
                Value::Number(n) if n.as_u64().is_some_and(crate::profile_themes::known) => {
                    rec["profileTheme"] = if n.as_u64() == Some(0) { Value::Null } else { th.clone() };
                }
                _ => return Err(herr("bad_theme", "That profile theme is not on this server. Update the launcher or pick another.")),
            }
        }
        if let Some(Value::Array(bs)) = m.get("shownBadges") {
            // owned ones first, so repeats are looked for among at most three (findings PA-13)
            let mut shown: Vec<Value> = vec![];
            for b in bs { if shown.len() < 3 && incl(&rec["badges"], b) && !shown.contains(b) { shown.push(b.clone()); } }
            rec["shownBadges"] = Value::Array(shown);
        }
        self.boards.clear();
        self.accounts.save_soon();
        let p = self.profile(&pid);
        self.send(cid, json!({ "t": "profile", "player": p, "online": true }));
        Ok(())
    }

    /// Top 50 of one ladder (missing/unknown = Purist), players still in placement there left out.
    fn on_leaderboard(&mut self, cid: u64, m: &Value) {
        use crate::ladders::ladder as lad;
        let ladder = crate::ladders::ladder_name(m.get("ladder"));
        if let Some(top) = self.boards.get(ladder) { let top = top.clone(); return self.send(cid, json!({ "t": "leaderboard", "ladder": ladder, "top": top })); }
        let mut ps: Vec<&Value> = self.accounts.players.values()
            .filter(|p| numf(&lad(p, ladder)["rankedGames"], 0.0) > 0.0 && !(numf(&lad(p, ladder)["placementLeft"], 0.0) > 0.0)).collect();
        ps.sort_by(|a, b| cmp_desc(numf(&lad(a, ladder)["rating"], f64::NAN), numf(&lad(b, ladder)["rating"], f64::NAN)));
        let top: Vec<Value> = ps.into_iter().take(50).enumerate().map(|(i, p)| {
            let id = p["id"].as_str().unwrap_or("");
            let l = lad(p, ladder);
            json!({ "rank": i + 1, "id": p["id"], "username": opt(p.get("username")), "rating": opt(l.get("rating")),
                "tier": tier_for(numf(&l["rating"], f64::NAN)).name, "wins": opt(l.get("wins")), "losses": opt(l.get("losses")),
                "rankName": self.accounts.public_profile(id)["ladders"][ladder]["rank"], "shownTitle": nn(p.get("shownTitle")),
                "shownBadges": p.get("shownBadges").filter(|v| !v.is_null()).cloned().unwrap_or(json!([])) })
        }).collect();
        self.boards.insert(ladder, Value::Array(top.clone()));
        self.send(cid, json!({ "t": "leaderboard", "ladder": ladder, "top": top }));
    }

    /// The counts changed: they go out with the next matchmaking tick (at most once a second, not per change).
    pub(crate) fn broadcast_stats(&mut self) { self.stats_due = true; }

    /// Sends the online / lobby / queue / match counts to every logged-in player, if they changed since the last tick.
    pub(crate) fn flush_stats(&mut self) {
        if !std::mem::take(&mut self.stats_due) { return; }
        let in_match = self.matches.values().filter(|m| m["phase"] != "done").count();
        let stats = json!({ "t": "stats", "online": self.online.len(), "lobbies": self.lobbies.len(),
            "queued": { "casual": self.queues.casual.len(), "ranked": self.queues.ranked.len(),
                "purist": self.queues.ranked.iter().filter(|e| crate::ladders::ladder_name(e.get("ladder")) == "purist").count(),
                "nhb": self.queues.ranked.iter().filter(|e| crate::ladders::ladder_name(e.get("ladder")) == "nhb").count() }, "inMatch": in_match });
        let ids: Vec<u64> = self.conns.values().filter(|c| c.player_id.is_some()).map(|c| c.id).collect();
        for cid in ids { self.send(cid, stats.clone()); }
    }

    pub(crate) fn member_view(&self, pid: Option<&str>) -> Value { self.member_view_on(pid, "purist") }

    /// A player's name plus the rating and tier of one ladder (a ranked match shows its own ladder's numbers).
    pub(crate) fn member_view_on(&self, pid: Option<&str>, ladder: &str) -> Value {
        let p = pid.and_then(|x| self.accounts.get(x));
        json!({ "id": pid.map(|x| json!(x)).unwrap_or_else(undef), "username": opt(p.and_then(|p| p.get("username"))),
            "rating": p.map(|p| crate::js::num(crate::ladders::ladder_rating(p, ladder))).unwrap_or_else(undef),
            "tier": p.map(|p| tier_for(crate::ladders::ladder_rating(p, ladder)).name).unwrap_or(""),
            "avatar": p.and_then(|p| p.get("avatar")).cloned().unwrap_or(serde_json::Value::Null),
            "profileTheme": p.and_then(|p| p.get("profileTheme")).cloned().unwrap_or(serde_json::Value::Null) })
    }

    pub(crate) fn rank_index(&self, pid: &str, ladder: &str) -> (Value, usize) {
        let r = self.accounts.get(pid).map(|p| crate::ladders::ladder_rating(p, ladder)).unwrap_or(1500.0);
        (crate::js::num(r), rank_for(r).index)
    }
}

/// `(a, b) => b - a` as a stable sort key (NaN compares equal, like a comparator returning NaN).
/// (NaN is taken as 0 so the order stays total; real data never holds NaN.)
pub(crate) fn cmp_desc(a: f64, b: f64) -> std::cmp::Ordering { cmp_asc(b, a) }
pub(crate) fn cmp_asc(a: f64, b: f64) -> std::cmp::Ordering {
    let z = |x: f64| if x.is_nan() { 0.0 } else { x };
    z(a).total_cmp(&z(b))
}
/// `x ?? null`
pub(crate) fn nn(v: Option<&Value>) -> Value { v.cloned().unwrap_or(Value::Null) }
