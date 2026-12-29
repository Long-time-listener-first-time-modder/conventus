// SPDX-License-Identifier: MIT
//! conventus-server: the Conventus (SC6 Netplay) lobby server. HTTP (serves the launcher UI, /health, /report),
//! WebSocket /ws for the lobby protocol, UDP for P2P rendezvous and spectator relay. All logic is in sc6-core.
mod config;
mod limits;
mod static_files;

use axum::body::Body;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, State};
use axum::http::{header, HeaderMap, Method, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get};
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use sc6_core::accounts::{wall_ms, AccountStore};
use sc6_core::accounts::{hash_password, verify_password};
use sc6_core::hub::{AuthJob, AuthResult, Hub, HubOpts, Out};
use sc6_core::hub::tn_roles::TnBackup;
use sc6_core::reports;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::net::UdpSocket;
use tokio::sync::mpsc::error::TrySendError;
use tokio::sync::mpsc::{channel, Sender};

const WS_MAX_PAYLOAD: usize = 16 * 1024;
const UDP_MAX: usize = 1024;
/// messages waiting for one WebSocket client; a client that falls this far behind is dropped
const OUT_QUEUE: usize = 1024;
/// a WebSocket frame that the client has not taken within this time ends the connection
const SEND_TIMEOUT: Duration = Duration::from_secs(10);
/// password checks (scrypt, ~16 MB each) running at once, and waiting; past that a login is told to retry
const AUTH_WORKERS: usize = 4;
const AUTH_QUEUE: usize = 256;
/// report uploads handled at once (each holds up to 2 MB of body and 32 MB unzipped; findings PA-3)
const REPORT_WORKERS: usize = 2;
/// WebSocket connections at once from one address (findings PA-6); loopback (local tools, the proxy itself) is exempt
const CONNS_PER_IP: u32 = 16;
/// WebSocket connections at once, everyone together: past it new ones are told to come back later
const CONNS_MAX: usize = 4000;
/// With a launcher key set: past this many connections that have not proven it, those older than PROOF_TIME are closed
const UNPROVEN_MAX: usize = 200;
const PROOF_TIME: Duration = Duration::from_secs(10);
/// live bracket feed listeners (/tournament/<id>/live) at once, all tournaments together
const FEED_MAX: usize = 400;
type IpCounts = Arc<Mutex<HashMap<String, u32>>>;

pub struct App {
    hub: Mutex<Hub>,
    conns: Mutex<HashMap<u64, Sender<String>>>,
    udp: Arc<UdpSocket>,
    next_conn: AtomicU64,
    cfg: config::Config,
    /// login / register password work, done off the hub lock (Out::Auth)
    auth: tokio::sync::mpsc::Sender<(u64, AuthJob)>,
    /// POST /report slots (REPORT_WORKERS)
    reports: Arc<tokio::sync::Semaphore>,
    /// open WebSocket connections per client address (CONNS_PER_IP)
    ips: IpCounts,
    /// flood limits per client address
    limits: limits::Limits,
    /// open connections that have not proven the launcher key
    unproven: std::sync::atomic::AtomicUsize,
    /// public tournaments' live feed events (tournament id, event JSON) for /tournament/<id>/live listeners
    feed: tokio::sync::broadcast::Sender<(String, String)>,
    /// live feed listeners at once (FEED_MAX)
    feed_slots: Arc<tokio::sync::Semaphore>,
}

/// println! that never panics (stdout may be closed when the server runs detached).
macro_rules! say {
    ($($a:tt)*) => {{ use std::io::Write; let _ = writeln!(std::io::stdout(), $($a)*); }};
}
macro_rules! warn {
    ($($a:tt)*) => {{ use std::io::Write; let _ = writeln!(std::io::stderr(), $($a)*); }};
}

