// SPDX-License-Identifier: MIT
//! O1: the lobby server checks passwords (scrypt, tens of ms) outside its one hub lock. With `defer_auth` the hub
//! does every cheap check, then hands the hash work out (Out::Auth) and finishes the login in `auth_done`.
use sc6_core::accounts::{hash_password, verify_password, AccountStore};
use sc6_core::hub::{AuthJob, AuthResult, Hub, HubOpts, Out};
use serde_json::{json, Value};

fn hub() -> Hub {
    Hub::new(AccountStore::new(None).unwrap(), HubOpts { defer_auth: true, ..Default::default() })
}
fn ws(outs: &[Out], cid: u64, t: &str) -> Option<Value> {
    outs.iter().find_map(|o| match o { Out::Ws(c, m) if *c == cid && m["t"] == t => Some(m.clone()), _ => None })
}
fn job(outs: &[Out]) -> Option<(u64, AuthJob)> {
    outs.iter().find_map(|o| match o { Out::Auth(c, j) => Some((*c, j.clone())), _ => None })
}
fn run(j: &AuthJob) -> AuthResult {
    match j {
        AuthJob::Login { msg, rec } => AuthResult::Login(rec.as_ref().is_some_and(|r| verify_password(msg["password"].as_str().unwrap_or(""), r))),
        AuthJob::Register { msg } => AuthResult::Register(hash_password(msg["password"].as_str().unwrap_or(""))),
    }
}

#[test]
fn register_and_login_hash_outside_the_hub() {
    let mut h = hub();
    h.connect(1, json!({}), 0.0);
    h.drain();
    let reg = json!({ "t": "register", "username": "Alpha", "password": "hunter22" });
    h.handle(1, &reg, 1.0);
    let outs = h.drain();
    assert!(ws(&outs, 1, "welcome").is_none(), "no hashing inside handle");
    let (cid, j) = job(&outs).expect("a hash job");
    h.auth_done(cid, &j, run(&j), 2.0);
    assert!(ws(&h.drain(), 1, "welcome").is_some());

    h.connect(2, json!({}), 3.0);
    h.drain();
    h.handle(2, &json!({ "t": "login", "username": "alpha", "password": "wrong!" }), 4.0);
    let (cid, j) = job(&h.drain()).expect("a verify job");
    h.auth_done(cid, &j, run(&j), 5.0);
    assert_eq!(ws(&h.drain(), 2, "error").unwrap()["code"], "bad_login");
    h.handle(2, &json!({ "t": "login", "username": "alpha", "password": "hunter22" }), 6.0);
    let (cid, j) = job(&h.drain()).unwrap();
    h.auth_done(cid, &j, run(&j), 7.0);
    assert!(ws(&h.drain(), 2, "welcome").is_some());
}

#[test]
fn cheap_checks_run_before_any_hash_work() {
    let mut h = hub();
    h.connect(1, json!({}), 0.0);
    h.drain();
    h.handle(1, &json!({ "t": "register", "username": "x", "password": "hunter22" }), 1.0);
    let outs = h.drain();
    assert!(job(&outs).is_none(), "a bad name costs no hash");
    assert_eq!(ws(&outs, 1, "error").unwrap()["code"], "bad_username");
}

#[test]
fn a_connection_gone_before_the_hash_finishes_is_ignored() {
    let mut h = hub();
    h.connect(1, json!({}), 0.0);
    h.drain();
    h.handle(1, &json!({ "t": "register", "username": "Alpha", "password": "hunter22" }), 1.0);
    let (cid, j) = job(&h.drain()).unwrap();
    h.disconnect(1, 2.0);
    h.drain();
    h.auth_done(cid, &j, run(&j), 3.0);
    assert!(h.drain().iter().all(|o| !matches!(o, Out::Ws(1, _))));
    assert!(h.online.is_empty());
}
