// SPDX-License-Identifier: MIT
//! Player pictures (the launcher's Steam picture): stored as <dir>/<playerId>.webp, at most 32 KB, WebP or PNG,
//! 20 uploads a player per UTC day. <dir>/blocked.txt (one id a line, edited by tools/avatar.js) blocks a player's
//! picture without a restart. The account keeps only `avatar` = hash(bytes) (FNV-1a 64, 16 hex; the launcher computes
//! the same to skip re-uploading an unchanged picture).
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

pub const MAX_AVATAR_BYTES: usize = 32 * 1024;
pub const MAX_UPLOADS_PER_DAY: u32 = 20;
static DAY: Mutex<Option<HashMap<(String, i64), u32>>> = Mutex::new(None);

pub fn hash(b: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for &x in b { h ^= x as u64; h = h.wrapping_mul(0x100000001b3); }
    format!("{h:016x}")
}
fn safe_id(pid: &str) -> bool { !pid.is_empty() && pid.len() <= 40 && pid.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-') }
pub fn is_blocked(dir: &Path, pid: &str) -> bool {
    std::fs::read_to_string(dir.join("blocked.txt")).map(|s| s.lines().any(|l| l.trim() == pid)).unwrap_or(false)
}
pub fn path(dir: &Path, pid: &str) -> Option<std::path::PathBuf> { safe_id(pid).then(|| dir.join(format!("{pid}.webp"))) }

/// Stores the picture; Ok(hash) or Err((http status, message)).
pub fn store(dir: &Path, pid: &str, b: &[u8], now_ms: f64) -> Result<String, (u16, &'static str)> {
    let Some(p) = path(dir, pid) else { return Err((400, "Bad player id.")) };
    if b.len() > MAX_AVATAR_BYTES { return Err((413, "Picture too large.")); }
    let png = b.starts_with(&[0x89, b'P', b'N', b'G']);
    let webp = b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP";
    if !png && !webp { return Err((415, "Only WebP or PNG pictures.")); }
    if is_blocked(dir, pid) { return Err((403, "Your picture was removed by the server owner.")); }
    {
        let day = (now_ms / 86_400_000.0).floor() as i64;
        let mut g = DAY.lock().unwrap_or_else(|e| e.into_inner());
        let m = g.get_or_insert_with(HashMap::new);
        m.retain(|k, _| k.1 >= day);
        let n = m.entry((pid.to_string(), day)).or_insert(0);
        if *n >= MAX_UPLOADS_PER_DAY { return Err((429, "Too many picture changes today.")); }
        *n += 1;
    }
    std::fs::create_dir_all(dir).map_err(|_| (500, "Could not store the picture."))?;
    let tmp = dir.join(format!("{pid}.tmp"));
    std::fs::write(&tmp, b).and_then(|_| std::fs::rename(&tmp, &p)).map_err(|_| (500, "Could not store the picture."))?;
    Ok(hash(b))
}
pub fn remove(dir: &Path, pid: &str) { if let Some(p) = path(dir, pid) { let _ = std::fs::remove_file(p); } }

#[cfg(test)]
mod tests {
    use super::*;
    fn dir(n: &str) -> std::path::PathBuf { let d = std::env::temp_dir().join(format!("sc6av-{n}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); d }
    fn webp() -> Vec<u8> { let mut v = b"RIFF\0\0\0\0WEBPVP8 ".to_vec(); v.extend([1u8; 20]); v }
    #[test] fn stores_webp() { let d = dir("a"); let h = store(&d, "p1", &webp(), 0.0).unwrap(); assert_eq!(h.len(), 16); assert!(d.join("p1.webp").exists()); }
    #[test] fn rejects_other_formats() { assert_eq!(store(&dir("b"), "p1", b"GIF89a....", 0.0).unwrap_err().0, 415); }
    #[test] fn rejects_big() { let mut v = webp(); v.resize(MAX_AVATAR_BYTES + 1, 0); assert_eq!(store(&dir("c"), "p1", &v, 0.0).unwrap_err().0, 413); }
    #[test] fn day_limit() {
        let d = dir("d");
        for _ in 0..20 { store(&d, "lim", &webp(), 5.0).unwrap(); }
        assert_eq!(store(&d, "lim", &webp(), 5.0).unwrap_err().0, 429);
        assert!(store(&d, "lim", &webp(), 86_400_000.0 + 5.0).is_ok());
    }
    #[test] fn blocked_refused() { let d = dir("e"); std::fs::create_dir_all(&d).unwrap(); std::fs::write(d.join("blocked.txt"), "x\nbad\n").unwrap(); assert_eq!(store(&d, "bad", &webp(), 0.0).unwrap_err().0, 403); }
    #[test] fn bad_ids() { assert!(path(Path::new("."), "../x").is_none()); }
    #[test] fn hash_known() { assert_eq!(hash(b""), "cbf29ce484222325"); }
}
