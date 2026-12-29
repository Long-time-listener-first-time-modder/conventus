// SPDX-License-Identifier: MIT
//! Server settings. Precedence: command-line flags > SC6_* environment variables > conventus-server.toml > defaults.
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct Config {
    pub bind: String,
    pub udp_bind: String,
    pub port: u16,
    pub udp_port: u16,
    pub data: PathBuf,
    pub reports: PathBuf,
    pub ui: Option<PathBuf>,
    pub portraits: Option<PathBuf>,
    pub min_version: Option<String>,
    pub download_url: Option<String>,
    pub launcher_keys: Vec<String>,
    pub chat_needs_game: bool,
    pub offer_ms: Option<f64>,
}

pub const HELP: &str = "conventus-server - Conventus (SC6 Netplay) lobby server

Usage: conventus-server [options]

  --port <n>           TCP port for HTTP + WebSocket /ws        (SC6_PORT, default 7460)
  --udp-port <n>       UDP port for match rendezvous             (SC6_UDP_PORT, default 7461)
  --bind <addr>        address for HTTP + WebSocket              (SC6_BIND, default 0.0.0.0; 127.0.0.1 behind Caddy)
  --udp-bind <addr>    address for the UDP rendezvous            (SC6_UDP_BIND, default: the --bind address)
  --data <file>        accounts file; tournaments.json sits beside it (SC6_DATA, default <exe dir>/data/accounts.json)
  --reports <dir>      where tester reports are stored           (SC6_REPORTS, default <data dir>/reports)
  --ui <dir>           serve the launcher UI from this folder    (SC6_UI, default: the copy built into the binary)
  --portraits <dir>    optional portrait images for /portraits/  (SC6_PORTRAITS)
  --min-version <v>    turn away older launchers                 (SC6_MIN_VERSION)
  --download-url <u>   where outdated launchers are sent         (SC6_DOWNLOAD_URL)
  --launcher-key <k>   only let launchers in that have this key; several with commas
                       (SC6_LAUNCHER_KEY; installer/launcher.key, best set by environment or settings file)
  --chat-needs-game <yes|no>  chat only once an account has run the game (SC6_CHAT_NEEDS_GAME, default no)
  --offer-ms <n>       how long a ranked match offer waits       (SC6_OFFER_MS, default 15000)
  --config <file>      settings file (default <exe dir>/conventus-server.toml)
  --help               this text

Settings file keys use the flag names with underscores, e.g.  port = 7460  udp_port = 7461  data = \"data/accounts.json\".
Relative paths in the settings file are relative to the file itself.";

const KEYS: [&str; 13] = ["port", "udp_port", "bind", "udp_bind", "data", "reports", "ui", "portraits", "min_version", "download_url", "offer_ms", "launcher_key", "chat_needs_game"];

pub fn exe_dir() -> PathBuf {
    std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_else(|| PathBuf::from("."))
}

