// SPDX-License-Identifier: MIT
//! L9: the per-player daily report limit holds when reports arrive at the same moment (each runs on its own
//! blocking thread in the server).
use sc6_core::reports::{store_report, MAX_REPORTS_PER_DAY};
use std::io::Write;
use std::sync::{Arc, Barrier};

#[test]
fn simultaneous_reports_cannot_pass_the_daily_limit() {
    let dir = std::env::temp_dir().join(format!("sc6-reports-race-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    gz.write_all(br#"{"meta":{},"files":[]}"#).unwrap();
    let body = Arc::new(gz.finish().unwrap());
    let n = 40;
    let gate = Arc::new(Barrier::new(n));
    let threads: Vec<_> = (0..n).map(|_| {
        let (dir, body, gate) = (dir.clone(), body.clone(), gate.clone());
        std::thread::spawn(move || { gate.wait(); store_report(&body, "SC6-AAAA-BBBB", &dir, 1.7e12, u64::MAX).0 })
    }).collect();
    let stored = threads.into_iter().map(|t| t.join().unwrap()).filter(|s| *s == 201).count();
    let files = std::fs::read_dir(&dir).unwrap().count();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(stored <= MAX_REPORTS_PER_DAY && files <= MAX_REPORTS_PER_DAY, "{stored} stored, {files} files");
}
