// SPDX-License-Identifier: MIT
//! SOULCALIBUR VI roster (port of server/src/roster.js). See that file's history for how gameIds were found.
use serde_json::{json, Value};

pub struct Fighter { pub id: &'static str, pub name: &'static str, pub game_id: Option<i64>, pub dlc: bool }

const fn f(id: &'static str, name: &'static str, g: i64) -> Fighter { Fighter { id, name, game_id: Some(g), dlc: false } }
const fn d(id: &'static str, name: &'static str, g: Option<i64>) -> Fighter { Fighter { id, name, game_id: g, dlc: true } }

pub const ROSTER: [Fighter; 29] = [
    f("sophitia", "Sophitia", 5), f("siegfried", "Siegfried", 6), f("nightmare", "Nightmare", 11),
    f("mitsurugi", "Mitsurugi", 0), f("taki", "Taki", 2), f("voldo", "Voldo", 4), f("ivy", "Ivy", 7),
    f("kilik", "Kilik", 8), f("xianghua", "Xianghua", 9), f("maxi", "Maxi", 3), f("astaroth", "Astaroth", 12),
    f("seongmina", "Seong Mi-na", 1), f("groh", "Grøh", 19), f("zasalamel", "Zasalamel", 17), f("talim", "Talim", 15),
    f("yoshimitsu", "Yoshimitsu", 10), f("tira", "Tira", 16), f("raphael", "Raphael", 14), f("cervantes", "Cervantes", 13),
    f("azwel", "Azwel", 20), f("geralt", "Geralt", 21), f("inferno", "Inferno", 26),
    d("2b", "2B", Some(28)), d("amy", "Amy", Some(30)), d("cassandra", "Cassandra", Some(29)), d("hilde", "Hilde", Some(31)),
    d("haohmaru", "Haohmaru", Some(32)), d("setsuka", "Setsuka", Some(33)), d("hwangseo", "Hwangseo", Some(34)),
];

pub const STAGES: [&str; 1] = ["random"];

pub fn is_roster_id(id: &str) -> bool { ROSTER.iter().any(|c| c.id == id) }

pub fn fighter_json(c: &Fighter) -> Value {
    let mut v = json!({ "id": c.id, "name": c.name, "gameId": c.game_id });
    if c.dlc { v["dlc"] = json!(true); }
    v
}
pub fn roster_json() -> Value { Value::Array(ROSTER.iter().map(fighter_json).collect()) }
pub fn stages_json() -> Value { json!(STAGES) }

/// Fighters "random" may land on. Ranked: the base cast, plus the player's owned DLC, plus Inferno in No Holds Barred
/// (never a fighter without a game id - the mod cannot load it). Other modes: the base cast without Inferno (as before).
/// `owned` = roster ids of the DLC fighters the player's game owns; None = an older launcher that sent no list.
pub fn random_pool(mode: &str, ladder: &str, owned: Option<&[String]>) -> Vec<&'static str> {
    let has = |id: &str| owned.map(|o| o.iter().any(|x| x == id)).unwrap_or(false);
    ROSTER.iter().filter(|c| {
        if c.id == "inferno" { return mode == "ranked" && ladder == "nhb"; }
        if !c.dlc { return true; }
        mode == "ranked" && c.game_id.is_some() && has(c.id)
    }).map(|c| c.id).collect()
}

/// Why a player may not pick `id` (None = allowed). Purist ranked bans Inferno; a DLC fighter missing from the
/// player's owned list is refused (no list = older launcher: not checked).
pub fn pick_refusal(id: &str, mode: &str, ladder: &str, owned: Option<&[String]>) -> Option<&'static str> {
    let Some(c) = ROSTER.iter().find(|c| c.id == id) else { return Some("Unknown character.") };
    if mode == "ranked" && ladder == "purist" && c.id == "inferno" { return Some("Inferno is not allowed in Purist Ranked."); }
    if c.dlc { if let Some(o) = owned { if !o.iter().any(|x| x == id) { return Some("You don't own that fighter."); } } }
    None
}
