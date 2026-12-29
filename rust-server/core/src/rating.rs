// SPDX-License-Identifier: MIT
//! Elo rating for ranked play, plus display tiers (port of server/src/rating.js).
use crate::js::{num, round};
use serde_json::{json, Value};
use std::sync::OnceLock;

pub struct Tier { pub min: f64, pub name: &'static str, pub short: &'static str }

pub const TIERS: [Tier; 7] = [
    Tier { min: 0.0, name: "Initiate", short: "I" },
    Tier { min: 1300.0, name: "Squire", short: "S" },
    Tier { min: 1450.0, name: "Knight", short: "K" },
    Tier { min: 1600.0, name: "Champion", short: "C" },
    Tier { min: 1750.0, name: "Paladin", short: "P" },
    Tier { min: 1900.0, name: "Warlord", short: "W" },
    Tier { min: 2100.0, name: "Soul Sovereign", short: "SS" },
];

pub fn tiers_json() -> Value {
    Value::Array(TIERS.iter().map(tier_json).collect())
}
pub fn tier_json(t: &Tier) -> Value { json!({ "min": num(t.min), "name": t.name, "short": t.short }) }

pub fn tier_for(rating: f64) -> &'static Tier {
    let mut t = &TIERS[0];
    for tier in TIERS.iter() { if rating >= tier.min { t = tier; } }
    t
}

const RANK_MINS: [(&str, [f64; 3]); 7] = [
    ("Initiate", [0.0, 1100.0, 1200.0]), ("Squire", [1300.0, 1350.0, 1400.0]), ("Knight", [1450.0, 1500.0, 1550.0]),
    ("Champion", [1600.0, 1650.0, 1700.0]), ("Paladin", [1750.0, 1800.0, 1850.0]), ("Warlord", [1900.0, 1965.0, 2030.0]),
    ("Soul Sovereign", [2100.0, 2200.0, 2300.0]),
];
const DIVS: [&str; 3] = ["III", "II", "I"];

#[derive(Clone, Debug)]
pub struct Rank { pub index: usize, pub min: f64, pub tier: &'static str, pub division: &'static str, pub name: String }

impl Rank {
    pub fn to_json(&self) -> Value {
        json!({ "index": self.index, "min": num(self.min), "tier": self.tier, "division": self.division, "name": self.name })
    }
}

pub fn ranks() -> &'static Vec<Rank> {
    static R: OnceLock<Vec<Rank>> = OnceLock::new();
    R.get_or_init(|| {
        let mut out = Vec::new();
        for (tier, mins) in RANK_MINS.iter() {
            for (d, min) in mins.iter().enumerate() {
                out.push(Rank { index: out.len(), min: *min, tier, division: DIVS[d], name: format!("{} {}", tier, DIVS[d]) });
            }
        }
        out
    })
}
pub fn ranks_json() -> Value { Value::Array(ranks().iter().map(Rank::to_json).collect()) }

pub fn rank_for(rating: f64) -> &'static Rank {
    let rs = ranks();
    let mut r = &rs[0];
    for rank in rs.iter() { if rating >= rank.min { r = rank; } }
    r
}

pub fn expected_score(ra: f64, rb: f64) -> f64 { 1.0 / (1.0 + 10f64.powf((rb - ra) / 400.0)) }

pub fn k_factor(games: f64) -> f64 { if games < 20.0 { 40.0 } else { 20.0 } }

pub struct Rated { pub a: f64, pub b: f64, pub delta_a: f64, pub delta_b: f64 }

pub fn rate_match(ra: f64, rb: f64, a_won: bool, games_a: f64, games_b: f64) -> Rated {
    let ea = expected_score(ra, rb);
    let sa = if a_won { 1.0 } else { 0.0 };
    let delta_a = round(k_factor(games_a) * (sa - ea));
    let delta_b = round(k_factor(games_b) * ((1.0 - sa) - (1.0 - ea)));
    Rated { a: ra + delta_a, b: rb + delta_b, delta_a, delta_b }
}

impl Rated {
    pub fn to_json(&self) -> Value { json!({ "a": num(self.a), "b": num(self.b), "deltaA": num(self.delta_a), "deltaB": num(self.delta_b) }) }
}
