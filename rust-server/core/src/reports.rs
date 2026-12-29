// SPDX-License-Identifier: MIT
//! POST /report: a tester's "Send report" from the launcher (port of reports.js).
//! Body: gzipped JSON { meta, files: [{ name, text }] }; header Authorization: Bearer <session token>.
//! Stored as <dir>/<YYYYMMDD>-<playerId>-<6 hex>.json.gz. Limits: 2 MB body, 10 reports per player per UTC day, and
//! a global byte cap per UTC day (accounts are free, so the per-player limit alone can't protect the disk).
use rand::RngCore;
use serde_json::{json, Value};
use std::io::Read;
use std::path::Path;

pub const MAX_REPORT_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_REPORTS_PER_DAY: usize = 10;
pub const MAX_DAY_BYTES: u64 = 200 * 1024 * 1024;
const MAX_UNZIPPED: u64 = 32 * 1024 * 1024;
/// count-then-write must not interleave between reports arriving together (the limits would not hold)
static STORE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The player id for an `Authorization: Bearer <token>` header, if the session is live.
pub fn auth_player(authorization: Option<&str>, accounts: &crate::accounts::AccountStore) -> Option<String> {
    let tok = authorization?.strip_prefix("Bearer ")?;
    if tok.is_empty() { return None; }
    accounts.player_for_token(tok)
}

/// UTC YYYYMMDD for a ms timestamp.
pub fn ymd(ms: f64) -> String {
    let days = (ms / 86_400_000.0).floor() as i64;
    // civil_from_days (H. Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{:04}{:02}{:02}", y, m, d)
}

/// Checks and stores a report body (already size-limited by the caller). Returns (HTTP status, JSON reply, log line).
pub fn store_report(body: &[u8], player_id: &str, dir: &Path, now: f64, max_day_bytes: u64) -> (u16, Value, Option<String>) {
    let mut text = Vec::new();
    let ok = flate2::read::GzDecoder::new(body).take(MAX_UNZIPPED + 1).read_to_end(&mut text).is_ok() && (text.len() as u64) <= MAX_UNZIPPED;
    let report: Option<Value> = if ok { std::str::from_utf8(&text).ok().and_then(|s| serde_json::from_str(s).ok()) } else { None };
    let valid = matches!(&report, Some(Value::Object(o)) if o.get("files").map(Value::is_array).unwrap_or(false));
    if !valid { return (400, json!({ "error": "Bad report." }), None); }
    let res = (|| -> std::io::Result<(u16, Value, Option<String>)> {
        let _one_at_a_time = STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let day = ymd(now);
        std::fs::create_dir_all(dir)?;
        let mut todays = vec![];
        for e in std::fs::read_dir(dir)? {
            let e = e?;
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with(&format!("{day}-")) { todays.push((name, e.metadata()?.len())); }
        }
        let mine = todays.iter().filter(|(f, _)| f.starts_with(&format!("{day}-{player_id}-"))).count();
        if mine >= MAX_REPORTS_PER_DAY { return Ok((429, json!({ "error": "Too many reports today." }), None)); }
        let used: u64 = todays.iter().map(|(_, s)| *s).sum();
        if used + body.len() as u64 > max_day_bytes && !todays.is_empty() {
            return Ok((429, json!({ "error": "The server is taking no more reports today. Please try tomorrow." }), None));
        }
        let mut b = [0u8; 3];
        rand::thread_rng().fill_bytes(&mut b);
        let id: String = b.iter().map(|x| format!("{:02x}", x)).collect();
        std::fs::write(dir.join(format!("{day}-{player_id}-{id}.json.gz")), body)?;
        Ok((201, json!({ "id": id }), Some(format!("report {} from {} ({} bytes)", id, player_id, body.len()))))
    })();
    match res {
        Ok(r) => r,
        Err(e) => (500, json!({ "error": "The server could not store the report." }), Some(format!("report: could not store - {}", e))),
    }
}
