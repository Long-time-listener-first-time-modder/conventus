// SPDX-License-Identifier: MIT
use sc6_core::accounts::AccountStore;
use serde_json::json;
use std::path::PathBuf;

fn fixture() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/node-accounts.json") }

#[test]
fn loads_node_written_file_and_verifies_passwords() {
    // a file the Node server wrote (pre-ladders format), loaded from a temp copy: loading migrates it and backs it up
    let dir = std::env::temp_dir().join(format!("sc6-node-acct-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("accounts.json");
    std::fs::copy(fixture(), &file).unwrap();
    let mut s = AccountStore::new(Some(file.clone())).unwrap();
    assert_eq!(std::fs::read_to_string(dir.join("accounts.json.pre-ladders.bak")).unwrap(), std::fs::read_to_string(fixture()).unwrap());
    let saved: serde_json::Value = serde_json::from_str(&s.to_file_json()).unwrap();
    let alpha = &saved["players"][0];
    assert_eq!(alpha["ladders"]["purist"]["rating"], 1601);
    assert_eq!(alpha["ladders"]["purist"]["rankedGames"], 7);
    assert_eq!(alpha["ladders"]["nhb"]["rating"], 1500);
    assert!(alpha.get("rating").is_none());
    assert_eq!(alpha["wins"], 7);
    s.file = None;
    for (u, p) in [("alpha", "hunter22"), ("BRAVO_1", "pässwörd!"), ("charlie-x", "sixsix")] {
        assert!(s.login(&json!(u), &json!(p)).is_ok(), "login {u}");
    }
    assert_eq!(s.login(&json!("alpha"), &json!("nope")).unwrap_err().code, "bad_login");
    let tok = s.sessions.keys().next().unwrap().clone();
    let (prof, _) = s.resume(&json!(tok)).unwrap();
    assert_eq!(prof["username"], "Alpha");
    assert!(prof.get("pw").is_none() && prof.get("recent").is_none());
    assert_eq!(prof["rating"], 1601);
}

#[test]
fn save_is_atomic_rename() {
    let dir = std::env::temp_dir().join(format!("sc6-acct-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let file = dir.join("sub/accounts.json");
    let mut s = AccountStore::new(Some(file.clone())).unwrap();
    let (p, _) = s.register(&json!("Zed_9"), &json!("secret1")).unwrap();
    assert!(file.exists(), "register saves at once");
    assert!(!dir.join("sub/accounts.json.tmp").exists(), "temp file renamed away");
    let again = AccountStore::new(Some(file.clone())).unwrap();
    assert_eq!(again.public_profile(p["id"].as_str().unwrap())["username"], "Zed_9");
    std::fs::remove_dir_all(&dir).unwrap();
}
