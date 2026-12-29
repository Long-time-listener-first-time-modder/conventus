// SPDX-License-Identifier: MIT
use sc6_core::accounts::AccountStore;
use sc6_core::namefilter::is_blocked;
use serde_json::json;

#[test]
fn blocks_plain_slurs_and_variants() {
    for n in ["nigger", "NIGGER", "n1gger", "n!gg3r", "nigga", "N_I_G_G_A", "ni.gg.er", "niggggger", "xX_nigger_Xx",
              "faggot", "f4gg0t", "fag", "f4g", "fag123", "kike", "k1ke", "k.i.k.e", "chink", "ch1nk", "spic", "sp1c",
              "wetback", "w3tback", "gook", "tranny", "tr4nny", "coon", "c00n", "retard", "r3tard", "dyke", "paki", "beaner", "n i g g e r",
              "n1gg3r_lover", "sandnigger", "Kike-Slayer"] {
        assert!(is_blocked(n), "{n} should be blocked");
    }
}

#[test]
fn passes_ordinary_names() {
    for n in ["Scunthorpe", "Niger", "Nigeria", "Cassandra", "Raccoon", "Tycoon", "Spicy", "Spice_Girl", "Pakistan", "Pakito",
              "Mike", "Mikey", "Likelike", "Fagin", "Fagan", "Dykstra", "VanDyke", "Chinook", "Chinkara", "Cocoon", "Retardant",
              "Taki", "Mitsurugi", "Siegfried", "Nightmare", "Voldo", "Ivy_Valentine", "Astaroth", "xX_Slayer_Xx", "Sophitia", "Kilik",
              "Zasalamel", "Hilde", "Geralt", "Raphael", "Tira", "Grieve", "Cervantes", "Seong-Mina", "Yoshimitsu", "Kenny"] {
        assert!(!is_blocked(n), "{n} should pass");
    }
}

#[test]
fn register_refuses_with_bad_name() {
    let mut s = AccountStore::new(None).unwrap();
    let e = s.register(&json!("n1gger"), &json!("hunter22")).unwrap_err();
    assert_eq!(e.code, "bad_name");
    assert!(s.register(&json!("Siegfried"), &json!("hunter22")).is_ok());
}