/// SC6_EXIT_WITH_PARENT=<pid>: exit when that process is gone (set by server/src/index.js, `npm start`).
fn parent_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        extern "system" {
            fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut std::ffi::c_void;
            fn GetExitCodeProcess(h: *mut std::ffi::c_void, code: *mut u32) -> i32;
            fn CloseHandle(h: *mut std::ffi::c_void) -> i32;
        }
        unsafe {
            let h = OpenProcess(0x1000, 0, pid); // PROCESS_QUERY_LIMITED_INFORMATION
            if h.is_null() { return false; }
            let mut code = 0u32;
            let ok = GetExitCodeProcess(h, &mut code) != 0;
            CloseHandle(h);
            ok && code == 259 // STILL_ACTIVE
        }
    }
    #[cfg(not(windows))]
    { std::path::Path::new(&format!("/proc/{pid}")).exists() || unsafe_kill0(pid) }
}
#[cfg(not(windows))]
fn unsafe_kill0(pid: u32) -> bool {
    std::process::Command::new("kill").args(["-0", &pid.to_string()]).status().map(|s| s.success()).unwrap_or(false)
}

fn ts() -> String {
    let s = (wall_ms() / 1000.0) as u64 % 86_400;
    format!("{:02}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
}

impl App {
    fn hub(&self) -> MutexGuard<'_, Hub> { self.hub.lock().unwrap_or_else(|e| e.into_inner()) }

    /// Runs `f` on the hub, then delivers everything it queued.
    fn with_hub(&self, f: impl FnOnce(&mut Hub)) {
        let outs = {
            let mut h = self.hub();
            if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&mut h))).is_err() {
                warn!("[{}] internal error (see above); state kept", ts());
            }
            h.drain()
        };
        self.deliver(outs);
    }

    fn deliver(&self, outs: Vec<Out>) {
        let mut conns = self.conns.lock().unwrap_or_else(|e| e.into_inner());
        for o in outs {
            match o {
                Out::Ws(cid, m) => queue_text(&mut conns, cid, m.to_string()),
                Out::Udp(ep, m) => {
                    let (Some(addr), Some(port)) = (ep["address"].as_str(), ep["port"].as_u64()) else { continue };
                    if let Ok(ip) = addr.trim_start_matches("::ffff:").parse::<std::net::IpAddr>() {
                        let _ = self.udp.try_send_to(m.to_string().as_bytes(), SocketAddr::new(ip, port as u16));
                    }
                }
                Out::Log(s) => say!("[{}] {}", ts(), s),
                Out::Shared(cid, text) => queue_text(&mut conns, cid, (*text).clone()),
                Out::Feed(tid, e) => { let _ = self.feed.send((tid, e.to_string())); }
                Out::Auth(cid, job) => {
                    if self.auth.try_send((cid, job)).is_err() {
                        let busy = json!({ "t": "error", "code": "slow_down", "message": "The server is busy. Try again in a moment." });
                        queue_text(&mut conns, cid, busy.to_string());
                    }
                }
            }
        }
    }
}

/// Queues a message for a WebSocket client. A client whose queue is full stops reading (stalled or hostile): its
/// sender is dropped, which ends its connection loop, instead of buffering without end.
fn queue_text(conns: &mut HashMap<u64, Sender<String>>, cid: u64, text: String) {
    let full = matches!(conns.get(&cid).map(|tx| tx.try_send(text)), Some(Err(TrySendError::Full(_))));
    if full { conns.remove(&cid); warn!("[{}] connection {} dropped: it stopped reading", ts(), cid); }
}

/// The password work of a login / register (scrypt): run on a blocking thread, never under the hub lock.
fn run_auth(job: &AuthJob) -> AuthResult {
    match job {
        AuthJob::Login { msg, rec } => AuthResult::Login(match (rec, msg["password"].as_str()) { (Some(r), Some(pw)) => verify_password(pw, r), _ => false }),
        AuthJob::Register { msg } => AuthResult::Register(hash_password(msg["password"].as_str().unwrap_or(""))),
    }
}

/// The client's address. Behind the local reverse proxy (Caddy) every socket comes from 127.0.0.1, so the address
/// is the last X-Forwarded-For entry (the one Caddy adds); from anyone else the header is ignored.
fn client_ip(addr: SocketAddr, headers: &HeaderMap) -> String {
    if addr.ip().is_loopback() {
        let fwd = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit(',').next()).and_then(|s| s.trim().parse::<std::net::IpAddr>().ok());
        if let Some(ip) = fwd { return ip.to_canonical().to_string(); }
    }
    addr.ip().to_canonical().to_string()
}

