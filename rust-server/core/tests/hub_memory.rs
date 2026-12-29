// SPDX-License-Identifier: MIT
//! Pre-alpha review: a public lobby runs for weeks; per-pair matchmaking memory must not grow without end.
use sc6_core::accounts::AccountStore;
use sc6_core::hub::{Hub, HubOpts};
use serde_json::json;

#[test]
fn expired_pair_blocks_and_link_results_are_forgotten() {
    let mut h = Hub::new(AccountStore::new(None).unwrap(), HubOpts::default());
    let now = 100_000_000.0;
    h.blocks.insert("A|B".into(), now - 1.0);                  // block over
    h.blocks.insert("C|D".into(), now + 60_000.0);             // still blocked
    h.pair_info.insert("A|B".into(), json!({ "ping": 40, "bars": 5, "at": now - 11.0 * 60_000.0 }));   // older than the 10 min cache
    h.pair_info.insert("C|D".into(), json!({ "ping": 40, "bars": 5, "at": now - 60_000.0 }));
    h.tick_matchmaking(now);
    assert!(!h.blocks.contains_key("A|B"));
    assert!(h.blocks.contains_key("C|D"));
    assert!(!h.pair_info.contains_key("A|B"));
    assert!(h.pair_info.contains_key("C|D"));
}