/// Builds the config from args (without the program name) and the environment.
pub fn load(args: &[String]) -> Result<Config, String> {
    let mut flags: HashMap<String, String> = HashMap::new();
    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        if a == "--help" || a == "-h" { return Err(HELP.to_string()); }
        let Some(name) = a.strip_prefix("--") else { return Err(format!("unknown argument {a}\n\n{HELP}")) };
        let (name, val) = match name.split_once('=') {
            Some((n, v)) => (n.to_string(), v.to_string()),
            None => { i += 1; (name.to_string(), args.get(i).cloned().ok_or(format!("--{name} needs a value"))?) }
        };
        let key = name.replace('-', "_");
        if key != "config" && !KEYS.contains(&key.as_str()) { return Err(format!("unknown option --{name}\n\n{HELP}")); }
        flags.insert(key, val);
        i += 1;
    }

    // settings file
    let cfg_path = flags.get("config").map(PathBuf::from).or_else(|| std::env::var("SC6_CONFIG").ok().map(PathBuf::from))
        .unwrap_or_else(|| exe_dir().join("conventus-server.toml"));
    let explicit = flags.contains_key("config") || std::env::var("SC6_CONFIG").is_ok();
    let mut file: HashMap<String, String> = HashMap::new();
    let cfg_dir = cfg_path.parent().map(Path::to_path_buf).unwrap_or_default();
    if cfg_path.exists() {
        let text = std::fs::read_to_string(&cfg_path).map_err(|e| format!("{}: {e}", cfg_path.display()))?;
        let t: toml::Table = text.parse().map_err(|e| format!("{}: {e}", cfg_path.display()))?;
        for (k, v) in t {
            if !KEYS.contains(&k.as_str()) { return Err(format!("{}: unknown key {k}", cfg_path.display())); }
            let s = match v { toml::Value::String(s) => s, other => other.to_string() };
            file.insert(k, s);
        }
    } else if explicit {
        return Err(format!("settings file not found: {}", cfg_path.display()));
    }

    let get = |k: &str| -> Option<(String, bool)> {
        if let Some(v) = flags.get(k) { return Some((v.clone(), false)); }
        let env = format!("SC6_{}", k.to_uppercase());
        if let Ok(v) = std::env::var(&env) { if !v.is_empty() { return Some((v, false)); } }
        file.get(k).map(|v| (v.clone(), true))
    };
    let path = |k: &str| get(k).map(|(v, from_file)| { let p = PathBuf::from(v); if from_file && p.is_relative() { cfg_dir.join(p) } else { p } });
    let port = |k: &str, d: u16| -> Result<u16, String> {
        match get(k) { None => Ok(d), Some((v, _)) => v.trim().parse().map_err(|_| format!("{k}: not a port number: {v}")) }
    };

    let data = path("data").unwrap_or_else(|| exe_dir().join("data").join("accounts.json"));
    let reports = path("reports").unwrap_or_else(|| data.parent().map(Path::to_path_buf).unwrap_or_default().join("reports"));
    let bind = get("bind").map(|x| x.0).unwrap_or_else(|| "0.0.0.0".into());
    Ok(Config {
        udp_bind: get("udp_bind").map(|x| x.0).unwrap_or_else(|| bind.clone()),
        bind,
        port: port("port", 7460)?,
        udp_port: port("udp_port", 7461)?,
        data,
        reports,
        ui: path("ui"),
        portraits: path("portraits"),
        min_version: get("min_version").map(|x| x.0).filter(|s| !s.is_empty()),
        download_url: get("download_url").map(|x| x.0).filter(|s| !s.is_empty()),
        launcher_keys: get("launcher_key").map(|x| x.0.split(',').map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).collect()).unwrap_or_default(),
        chat_needs_game: get("chat_needs_game").is_some_and(|x| matches!(x.0.trim(), "yes" | "true" | "1")),
        offer_ms: get("offer_ms").and_then(|x| x.0.trim().parse::<f64>().ok()).filter(|x| *x > 0.0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn args(a: &[&str]) -> Vec<String> { a.iter().map(|s| s.to_string()).collect() }

    /// Behind Caddy the WebSocket port must listen on 127.0.0.1 only (else clients bypass TLS), while the UDP
    /// rendezvous stays public: two separate bind settings.
    #[test]
    fn udp_bind_defaults_to_bind_and_can_differ() {
        let c = load(&args(&["--config", "Cargo.toml.missing-is-fine", "--bind", "127.0.0.1"])).err();
        assert!(c.is_some(), "an explicit missing settings file is an error");
        let c = load(&args(&["--bind", "127.0.0.1"])).unwrap();
        assert_eq!(c.udp_bind, "127.0.0.1");
        let c = load(&args(&["--bind", "127.0.0.1", "--udp-bind", "0.0.0.0"])).unwrap();
        assert_eq!((c.bind.as_str(), c.udp_bind.as_str()), ("127.0.0.1", "0.0.0.0"));
    }
}