/// A free report slot, or None when REPORT_WORKERS reports are already being handled.
fn report_slot(slots: &Arc<tokio::sync::Semaphore>) -> Option<tokio::sync::OwnedSemaphorePermit> {
    slots.clone().try_acquire_owned().ok()
}

/// A connection's place in its address's count, given back on drop; None when the address has CONNS_PER_IP already.
struct IpSlot(IpCounts, String);
impl Drop for IpSlot {
    fn drop(&mut self) {
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(n) = m.get_mut(&self.1) { *n -= 1; if *n == 0 { m.remove(&self.1); } }
    }
}
fn ip_slot(counts: &IpCounts, ip: &str) -> Option<IpSlot> {
    if ip.parse::<std::net::IpAddr>().is_ok_and(|a| a.is_loopback()) { return Some(IpSlot(counts.clone(), String::new())); }
    let mut m = counts.lock().unwrap_or_else(|e| e.into_inner());
    let n = m.entry(ip.to_string()).or_insert(0);
    if *n >= CONNS_PER_IP { return None; }
    *n += 1;
    Some(IpSlot(counts.clone(), ip.to_string()))
}

/// Sends one message to a WebSocket client. False when the socket failed or did not take it within `limit` (a
/// client that stopped reading): the connection loop then ends and the hub hears of the disconnect.
async fn send_timed<S: futures_util::Sink<Message> + Unpin>(sink: &mut S, msg: Message, limit: Duration) -> bool {
    matches!(tokio::time::timeout(limit, sink.send(msg)).await, Ok(Ok(())))
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cfg = match config::load(&args) {
        Ok(c) => c,
        Err(e) => { warn!("{e}"); std::process::exit(if args.iter().any(|a| a == "--help" || a == "-h") { 0 } else { 2 }); }
    };
    let accounts = match AccountStore::new(Some(cfg.data.clone())) {
        Ok(a) => a,
        Err(e) => { warn!("could not read the accounts file: {e}"); std::process::exit(1); }
    };
    let mut hub = Hub::new(accounts, HubOpts { netcode: Some(sc6_core::hub::NETCODE), min_version: cfg.min_version.clone(), download_url: cfg.download_url.clone(), launcher_keys: cfg.launcher_keys.clone(), chat_needs_game: cfg.chat_needs_game, offer_ms: cfg.offer_ms, fixed_random: None, defer_auth: true });
    // tournaments survive a restart: tournaments.json next to the accounts file, restored paused
    let mut backup = TnBackup::new(Some(cfg.data.with_file_name("tournaments.json")));
    let msg = backup.load(&mut hub, wall_ms());
    if !msg.is_empty() { warn!("[{}] {msg}", ts()); }
    let udp = match UdpSocket::bind((cfg.udp_bind.as_str(), cfg.udp_port)).await {
        Ok(s) => Arc::new(s),
        Err(e) => { warn!("could not open UDP port {}: {e}", cfg.udp_port); std::process::exit(1); }
    };
    let listener = match tokio::net::TcpListener::bind((cfg.bind.as_str(), cfg.port)).await {
        Ok(l) => l,
        Err(e) => { warn!("could not open TCP port {}: {e}", cfg.port); std::process::exit(1); }
    };
    let (auth_tx, mut auth_rx) = tokio::sync::mpsc::channel::<(u64, AuthJob)>(AUTH_QUEUE);
    let app = Arc::new(App { hub: Mutex::new(hub), conns: Mutex::new(HashMap::new()), udp: udp.clone(), next_conn: AtomicU64::new(1), cfg: cfg.clone(), auth: auth_tx,
        reports: Arc::new(tokio::sync::Semaphore::new(REPORT_WORKERS)), ips: IpCounts::default(), limits: limits::Limits::default(), unproven: Default::default(),
        feed: tokio::sync::broadcast::channel(1024).0, feed_slots: Arc::new(tokio::sync::Semaphore::new(FEED_MAX)) });

    // password checks: scrypt on blocking threads (at most AUTH_WORKERS at once), then the hub finishes the login
    let a = app.clone();
    tokio::spawn(async move {
        let permits = Arc::new(tokio::sync::Semaphore::new(AUTH_WORKERS));
        while let Some((cid, job)) = auth_rx.recv().await {
            let Ok(permit) = permits.clone().acquire_owned().await else { break };
            let a = a.clone();
            tokio::spawn(async move {
                let j = job.clone();
                let res = tokio::task::spawn_blocking(move || run_auth(&j)).await;
                drop(permit);
                let res = res.unwrap_or(AuthResult::Login(false));
                a.with_hub(|h| h.auth_done(cid, &job, res, wall_ms()));
            });
        }
    });

    // UDP rendezvous
    let a = app.clone();
    tokio::spawn(async move {
        let mut buf = vec![0u8; 65536];
        loop {
            let Ok((n, from)) = a.udp.recv_from(&mut buf).await else { continue };
            if n > UDP_MAX || !a.limits.ok(limits::Kind::Udp, from.ip(), std::time::Instant::now()) { continue; }
            let Ok(pkt) = serde_json::from_slice::<Value>(&buf[..n]) else { continue };
            let ep = json!({ "address": from.ip().to_canonical().to_string(), "port": from.port() });
            a.with_hub(|h| h.on_udp(&pkt, &ep, wall_ms()));
        }
    });

    // 1 s matchmaking tick + debounced account saves
    let a = app.clone();
    let parent: Option<u32> = std::env::var("SC6_EXIT_WITH_PARENT").ok().and_then(|v| v.parse().ok());
    tokio::spawn(async move {
        let mut iv = tokio::time::interval(Duration::from_secs(1));
        loop {
            iv.tick().await;
            if let Some(p) = parent {
                if !parent_alive(p) {
                    if let Err(e) = a.hub().accounts.save() { warn!("could not save accounts: {e}"); }
                    if let Err(e) = backup.save_if_changed(&a.hub()) { warn!("could not save tournaments: {e}"); }
                    std::process::exit(0);
                }
            }
            a.with_hub(|h| {
                h.tick_matchmaking(wall_ms());
                if let Err(e) = h.accounts.save_if_due(wall_ms()) { warn!("[{}] could not save accounts: {e}", ts()); }
                if let Err(e) = backup.save_if_changed(h) { warn!("[{}] could not save tournaments: {e}", ts()); }
            });
        }
    });

    let router = Router::new()
        .route("/ws", get(ws_upgrade))
        .route("/health", any(health))
        .route("/report", any(report))
        .route("/avatar", any(avatar_mine))
        .route("/avatar/{id}", get(avatar_get))
        .route("/tn-icon/{id}", get(tn_icon_get))
        .route("/tournament/{id}", get(tn_json))
        .route("/tournament/{id}/live", get(tn_live))
        .fallback(static_files::serve)
        .layer(axum::middleware::from_fn_with_state(app.clone(), flood_guard))
        .with_state(app.clone());

    // same banner as the old Node server: scripts and tests wait for "SC6 Netplay server"
    say!("SC6 Netplay server  http://localhost:{}  ws:/ws  udp:{}  (conventus-server {})", cfg.port, cfg.udp_port, env!("CARGO_PKG_VERSION"));
    say!("  accounts: {}", cfg.data.display());
    say!("  ui:       {}", cfg.ui.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| "(built in)".into()));
    if let Some(p) = &cfg.portraits { say!("  portraits: {}", p.display()); }

    let a = app.clone();
    let shutdown = async move {
        let ctrl_c = tokio::signal::ctrl_c();
        #[cfg(unix)]
        {
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal handler");
            tokio::select! { _ = ctrl_c => {}, _ = term.recv() => {} }
        }
        #[cfg(not(unix))]
        { let _ = ctrl_c.await; }
        if let Err(e) = a.hub().accounts.save() { warn!("could not save accounts: {e}"); }
        say!("[{}] saved, bye", ts());
        std::process::exit(0);
    };
    tokio::spawn(shutdown);
    axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await.expect("server");
}

