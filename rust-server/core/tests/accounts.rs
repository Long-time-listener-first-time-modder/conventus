use sc6_core::accounts::AccountStore;
use serde_json::json;
use std::path::PathBuf;

fn fixture() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/node-accounts.json") }

#[test]
fn loads_node_written_file_and_verifies_passwords() {
    let text = std::fs::read_to_string(fixture()).unwrap();
    let mut s = AccountStore::new(Some(fixture())).unwrap();
    // byte-identical round trip of a file the Node server wrote
    assert_eq!(s.to_file_json(), text);
    s.file = None; // never write the fixture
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
