//! conventus-server: the Conventus (SC6 Netplay) lobby server. HTTP (serves the launcher UI, /health, /report),
//! WebSocket /ws for the lobby protocol, UDP for P2P rendezvous and spectator relay. All logic is in sc6-core.
mod config;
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
use sc6_core::hub::{Hub, HubOpts, Out};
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

pub struct App {
    hub: Mutex<Hub>,
    conns: Mutex<HashMap<u64, Sender<String>>>,
    udp: Arc<UdpSocket>,
    next_conn: AtomicU64,
    cfg: config::Config,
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
    let hub = Hub::new(accounts, HubOpts { min_version: cfg.min_version.clone(), download_url: cfg.download_url.clone(), offer_ms: cfg.offer_ms, fixed_random: None });
    let udp = match UdpSocket::bind((cfg.bind.as_str(), cfg.udp_port)).await {
        Ok(s) => Arc::new(s),
        Err(e) => { warn!("could not open UDP port {}: {e}", cfg.udp_port); std::process::exit(1); }
    };
    let listener = match tokio::net::TcpListener::bind((cfg.bind.as_str(), cfg.port)).await {
        Ok(l) => l,
        Err(e) => { warn!("could not open TCP port {}: {e}", cfg.port); std::process::exit(1); }
    };
    let app = Arc::new(App { hub: Mutex::new(hub), conns: Mutex::new(HashMap::new()), udp: udp.clone(), next_conn: AtomicU64::new(1), cfg: cfg.clone() });

    // UDP rendezvous
    let a = app.clone();
    tokio::spawn(async move {
        let mut buf = vec![0u8; 65536];
        loop {
            let Ok((n, from)) = a.udp.recv_from(&mut buf).await else { continue };
            if n > UDP_MAX { continue; }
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
                    std::process::exit(0);
                }
            }
            a.with_hub(|h| {
                h.tick_matchmaking(wall_ms());
                if let Err(e) = h.accounts.save_if_due(wall_ms()) { warn!("[{}] could not save accounts: {e}", ts()); }
            });
        }
    });

    let router = Router::new()
        .route("/ws", get(ws_upgrade))
        .route("/health", any(health))
        .route("/report", any(report))
        .fallback(static_files::serve)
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
    let Ok(bytes) = axum::body::to_bytes(body, reports::MAX_REPORT_BYTES).await else {
        return json_reply(413, json!({ "error": "Report too large." }));
    };
    let dir = app.cfg.reports.clone();
    let (status, reply, log) = tokio::task::spawn_blocking(move || reports::store_report(&bytes, &pid, &dir, wall_ms(), reports::MAX_DAY_BYTES))
        .await.unwrap_or((500, json!({ "error": "The server could not store the report." }), None));
    if let Some(l) = log { say!("[{}] {}", ts(), l); }
    json_reply(status, reply)
}

async fn ws_upgrade(State(app): State<Arc<App>>, ConnectInfo(addr): ConnectInfo<SocketAddr>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(WS_MAX_PAYLOAD).max_frame_size(WS_MAX_PAYLOAD).on_upgrade(move |s| ws_conn(app, s, addr))
}

async fn ws_conn(app: Arc<App>, socket: WebSocket, addr: SocketAddr) {
    let cid = app.next_conn.fetch_add(1, Ordering::Relaxed);
    let (tx, mut rx) = channel::<String>(OUT_QUEUE);
    app.conns.lock().unwrap_or_else(|e| e.into_inner()).insert(cid, tx);
    let remote = json!({ "address": addr.ip().to_string() });
    app.with_hub(|h| h.connect(cid, remote, wall_ms()));
    let (mut sink, mut stream) = socket.split();
    let mut ping = tokio::time::interval(Duration::from_secs(15));
    ping.tick().await;
    let mut alive = true;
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
                let Ok(v) = serde_json::from_str::<Value>(&data) else { continue };
                app.with_hub(|h| h.handle(cid, &v, wall_ms()));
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

    /// A socket that never takes another frame (the client's TCP window stays full).
    struct Stuck;
    impl futures_util::Sink<Message> for Stuck {
        type Error = ();
        fn poll_ready(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), ()>> { std::task::Poll::Pending }
        fn start_send(self: std::pin::Pin<&mut Self>, _: Message) -> Result<(), ()> { Ok(()) }
        fn poll_flush(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), ()>> { std::task::Poll::Pending }
        fn poll_close(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), ()>> { std::task::Poll::Pending }
    }

    /// A send to a stuck socket gives up (so the connection loop ends and the hub hears of the disconnect).
    #[tokio::test]
    async fn a_send_to_a_stuck_socket_gives_up() {
        let limit = Duration::from_millis(50);
        let r = tokio::time::timeout(limit * 20, send_timed(&mut Stuck, Message::Text("x".into()), limit)).await;
        assert_eq!(r, Ok(false), "the send gave up within its timeout");
    }
}