/// Every HTTP request first passes its address's limit (limits.rs).
async fn flood_guard(State(app): State<Arc<App>>, ConnectInfo(addr): ConnectInfo<SocketAddr>, req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let kind = if req.uri().path() == "/ws" { limits::Kind::Connect } else { limits::Kind::Http };
    let ip = client_ip(addr, req.headers()).parse().unwrap_or(addr.ip());
    if !app.limits.ok(kind, ip, std::time::Instant::now()) { return json_reply(429, json!({ "error": "Too many requests from your address." })); }
    next.run(req).await
}

async fn health(State(app): State<Arc<App>>) -> Response {
    let online = app.hub().online.len();
    ([(header::CONTENT_TYPE, "application/json")], json!({ "ok": true, "online": online }).to_string()).into_response()
}

fn json_reply(code: u16, v: Value) -> Response {
    Response::builder().status(code).header(header::CONTENT_TYPE, "application/json").header(header::CONNECTION, "close")
        .body(Body::from(v.to_string())).unwrap()
}

async fn report(State(app): State<Arc<App>>, method: Method, headers: HeaderMap, uri: Uri, body: Body) -> Response {
    if method != Method::POST { return static_files::serve(State(app), uri).await; }
    let auth = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok());
    let pid = { let h = app.hub(); reports::auth_player(auth, &h.accounts) };
    let Some(pid) = pid else { return json_reply(401, json!({ "error": "Log in first." })) };
    let Some(_slot) = report_slot(&app.reports) else { return json_reply(503, json!({ "error": "The server is busy. Try again in a minute." })) };
    let Ok(bytes) = axum::body::to_bytes(body, reports::MAX_REPORT_BYTES).await else {
        return json_reply(413, json!({ "error": "Report too large." }));
    };
    let dir = app.cfg.reports.clone();
    let (status, reply, log) = tokio::task::spawn_blocking(move || reports::store_report(&bytes, &pid, &dir, wall_ms(), reports::MAX_DAY_BYTES))
        .await.unwrap_or((500, json!({ "error": "The server could not store the report." }), None));
    if let Some(l) = log { say!("[{}] {}", ts(), l); }
    json_reply(status, reply)
}

