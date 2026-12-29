// SPDX-License-Identifier: MIT
//! Tournament bracket logic: double elimination, pure (port of server/src/tournament.js).
//! Sets: W<r>-<i> winners side, L<r>-<i> losers side, GF grand final, GF2 bracket reset. A slot holds a player id,
//! None (not decided yet) or "BYE". A set with a BYE finishes on its own; a set with two players is "called".
use crate::js::num;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub const MIN_ENTRANTS: i64 = 4;
/// up to 500 players (a bracket of 512 with byes for the top seeds)
pub const MAX_ENTRANTS: i64 = 500;
pub const BYE: &str = "BYE";

#[derive(Debug, Clone)]
pub struct TournamentError { pub code: &'static str, pub message: String }
fn err(code: &'static str, m: &str) -> TournamentError { TournamentError { code, message: m.to_string() } }
type R<T> = Result<T, TournamentError>;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entrant {
    pub id: String,
    #[serde(serialize_with = "ser_num")]
    pub rating: f64,
    pub checked_in: bool,
    #[serde(flatten)] pub extra: Map<String, Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Dest { pub set: String, pub slot: String }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Set {
    pub id: String,
    pub side: String,
    pub round: i64,
    pub a: Option<String>,
    pub b: Option<String>,
    pub best_of: i64,
    pub wins: IndexMap<String, i64>,
    pub voids: i64,
    pub state: String,
    pub winner: Option<String>,
    pub loser: Option<String>,
    pub to_w: Option<Dest>,
    pub to_l: Option<Dest>,
    #[serde(flatten)] pub extra: Map<String, Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Tournament {
    pub id: Value,
    pub name: Value,
    pub host_id: Value,
    pub size: i64,
    pub state: String,
    pub entrants: Vec<Entrant>,
    pub seeds: IndexMap<String, i64>,
    pub sets: Vec<Set>,
    pub champion: Option<String>,
    #[serde(flatten)] pub extra: Map<String, Value>,
}

fn json_of<T: Serialize>(x: &T) -> Value { serde_json::to_value(x).unwrap() }

fn ser_num<S: serde::Serializer>(x: &f64, s: S) -> Result<S::Ok, S::Error> { num(*x).serialize(s) }

/// JS `x | 0` for the size argument.
fn to_int32(v: &Value) -> i64 {
    let x = crate::js::to_number(v);
    if !x.is_finite() { 0 } else { (x.trunc() as i64) as i32 as i64 }
}

pub fn create_tournament(id: Value, name: Value, host_id: Value, size: Option<&Value>) -> Tournament {
    let size = match size { None => MAX_ENTRANTS, Some(v) => to_int32(v) };  // JS default applies to undefined only
    let size = MIN_ENTRANTS.max(MAX_ENTRANTS.min(size));
    Tournament { id, name, host_id, size, state: "open".into(), entrants: vec![], seeds: IndexMap::new(), sets: vec![], champion: None, extra: Map::new() }
}

impl Tournament {
    pub fn join(&mut self, id: &str, rating: f64) -> R<()> {
        if self.state != "open" { return Err(err("closed", "This tournament has already started.")); }
        if self.entrants.iter().any(|e| e.id == id) { return Ok(()); }
        if self.entrants.len() as i64 >= self.size { return Err(err("full", "This tournament is full.")); }
        self.entrants.push(Entrant { id: id.into(), rating, checked_in: false, extra: Map::new() });
        Ok(())
    }

    pub fn leave(&mut self, id: &str) -> R<()> {
        if self.state != "open" { return Err(err("closed", "This tournament has already started.")); }
        self.entrants.retain(|e| e.id != id);
        Ok(())
    }

    pub fn check_in(&mut self, id: &str) -> R<()> {
        match self.entrants.iter_mut().find(|e| e.id == id) {
            None => Err(err("not_entrant", "You are not in this tournament.")),
            Some(e) => { e.checked_in = true; Ok(()) }
        }
    }

    /// Locks the bracket. Entrants not checked in are dropped. Returns the ids of the sets called right away.
    pub fn start(&mut self) -> R<Vec<String>> {
        if self.state != "open" { return Err(err("closed", "This tournament has already started.")); }
        let mut players: Vec<Entrant> = self.entrants.iter().filter(|e| e.checked_in).cloned().collect();
        if (players.len() as i64) < MIN_ENTRANTS {
            return Err(err("too_few", &format!("At least {} checked-in players are needed.", MIN_ENTRANTS)));
        }
        // JS sort is stable: equal ratings keep entry order.
        players.sort_by(|a, b| b.rating.partial_cmp(&a.rating).unwrap_or(std::cmp::Ordering::Equal));
        // a Mod's manual order (tournament roles) wins; players it leaves out follow, by rating
        if let Some(order) = self.extra.get("manualSeeds").and_then(Value::as_array) {
            let pos = |id: &str| order.iter().position(|x| x.as_str() == Some(id)).unwrap_or(usize::MAX);
            players.sort_by_key(|e| pos(&e.id));
        }
        self.seeds = players.iter().enumerate().map(|(i, e)| (e.id.clone(), i as i64 + 1)).collect();
        self.entrants = players;
        self.state = "running".into();

        let n = self.entrants.len();
        let p = n.next_power_of_two();
        let k = p.trailing_zeros() as usize;
        let mk = |id: String, side: &str, round: usize, best_of: i64| Set {
            id, side: side.into(), round: round as i64, a: None, b: None, best_of, wins: IndexMap::new(), voids: 0,
            state: "waiting".into(), winner: None, loser: None, to_w: None, to_l: None, extra: Map::new(),
        };
        let mut w: Vec<Vec<Set>> = vec![vec![]];
        for r in 1..=k { w.push((0..p >> r).map(|i| mk(format!("W{}-{}", r, i + 1), "W", r, 3)).collect()); }
        let lr = 2 * (k - 1);
        let mut l: Vec<Vec<Set>> = vec![vec![]];
        for r in 1..=lr {
            let cnt = if r == 1 { p / 4 } else if r % 2 == 0 { p >> (r / 2 + 1) } else { p >> ((r - 1) / 2 + 2) };
            l.push((0..cnt).map(|i| mk(format!("L{}-{}", r, i + 1), "L", r, 3)).collect());
        }
        let gf = mk("GF".into(), "GF", 1, 5);
        let gf2 = mk("GF2".into(), "GF", 2, 5);
        let to = |s: &Set, slot: &str| Some(Dest { set: s.id.clone(), slot: slot.into() });
        for r in 1..=k {
            for i in 0..w[r].len() {
                let tw = if r < k { to(&w[r + 1][i >> 1], if i % 2 == 1 { "b" } else { "a" }) } else { to(&gf, "a") };
                let tl = if r == 1 { to(&l[1][i >> 1], if i % 2 == 1 { "b" } else { "a" }) } else {
                    let d = &l[2 * (r - 1)];
                    let j = if r % 2 == 0 { d.len() - 1 - i } else { i };
                    to(&d[j], "b")
                };
                w[r][i].to_w = tw;
                w[r][i].to_l = tl;
            }
        }
        for r in 1..=lr {
            for i in 0..l[r].len() {
                let tw = if r == lr { to(&gf, "b") } else if r % 2 == 1 { to(&l[r + 1][i], "a") } else {
                    to(&l[r + 1][i >> 1], if i % 2 == 1 { "b" } else { "a" })
                };
                l[r][i].to_w = tw;
            }
        }
        let order = seed_order(p);
        for (i, s) in w[1].iter_mut().enumerate() {
            let (sa, sb) = (order[2 * i], order[2 * i + 1]);
            s.a = Some(if sa <= n { self.entrants[sa - 1].id.clone() } else { BYE.into() });
            s.b = Some(if sb <= n { self.entrants[sb - 1].id.clone() } else { BYE.into() });
        }
        let first: Vec<String> = w[1].iter().map(|s| s.id.clone()).collect();
        self.sets = w.into_iter().skip(1).flatten().chain(l.into_iter().skip(1).flatten()).collect();
        self.sets.push(gf);
        self.sets.push(gf2);
        let mut ready = vec![];
        for id in first { let i = self.idx(&id)?; self.settle(i, &mut ready)?; }
        Ok(ready)
    }

    pub fn idx(&self, id: &str) -> R<usize> {
        self.sets.iter().position(|x| x.id == id).ok_or_else(|| err("no_set", "No such set."))
    }
    pub fn set(&self, id: &str) -> Option<&Set> { self.sets.iter().find(|x| x.id == id) }
    pub fn set_mut(&mut self, id: &str) -> Option<&mut Set> { self.sets.iter_mut().find(|x| x.id == id) }

    fn settle(&mut self, i: usize, ready: &mut Vec<String>) -> R<()> {
        let s = &self.sets[i];
        if s.a.is_none() || s.b.is_none() || s.state != "waiting" { return Ok(()); }
        if s.a.as_deref() == Some(BYE) || s.b.as_deref() == Some(BYE) {
            let w = if s.a.as_deref() == Some(BYE) { s.b.clone() } else { s.a.clone() };
            return self.finish(i, w, ready);
        }
        // a disqualified player forfeits every set as it comes up (both out: the higher seed goes on)
        let (da, db) = (self.is_dq(s.a.as_deref()), self.is_dq(s.b.as_deref()));
        if da || db {
            let w = if da && db { self.higher_seed(s.a.as_deref(), s.b.as_deref()).map(String::from) } else if da { s.b.clone() } else { s.a.clone() };
            return self.finish(i, w, ready);
        }
        self.sets[i].state = "called".into();
        ready.push(self.sets[i].id.clone());
        Ok(())
    }

    fn place(&mut self, dest: Option<Dest>, value: Option<String>, ready: &mut Vec<String>) -> R<()> {
        let Some(d) = dest else { return Ok(()) };
        let i = self.idx(&d.set)?;
        // JS `s[dest.slot] = value`: only a/b are ever used as slots.
        if d.slot == "a" { self.sets[i].a = value; } else { self.sets[i].b = value; }
        self.settle(i, ready)
    }

    fn finish(&mut self, i: usize, winner: Option<String>, ready: &mut Vec<String>) -> R<()> {
        let s = &mut self.sets[i];
        s.state = "done".into();
        s.winner = winner.clone();
        s.loser = if winner == s.a { s.b.clone() } else { s.a.clone() };
        if s.id == "GF" {
            if winner == s.a { self.end(winner); return Ok(()); }
            let (a, b) = (s.a.clone(), s.b.clone());
            let r = self.idx("GF2")?;
            self.sets[r].a = a;
            self.sets[r].b = b;
            return self.settle(r, ready);
        }
        if s.id == "GF2" { self.end(winner); return Ok(()); }
        let (tw, tl, loser) = (s.to_w.clone(), s.to_l.clone(), s.loser.clone());
        self.place(tw, winner, ready)?;
        self.place(tl, loser, ready)
    }

    fn end(&mut self, champion: Option<String>) { self.champion = champion; self.state = "done".into(); }

    fn live(&self, set_id: &str) -> R<usize> {
        let i = self.idx(set_id)?;
        let st = &self.sets[i].state;
        if st != "called" && st != "playing" { return Err(err("bad_phase", "This set is not running.")); }
        Ok(i)
    }

    /// One game of a set is over. Returns the ids of the sets that became ready.
    pub fn record_game(&mut self, set_id: &str, winner: &str) -> R<Vec<String>> {
        let i = self.live(set_id)?;
        let mut ready = vec![];
        let s = &mut self.sets[i];
        if Some(winner) != s.a.as_deref() && Some(winner) != s.b.as_deref() {
            return Err(err("bad_winner", "Winner must be in the set."));
        }
        let w = s.wins.entry(winner.to_string()).or_insert(0);
        *w += 1;
        if (*w as f64) >= (s.best_of as f64 / 2.0).ceil() { self.finish(i, Some(winner.into()), &mut ready)?; }
        Ok(ready)
    }

    /// A game that did not count. The second one in a set gives the set to the higher seed.
    pub fn void_game(&mut self, set_id: &str) -> R<Vec<String>> {
        let i = self.live(set_id)?;
        let mut ready = vec![];
        self.sets[i].voids += 1;
        if self.sets[i].voids >= 2 {
            let (a, b) = (self.sets[i].a.clone(), self.sets[i].b.clone());
            let w = self.higher_seed(a.as_deref(), b.as_deref()).map(String::from);
            self.finish(i, w, &mut ready)?;
        }
        Ok(ready)
    }

    pub fn forfeit_set(&mut self, set_id: &str, loser: &str) -> R<Vec<String>> {
        let i = self.live(set_id)?;
        let mut ready = vec![];
        let w = if Some(loser) == self.sets[i].a.as_deref() { self.sets[i].b.clone() } else { self.sets[i].a.clone() };
        self.finish(i, w, &mut ready)?;
        Ok(ready)
    }

    fn is_dq(&self, p: Option<&str>) -> bool {
        p.is_some_and(|p| self.extra.get("dq").and_then(Value::as_array).is_some_and(|d| d.iter().any(|x| x.as_str() == Some(p))))
    }

    /// Disqualifies an entrant: their running set goes to the opponent, every later set is forfeited as it comes up.
    pub fn disqualify(&mut self, pid: &str) -> R<Vec<String>> {
        if self.state != "running" { return Err(err("bad_phase", "The tournament is not running.")); }
        if !self.entrants.iter().any(|e| e.id == pid) { return Err(err("not_entrant", "That player is not in the bracket.")); }
        let dq = self.extra.entry("dq").or_insert_with(|| Value::Array(vec![]));
        if !dq.is_array() { *dq = Value::Array(vec![]); }
        let list = dq.as_array_mut().unwrap();
        if !list.iter().any(|x| x.as_str() == Some(pid)) { list.push(Value::String(pid.into())); }
        let mut ready = vec![];
        let live = self.sets.iter().position(|s| (s.state == "called" || s.state == "playing") && (s.a.as_deref() == Some(pid) || s.b.as_deref() == Some(pid)));
        if let Some(i) = live {
            let w = if self.sets[i].a.as_deref() == Some(pid) { self.sets[i].b.clone() } else { self.sets[i].a.clone() };
            self.finish(i, w, &mut ready)?;
        }
        Ok(ready)
    }

    /// Sets a running set's game score (a for slot a, b for slot b); a side at the needed wins takes the set.
    pub fn set_score(&mut self, set_id: &str, a: i64, b: i64) -> R<Vec<String>> {
        let i = self.live(set_id)?;
        let need = (self.sets[i].best_of as f64 / 2.0).ceil() as i64;
        if a < 0 || b < 0 || a > need || b > need || (a >= need && b >= need) {
            return Err(err("bad_score", &format!("Each side has 0 to {need} wins, and only one side can reach {need}.")));
        }
        let (pa, pb) = (self.sets[i].a.clone().unwrap_or_default(), self.sets[i].b.clone().unwrap_or_default());
        let s = &mut self.sets[i];
        s.wins = IndexMap::new();
        s.wins.insert(pa.clone(), a);
        s.wins.insert(pb.clone(), b);
        let mut ready = vec![];
        if a >= need { self.finish(i, Some(pa), &mut ready)?; } else if b >= need { self.finish(i, Some(pb), &mut ready)?; }
        Ok(ready)
    }

    /// Gives a finished set to the other player. Refused (locked) once a set it fed has a game played or is on,
    /// and for the grand final. Returns the fed sets whose players changed.
    pub fn change_winner(&mut self, set_id: &str, winner: &str) -> R<Vec<String>> {
        let i = self.idx(set_id)?;
        let s = &self.sets[i];
        if s.state != "done" { return Err(err("bad_phase", "This set is not finished. Correct its score instead.")); }
        if s.side == "GF" { return Err(err("locked", "A grand final result can't be changed after it ends.")); }
        if s.a.as_deref() != Some(winner) && s.b.as_deref() != Some(winner) { return Err(err("bad_winner", "Winner must be in the set.")); }
        if s.winner.as_deref() == Some(winner) { return Ok(vec![]); }
        let dests: Vec<Dest> = [s.to_w.clone(), s.to_l.clone()].into_iter().flatten().collect();
        for d in &dests {
            let f = self.set(&d.set).ok_or_else(|| err("no_set", "No such set."))?;
            if f.state == "playing" || f.state == "done" || f.wins.values().any(|w| *w > 0) {
                return Err(err("locked", "The next set has already started, so this result can't change."));
            }
        }
        let (new_w, new_l) = (Some(winner.to_string()), if s.a.as_deref() == Some(winner) { s.b.clone() } else { s.a.clone() });
        let (to_w, to_l) = (s.to_w.clone(), s.to_l.clone());
        self.sets[i].winner = new_w.clone();
        self.sets[i].loser = new_l.clone();
        let mut changed = vec![];
        for (dest, v) in [(to_w, new_w), (to_l, new_l)] {
            let Some(d) = dest else { continue };
            let j = self.idx(&d.set)?;
            if d.slot == "a" { self.sets[j].a = v; } else { self.sets[j].b = v; }
            changed.push(d.set);
        }
        Ok(changed)
    }

    pub fn higher_seed<'a>(&self, a: Option<&'a str>, b: Option<&'a str>) -> Option<&'a str> {
        let seed = |x: Option<&str>| x.and_then(|x| self.seeds.get(x)).copied().unwrap_or(99);
        if seed(a) <= seed(b) { a } else { b }
    }

    pub fn player_busy(&self, pid: &str) -> bool { self.set_of(pid).is_some() }

    /// The running or called set a player is in, if any.
    pub fn set_of(&self, pid: &str) -> Option<&Set> {
        self.sets.iter().find(|s| (s.state == "called" || s.state == "playing") && (s.a.as_deref() == Some(pid) || s.b.as_deref() == Some(pid)))
    }

    pub fn to_json(&self) -> Value { serde_json::to_value(self).unwrap() }

    /// Writes this tournament's changes into its stored JSON `v`, given the sets, entrants and seeds as they were
    /// before the operation: only the sets that changed are written (a 500-player bracket has 1,023 sets, and copying
    /// the whole tournament for every game result was the slow part). A new bracket (the start) is written whole.
    pub fn write_back(&self, v: &mut Value, sets_before: &[Set], entrants_before: &[Entrant], seeds_before: &IndexMap<String, i64>) {
        let whole = self.sets.len() != sets_before.len() || v["sets"].as_array().map(|a| a.len()) != Some(self.sets.len());
        if whole { *v = self.to_json(); return; }
        v["state"] = json_of(&self.state);
        v["champion"] = json_of(&self.champion);
        if self.entrants != entrants_before { v["entrants"] = json_of(&self.entrants); }
        if &self.seeds != seeds_before { v["seeds"] = json_of(&self.seeds); }
        for k in ["dq", "manualSeeds"] {
            match self.extra.get(k) { Some(x) => { if v.get(k) != Some(x) { v[k] = x.clone(); } } None => { if let Some(o) = v.as_object_mut() { o.shift_remove(k); } } }
        }
        let arr = v["sets"].as_array_mut().unwrap();
        for (i, s) in self.sets.iter().enumerate() { if s != &sets_before[i] { arr[i] = json_of(s); } }
    }
    pub fn from_json(v: Value) -> Result<Tournament, String> { serde_json::from_value(v).map_err(|e| e.to_string()) }
}

/// Standard seed order for a bracket of P: [1, P, P/2+1, P/2, ...] so seeds 1 and 2 meet only in the final.
fn seed_order(p: usize) -> Vec<usize> {
    let mut o = vec![1, 2];
    while o.len() < p {
        let m = o.len() * 2;
        o = o.iter().flat_map(|&s| [s, m + 1 - s]).collect();
    }
    o
}