/// <data dir>/avatars (next to the accounts file)
fn avatars_dir(app: &App) -> std::path::PathBuf { app.cfg.data.parent().unwrap_or(std::path::Path::new(".")).join("avatars") }

/// POST /avatar (the picture's bytes) or DELETE /avatar, with the session token: the player's own picture.
async fn avatar_mine(State(app): State<Arc<App>>, method: Method, headers: HeaderMap, body: Body) -> Response {
    let auth = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok());
    let pid = { let h = app.hub(); reports::auth_player(auth, &h.accounts) };
    let Some(pid) = pid else { return json_reply(401, json!({ "error": "Log in first." })) };
    let dir = avatars_dir(&app);
    let hash = if method == Method::POST {
        let Ok(bytes) = axum::body::to_bytes(body, 64 * 1024).await else { return json_reply(413, json!({ "error": "Picture too large." })) };
        let (d, p) = (dir.clone(), pid.clone());
        match tokio::task::spawn_blocking(move || sc6_core::avatars::store(&d, &p, &bytes, wall_ms())).await {
            Ok(Ok(h)) => Value::String(h),
            Ok(Err((code, msg))) => return json_reply(code, json!({ "error": msg })),
            Err(_) => return json_reply(500, json!({ "error": "Could not store the picture." })),
        }
    } else if method == Method::DELETE { sc6_core::avatars::remove(&dir, &pid); Value::Null }
    else { return json_reply(405, json!({ "error": "POST or DELETE." })) };
    app.with_hub(|h| { if let Some(a) = h.accounts.get_mut(&pid).and_then(|a| a.as_object_mut()) { a.insert("avatar".into(), hash.clone()); } h.accounts.save_soon(); });
    json_reply(200, json!({ "avatar": hash }))
}

/// GET /avatar/<playerId>: the stored picture (cached for good: the launcher asks with ?v=<hash>); 404 if none or blocked.
async fn avatar_get(State(app): State<Arc<App>>, axum::extract::Path(id): axum::extract::Path<String>) -> Response {
    let dir = avatars_dir(&app);
    let file = sc6_core::avatars::path(&dir, &id).filter(|_| !sc6_core::avatars::is_blocked(&dir, &id));
    let data = match file { Some(f) => tokio::fs::read(f).await.ok(), None => None };
    let Some(data) = data else { return Response::builder().status(404).header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").body(Body::empty()).unwrap() };
    let ty = if data.starts_with(&[0x89, b'P']) { "image/png" } else { "image/webp" };
    Response::builder().status(200).header(header::CONTENT_TYPE, ty).header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable").body(Body::from(data)).unwrap()
}

/// GET /tn-icon/<tournamentId>: a big tournament's icon (the launcher asks with ?v=<hash>); 404 if none.
async fn tn_icon_get(State(app): State<Arc<App>>, axum::extract::Path(id): axum::extract::Path<String>) -> Response {
    let data = app.hub().tn_icon_bytes(&id);
    let Some(data) = data else { return Response::builder().status(404).header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").body(Body::empty()).unwrap() };
    let ty = if data.starts_with(&[0x89, b'P']) { "image/png" } else { "image/webp" };
    Response::builder().status(200).header(header::CONTENT_TYPE, ty).header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable").body(Body::from(data)).unwrap()
}

fn cors_json(code: u16, body: String) -> Response {
    Response::builder().status(code).header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").header(header::CACHE_CONTROL, "no-cache").body(Body::from(body)).unwrap()
}

/// GET /tournament/<id>: a public tournament's bracket as JSON (names, seeds, sets, scores, where each player goes
/// next) for web pages and stream graphics. Private tournaments: 404.
async fn tn_json(State(app): State<Arc<App>>, axum::extract::Path(id): axum::extract::Path<String>) -> Response {
    let id = id.trim_end_matches(".json").to_string();
    let s = app.hub().tn_public_json(&id, wall_ms());
    match s { Some(s) => cors_json(200, s), None => cors_json(404, json!({ "error": "No public tournament with that id." }).to_string()) }
}

/// GET /tournament/<id>/live: a public tournament's results as they happen (Server-Sent Events). First a `bracket`
/// event with the whole bracket, then a `set` event each time a set's score or result changes and a `tournament`
/// event when it starts, pauses, ends or changes the set on stream.
async fn tn_live(State(app): State<Arc<App>>, ConnectInfo(addr): ConnectInfo<SocketAddr>, headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<String>) -> Response {
    use axum::response::sse::{Event, KeepAlive, Sse};
    let ip = client_ip(addr, &headers);
    let Some(slot) = ip_slot(&app.ips, &ip) else { return cors_json(429, json!({ "error": "Too many connections from your address." }).to_string()) };
    let Ok(permit) = app.feed_slots.clone().try_acquire_owned() else { return cors_json(503, json!({ "error": "Too many listeners. Try again later." }).to_string()) };
    let Some(first) = app.hub().tn_public_json(&id, wall_ms()) else { return cors_json(404, json!({ "error": "No public tournament with that id." }).to_string()) };
    let rx = app.feed.subscribe();
    let first = Event::default().event("bracket").data(first);
    let state = (Some(first), rx, id, slot, permit);
    let stream = futures_util::stream::unfold(state, |(first, mut rx, id, slot, permit)| async move {
        if let Some(e) = first { return Some((Ok::<Event, std::convert::Infallible>(e), (None, rx, id, slot, permit))); }
        loop {
            match rx.recv().await {
                Ok((tid, data)) if tid == id => {
                    let kind = if data.contains("\"type\":\"set\"") { "set" } else { "tournament" };
                    return Some((Ok(Event::default().event(kind).data(data)), (None, rx, id, slot, permit)));
                }
                Ok(_) => continue,
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    return Some((Ok(Event::default().event("resync").data("{}")), (None, rx, id, slot, permit)));
                }
                Err(_) => return None,
            }
        }
    });
    let mut r = Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(20))).into_response();
    r.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, header::HeaderValue::from_static("*"));
    r
}

/// Counts a connection that has not proven the launcher key; given back on drop.
struct Unproven(Arc<App>);
impl Unproven {
    fn new(app: &Arc<App>, cid: u64) -> Option<Unproven> {
        if app.hub().proven(cid) { return None; }
        app.unproven.fetch_add(1, Ordering::Relaxed);
        Some(Unproven(app.clone()))
    }
}
impl Drop for Unproven { fn drop(&mut self) { self.0.unproven.fetch_sub(1, Ordering::Relaxed); } }

async fn ws_upgrade(State(app): State<Arc<App>>, ConnectInfo(addr): ConnectInfo<SocketAddr>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let ip = client_ip(addr, &headers);
    let Some(slot) = ip_slot(&app.ips, &ip) else { return json_reply(429, json!({ "error": "Too many connections from your address." })) };
    if app.conns.lock().unwrap_or_else(|e| e.into_inner()).len() >= CONNS_MAX { return json_reply(503, json!({ "error": "The server is full. Please try again later." })); }
    ws.max_message_size(WS_MAX_PAYLOAD).max_frame_size(WS_MAX_PAYLOAD).on_upgrade(move |s| ws_conn(app, s, ip, slot))
}

async fn ws_conn(app: Arc<App>, socket: WebSocket, ip: String, _slot: IpSlot) {
    let cid = app.next_conn.fetch_add(1, Ordering::Relaxed);
    let (tx, mut rx) = channel::<String>(OUT_QUEUE);
    app.conns.lock().unwrap_or_else(|e| e.into_inner()).insert(cid, tx);
    let remote = json!({ "address": ip });
    app.with_hub(|h| h.connect(cid, remote, wall_ms()));
    let (mut sink, mut stream) = socket.split();
    let mut ping = tokio::time::interval(Duration::from_secs(15));
    ping.tick().await;
    let mut alive = true;
    let opened = std::time::Instant::now();
    let mut talk = limits::Bucket::new(limits::WS_BURST, opened);
    let mut waiting = Unproven::new(&app, cid);   // counted until the launcher's proof
    let mut check = tokio::time::interval(Duration::from_secs(5));
    loop {
        tokio::select! {
            out = rx.recv() => {
                let Some(text) = out else { break };
                if !send_timed(&mut sink, Message::Text(text.into()), SEND_TIMEOUT).await { break; }
            }
            msg = stream.next() => {
                let data = match msg {
                    Some(Ok(Message::Text(t))) => t.as_str().to_string(),
                    Some(Ok(Message::Binary(b))) => String::from_utf8_lossy(&b).to_string(),
                    Some(Ok(Message::Pong(_))) => { alive = true; continue; }
                    Some(Ok(Message::Ping(_))) => { alive = true; continue; }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                };
                if !talk.take(limits::WS_BURST, limits::WS_RATE, std::time::Instant::now()) { break; }
                let Ok(v) = serde_json::from_str::<Value>(&data) else { continue };
                app.with_hub(|h| h.handle(cid, &v, wall_ms()));
                if waiting.is_some() && app.hub().proven(cid) { waiting = None; }
            }
            _ = check.tick(), if waiting.is_some() => {
                if opened.elapsed() > PROOF_TIME && app.unproven.load(Ordering::Relaxed) > UNPROVEN_MAX { break; }
            }
            _ = ping.tick() => {
                if !alive { break; }
                alive = false;
                if !send_timed(&mut sink, Message::Ping(Vec::new().into()), SEND_TIMEOUT).await { break; }
            }
        }
    }
    app.conns.lock().unwrap_or_else(|e| e.into_inner()).remove(&cid);
    app.with_hub(|h| h.disconnect(cid, wall_ms()));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RUSTSEC-2026-0650: a WebSocket message or report body nesting the "$serde_json::private::RawValue" key (axum turns
    /// on serde_json's raw_value) got past the depth limit and overflowed the stack, which aborts the whole server: any
    /// logged-in player could stop it with one POST /report. serde_json >= 1.0.157 parses it without that; with 1.0.154
    /// this test aborts the test binary.
    #[test]
    fn a_nested_raw_value_does_not_overflow_the_stack() {
        fn payload(layers: usize) -> String {
            let mut nested = "1".to_string();
            for _ in 0..layers {
                let text = format!("{}{nested}{}", "[".repeat(120), "]".repeat(120)).replace('\\', "\\u005c").replace('"', "\\u0022");
                nested = format!(r#"{{"$serde_json::private::RawValue":"{text}"}}"#);
            }
            nested
        }
        let body = format!(r#"{{"files":[],"x":{}}}"#, payload(80));
        // tokio's worker and blocking threads have 2 MiB stacks; reaching the end is the test
        std::thread::Builder::new().stack_size(2 * 1024 * 1024)
            .spawn(move || { let _ = serde_json::from_str::<Value>(&body); }).unwrap().join().unwrap();
    }

    /// A client that stops reading (a stalled or hostile socket) must not make the server buffer without end:
    /// past OUT_QUEUE waiting messages it is dropped, which ends its connection.
    #[test]
    fn a_client_that_stops_reading_is_dropped_not_buffered() {
        let (tx, mut rx) = channel::<String>(2);
        let mut conns = HashMap::new();
        conns.insert(7u64, tx);
        for i in 0..3 { queue_text(&mut conns, 7, format!("m{i}")); }
        assert!(!conns.contains_key(&7), "the full connection is dropped");
        assert_eq!(rx.try_recv().ok().as_deref(), Some("m0"));
        assert_eq!(rx.try_recv().ok().as_deref(), Some("m1"));
        assert!(matches!(rx.try_recv(), Err(tokio::sync::mpsc::error::TryRecvError::Disconnected)));
    }

    /// Behind Caddy every socket comes from 127.0.0.1: the client is the last X-Forwarded-For entry (Caddy's own);
    /// a direct client cannot pick its address with the header.
    #[test]
    fn the_client_address_behind_the_proxy_comes_from_x_forwarded_for() {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", "1.2.3.4, 203.0.113.9".parse().unwrap());
        assert_eq!(client_ip("127.0.0.1:5000".parse().unwrap(), &h), "203.0.113.9");
        assert_eq!(client_ip("198.51.100.1:5000".parse().unwrap(), &h), "198.51.100.1", "only a local proxy is trusted");
        assert_eq!(client_ip("127.0.0.1:5000".parse().unwrap(), &HeaderMap::new()), "127.0.0.1");
        h.insert("x-forwarded-for", "junk".parse().unwrap());
        assert_eq!(client_ip("127.0.0.1:5000".parse().unwrap(), &h), "127.0.0.1");
    }

    /// A socket that never takes another frame (the client's TCP window stays full).
    struct Stuck;
    impl futures_util::Sink<Message> for Stuck {
        type Error = ();
        fn poll_ready(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), ()>> { std::task::Poll::Pending }
        fn start_send(self: std::pin::Pin<&mut Self>, _: Message) -> Result<(), ()> { Ok(()) }
        fn poll_flush(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), ()>> { std::task::Poll::Pending }
        fn poll_close(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), ()>> { std::task::Poll::Pending }
    }

    /// PA-3: each report upload holds up to 2 MB of body and 32 MB of unzipped text in memory before its daily limit is
    /// checked; only REPORT_WORKERS run at once, the next is told to retry.
    #[test]
    fn only_a_few_reports_are_handled_at_once() {
        let slots = std::sync::Arc::new(tokio::sync::Semaphore::new(REPORT_WORKERS));
        let held: Vec<_> = (0..REPORT_WORKERS).map(|_| report_slot(&slots).expect("a free slot")).collect();
        assert!(report_slot(&slots).is_none(), "no slot past REPORT_WORKERS");
        drop(held);
        assert!(report_slot(&slots).is_some(), "slots come back");
    }

    /// PA-6: one address holds at most CONNS_PER_IP WebSocket connections; a closed one frees its place; loopback is exempt.
    #[test]
    fn one_address_holds_only_a_few_connections() {
        let counts = IpCounts::default();
        let held: Vec<_> = (0..CONNS_PER_IP).map(|_| ip_slot(&counts, "203.0.113.5").expect("a free place")).collect();
        assert!(ip_slot(&counts, "203.0.113.5").is_none(), "no place past CONNS_PER_IP");
        assert!(ip_slot(&counts, "203.0.113.6").is_some(), "other addresses are not affected");
        let local: Vec<_> = (0..CONNS_PER_IP * 2).map(|_| ip_slot(&counts, "127.0.0.1").expect("loopback is exempt")).collect();
        drop(held);
        drop(local);
        assert!(ip_slot(&counts, "203.0.113.5").is_some(), "places come back");
        assert!(counts.lock().unwrap().is_empty(), "nothing is left over");
    }

    /// A send to a stuck socket gives up (so the connection loop ends and the hub hears of the disconnect).
    #[tokio::test]
    async fn a_send_to_a_stuck_socket_gives_up() {
        let limit = Duration::from_millis(50);
        let r = tokio::time::timeout(limit * 20, send_timed(&mut Stuck, Message::Text("x".into()), limit)).await;
        assert_eq!(r, Ok(false), "the send gave up within its timeout");
    }
}
