// SPDX-License-Identifier: MIT
//! Matches: character select -> connect (UDP rendezvous) -> play -> report, in-game rematch (hub.js "matches").
use super::util::*;
use super::*;
use crate::js::num;
use crate::ranked::apply_ranked_result;
use crate::roster::is_roster_id;

fn is_stage(s: &str) -> bool {
    // /^STG\d{3}(_[A-Z])*$/
    let Some(rest) = s.strip_prefix("STG") else { return false };
    let b = rest.as_bytes();
    if b.len() < 3 || !b[..3].iter().all(u8::is_ascii_digit) { return false; }
    let mut i = 3;
    while i < b.len() {
        if i + 1 < b.len() && b[i] == b'_' && b[i + 1].is_ascii_uppercase() { i += 2; } else { return false; }
    }
    true
}

/// The regular stages every copy of the game has (the bridge's OVERLAY_STAGES): a random stage is one of these.
pub(crate) const STAGES: [&str; 24] = ["STG001", "STG002", "STG003", "STG004", "STG005", "STG006", "STG008", "STG009", "STG010",
    "STG011", "STG012", "STG013", "STG014", "STG011_R", "STG006_R", "STG015", "STG015_R", "STG016", "STG017", "STG018",
    "STG001_V", "STG011_R_V", "STG006_V", "STG017_V"];

/// Ruins of the Creators: its ring-out sides are opened on each player's PC (bridge/src/ringedge.js), and the fight reads
/// them, so a match gets this stage only when both launchers say theirs are in place (`ruins` in cs.lock).
const RUINS: &str = "STG013";

/// The ladder whose numbers a match shows: its own for ranked, Purist (the main rating) otherwise.
fn match_ladder(m: &Value) -> &'static str { if m["mode"] == "ranked" { crate::ladders::ladder_name(m.get("ladder")) } else { "purist" } }

/// A player's created fighter as others see it: {name, style, data?, thumb?}; None unless their pick is "creation".
pub(crate) fn creation_view(m: &Value, pid: &str, with_data: bool) -> Option<Value> {
    if m["picks"].get(pid)? != "creation" { return None; }
    let c = m["creations"].get(pid)?;
    let mut v = json!({ "name": c["name"], "style": c["style"] });
    if with_data { v["data"] = c["data"].clone(); }
    if let Some(th) = m["thumbs"].get(pid) { v["thumb"] = th.clone(); }
    Some(v)
}

/// A new lobby set: wins per player, First to N.
fn new_set(first_to: f64, players: &[String]) -> Value {
    let mut wins = serde_json::Map::new();
    for p in players { wins.insert(p.clone(), num(0.0)); }
    json!({ "firstTo": num(first_to.clamp(1.0, 5.0)), "wins": wins })
}
/// Someone reached the set's First to N.
fn set_decided(set: &Value) -> bool {
    let ft = numf(&set["firstTo"], 1.0);
    set["wins"].as_object().map(|o| o.values().any(|v| numf(v, 0.0) >= ft)).unwrap_or(true)
}
/// Who takes the set when the pair stops: the one who reached First to N; else the other player of a leaver; else the
/// one with more wins (a tie: the last game's winner).
fn set_winner(m: &Value, by: Option<&str>) -> Option<String> {
    let set = &m["set"];
    let ft = numf(&set["firstTo"], 1.0);
    let wins: Vec<(String, f64)> = set["wins"].as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), numf(v, 0.0))).collect()).unwrap_or_default();
    if let Some((p, _)) = wins.iter().find(|(_, n)| *n >= ft) { return Some(p.clone()); }
    if let Some(l) = by { return other(&m["players"], l); }
    match wins.as_slice() {
        [(a, x), (b, y)] if x != y => Some(if x > y { a.clone() } else { b.clone() }),
        _ => m["lastWinner"].as_str().map(String::from),
    }
}

impl Hub {
    pub fn start_match(&mut self, players: Vec<String>, mode: &str, lobby: Option<&str>, extra: Option<Value>) -> Value {
        let mut owned = serde_json::Map::new();   // each player's owned DLC list from their queue entry (null = none sent)
        for pid in &players {
            let e = self.queues.casual.iter().chain(self.queues.ranked.iter()).find(|e| e["playerId"].as_str() == Some(pid.as_str()));
            owned.insert(pid.clone(), e.and_then(|e| e.get("owned")).cloned().unwrap_or(Value::Null));
        }
        for pid in &players { self.leave_queue(pid); }
        let mut players = players;
        if self.random() < 0.5 && players.len() >= 2 { players = vec![players[1].clone(), players[0].clone()]; }
        let id = uid(8);
        let mut m = json!({
            "id": id, "mode": mode, "lobbyId": lobby.map(|l| json!(l)).unwrap_or(Value::Null), "players": players,
            "phase": "select", "deadline": num(self.now + SELECT_SECONDS * 1000.0),
            "hover": {}, "picks": {}, "keys": {}, "endpoints": {}, "reports": {}, "ready": {},
            "seed": seed32(), "stage": "random", "owned": owned,
        });
        if let Some(Value::Object(x)) = extra { for (k, v) in x { m[k.as_str()] = v; } }
        if let Some(l) = lobby.and_then(|lid| self.lobbies.get(lid)) {
            m["set"] = new_set(numf(&l["firstTo"], 1.0), &players);
        }
        for pid in &players { m["keys"][pid.as_str()] = json!(uid(12)); }
        self.matches.insert(id.clone(), m.clone());
        if let Some(lid) = lobby {
            if let Some(l) = self.lobbies.get_mut(lid) {
                if !l["matches"].is_array() { l["matches"] = json!([]); }
                l["matches"].as_array_mut().unwrap().push(json!(id));
            }
            self.push_lobby(lid);
        }
        for (i, pid) in players.iter().enumerate() {
            let opp = players.iter().find(|x| *x != pid).cloned();
            let mv = self.member_view_on(opp.as_deref(), match_ladder(&m));
            self.to_player(pid, json!({ "t": "mm.found", "matchId": id, "mode": mode, "ladder": opt(m.get("ladder")), "side": i + 1, "opponent": mv }));
        }
        self.push_select(&id);
        self.broadcast_stats();
        self.matches.get(&id).cloned().unwrap_or(m)
    }

    fn select_state(&self, m: &Value) -> Value {
        let left = ((numf(&m["deadline"], f64::NAN) - self.now) / 1000.0).ceil().max(0.0);
        let players: Vec<Value> = arr(&m["players"]).iter().enumerate().map(|(i, pid)| {
            let p = pid.as_str().unwrap_or("");
            let mut v = self.member_view_on(Some(p), match_ladder(m));
            v["side"] = json!(i + 1);
            v["hover"] = nn(m["hover"].get(p));
            v["pick"] = nn(m["picks"].get(p));
            if let Some(c) = creation_view(m, p, false) { v["creation"] = c; }
            v
        }).collect();
        let mut st = json!({ "t": "cs.state", "matchId": m["id"], "mode": m["mode"], "phase": m["phase"], "secondsLeft": num(left), "players": players });
        if m["mode"] == "tournament" { st["allowCreations"] = json!(m["allowCreations"] == true); }   // the launcher's compass tile
        if let Some(sp) = m.get("stagePicker").filter(|v| v.is_string()) {   // the first to lock in chooses the stage
            st["stagePicker"] = sp.clone();
            if m["stageChosen"] == true { st["stage"] = m["stage"].clone(); }
        }
        st
    }

    pub(crate) fn push_select(&mut self, mid: &str) {
        let Some(m) = self.matches.get(mid).cloned() else { return };
        let s = self.select_state(&m);
        let players = strs(&m["players"]);
        for pid in &players { self.to_player(pid, s.clone()); }
        let mut spec = s.clone();
        spec["spectating"] = json!(true);
        for pid in self.tn_watchers(&m) { self.to_player(&pid, spec.clone()); }
    }

    pub(crate) fn my_match(&self, cid: u64, mid: &Value) -> Result<String, HubErr> {
        let me = self.me(cid);
        match mid.as_str().and_then(|id| self.matches.get(id)) {
            Some(m) if incl_s(&m["players"], &me) => Ok(js_string(&m["id"])),
            _ => Err(herr("no_match", "No such match.")),
        }
    }

    pub(crate) fn on_cs_hover(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = &self.matches[&mid];
        if m["phase"] != "select" || t(&m["picks"][me.as_str()]) { return Ok(()); }
        let ch = msg.get("charId").cloned().unwrap_or_else(undef);
        if ch != "random" && self.pick_refusal(&mid, &me, &ch).is_some() { return Ok(()); }
        if self.matches[&mid]["hover"].get(me.as_str()) == Some(&ch) { return Ok(()); }
        self.matches.get_mut(&mid).unwrap()["hover"][me.as_str()] = ch;
        // the hover is always kept (it is the pick if the timer runs out); past the limit the tick shows it (PA-12)
        if self.fanout_ok(cid) { self.push_select(&mid); }
        Ok(())
    }

    pub(crate) fn on_cs_lock(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        if self.matches[&mid]["phase"] != "select" { return Ok(()); }
        let ch = msg.get("charId").cloned().unwrap_or_else(undef);
        if let Some(o) = owned_list(msg) { self.matches.get_mut(&mid).unwrap()["owned"][me.as_str()] = json!(o); }
        if ch != "random" { if let Some(why) = self.pick_refusal(&mid, &me, &ch) { return Err(herr("bad_char", why)); } }
        let cr = if ch == "creation" { Some(self.creation_pick(&mid, &me, msg)?) } else { None };
        let m = self.matches.get_mut(&mid).unwrap();
        m["picks"][me.as_str()] = ch;
        if m.get("ruins").map(Value::is_null).unwrap_or(true) { m["ruins"] = json!({}); }
        m["ruins"][me.as_str()] = json!(msg["ruins"] == true);
        // a stage chosen before the search (`stage`): this player is not asked, the match draws one of the choices (to_connect)
        let wish = msg["stage"].as_str().filter(|s| m["mode"] != "tournament" && (*s == "random" || STAGES.contains(s)));
        if m.get("stageWish").map(Value::is_null).unwrap_or(true) { m["stageWish"] = json!({}); }
        m["stageWish"][me.as_str()] = json!(wish);
        // else the first to lock in chooses the stage, if their launcher can (older ones send no `stages`); not in tournaments
        if wish.is_none() && m["firstLock"] != true {
            m["firstLock"] = json!(true);
            if msg["stages"] == true && m["mode"] != "tournament" { m["stagePicker"] = json!(me); }
        }
        // the fighter's colour and weapon (small indexes; the launchers check them against the fighter); a created fighter
        // keeps its own, so it gets none
        let is_cr = cr.is_some();
        match cr {
            Some(c) => { m["creations"][me.as_str()] = json!({ "name": c.name, "style": c.style, "data": c.data }); }
            None => { if let Some(o) = m["creations"].as_object_mut() { o.shift_remove(&me); } }
        }
        let idx = |k: &str| if is_cr { Value::Null } else { msg.get(k).and_then(Value::as_u64).filter(|v| *v < 10).map(|v| json!(v)).unwrap_or(Value::Null) };
        if m.get("looks").map(Value::is_null).unwrap_or(true) { m["looks"] = json!({}); }
        m["looks"][me.as_str()] = json!({ "color": idx("color"), "weapon": idx("weapon") });
        self.push_select(&mid);
        self.select_done(&mid);
        Ok(())
    }

    /// Both fighters in: connect, unless the stage picker is still choosing (then a short stage timer, random at its end).
    fn select_done(&mut self, mid: &str) {
        let m = &self.matches[mid];
        if !strs(&m["players"]).iter().all(|p| t(&m["picks"][p.as_str()])) { return; }
        if m["stagePicker"].is_string() && m["stageChosen"] != true {
            let end = self.now + STAGE_SECONDS * 1000.0;
            if numf(&m["deadline"], f64::NAN) > end || m["stageWait"] != true {
                let m = self.matches.get_mut(mid).unwrap();
                m["deadline"] = num(end); m["stageWait"] = json!(true);
                self.push_select(mid);
            }
            return;
        }
        self.to_connect(mid);
    }

    fn random_stage(&self) -> Value {
        let i = ((self.random() * STAGES.len() as f64).floor() as usize).min(STAGES.len() - 1);
        json!(STAGES[i])
    }

    /// `cs.stage {matchId, stage}`: the stage picker's choice (a stage code or "random", which is drawn here for both).
    pub(crate) fn on_cs_stage(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        if self.matches[&mid]["phase"] != "select" { return Ok(()); }
        if self.matches[&mid]["stagePicker"].as_str() != Some(me.as_str()) { return Err(herr("not_picker", "The other player chooses the stage.")); }
        let st = match msg["stage"].as_str() {
            Some("random") => self.random_stage(),
            Some(s) if STAGES.contains(&s) => json!(s),
            _ => return Err(herr("bad_stage", "Unknown stage.")),
        };
        let m = self.matches.get_mut(&mid).unwrap();
        m["stage"] = st; m["stageChosen"] = json!(true);
        self.push_select(&mid);
        self.select_done(&mid);
        Ok(())
    }

    pub(crate) fn on_cs_unlock(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        if self.matches[&mid]["phase"] != "select" { return Ok(()); }
        let m = self.matches.get_mut(&mid).unwrap();
        if let Some(p) = m["picks"].as_object_mut() { p.shift_remove(&me); }
        if let Some(o) = m["creations"].as_object_mut() { o.shift_remove(&me); }
        self.push_select(&mid);
        Ok(())
    }

    /// `cs.thumb {matchId, png}`: the picture of the player's created fighter (kept only if it is a small PNG).
    pub(crate) fn on_cs_thumb(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        if self.matches[&mid]["phase"] != "select" { return Ok(()); }
        if let Some(png) = crate::creation::check_thumb(msg.get("png")) { self.matches.get_mut(&mid).unwrap()["thumbs"][me.as_str()] = json!(png); }
        Ok(())
    }

    /// The created fighter sent with a lock, checked: shape, and the picker owning its base fighter (DLC).
    fn creation_pick(&self, mid: &str, pid: &str, msg: &Value) -> Result<crate::creation::Creation, HubErr> {
        let c = crate::creation::parse_creation(msg.get("creation").unwrap_or(&Value::Null))
            .map_err(|_| herr("bad_char", "That created fighter could not be read."))?;
        let Some(f) = crate::roster::ROSTER.iter().find(|f| f.game_id == Some(c.style)) else { return Err(herr("bad_char", "Unknown character.")) };
        let m = &self.matches[mid];
        let owned = self.owned_of(mid, pid);
        if let Some(why) = crate::roster::pick_refusal(f.id, m["mode"].as_str().unwrap_or(""), crate::ladders::ladder_name(m.get("ladder")), owned.as_deref()) {
            return Err(herr("bad_char", why));
        }
        Ok(c)
    }

    /// The player's owned DLC list for this match (None = their launcher sent none).
    fn owned_of(&self, mid: &str, pid: &str) -> Option<Vec<String>> {
        self.matches.get(mid)?.get("owned")?.get(pid)?.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
    }

    /// Why `pid` may not pick `ch` in this match (None = allowed): crate::roster::pick_refusal for its mode and ladder.
    pub(crate) fn pick_refusal(&self, mid: &str, pid: &str, ch: &Value) -> Option<&'static str> {
        let m = &self.matches[mid];
        let Some(id) = ch.as_str() else { return Some("Unknown character.") };
        if id == "creation" {
            return crate::creation::creation_refusal(m["mode"].as_str().unwrap_or(""), crate::ladders::ladder_name(m.get("ladder")), m["allowCreations"] == true);
        }
        let owned = self.owned_of(mid, pid);
        crate::roster::pick_refusal(id, m["mode"].as_str().unwrap_or(""), crate::ladders::ladder_name(m.get("ladder")), owned.as_deref())
    }

    fn resolve_random(&self, mid: &str, pid: &str, id: &Value) -> Value {
        if *id != "random" { return id.clone(); }
        let m = &self.matches[mid];
        let owned = self.owned_of(mid, pid);
        let pool = crate::roster::random_pool(m["mode"].as_str().unwrap_or(""), crate::ladders::ladder_name(m.get("ladder")), owned.as_deref());
        let i = ((self.random() * pool.len() as f64).floor() as usize).min(pool.len() - 1);
        json!(pool[i])
    }

    pub(crate) fn to_connect(&mut self, mid: &str) {
        let players = strs(&self.matches[mid]["players"]);
        for p in &players {
            let m = &self.matches[mid];
            let cur = [m["picks"].get(p.as_str()), m["hover"].get(p.as_str())].into_iter().flatten().find(|v| !v.is_null()).cloned().unwrap_or(json!("random"));
            let r = self.resolve_random(mid, p, &cur);
            self.matches.get_mut(mid).unwrap()["picks"][p.as_str()] = r;
        }
        // the stage: one of the choices made before the search and the picker's, each as likely (a picker out of time: random)
        let m = &self.matches[mid];
        let mut choices: Vec<Value> = players.iter().filter_map(|p| m["stageWish"].get(p.as_str())).filter(|v| v.is_string()).cloned().collect();
        if m["stagePicker"].is_string() { choices.push(if m["stageChosen"] == true { m["stage"].clone() } else { json!("random") }); }
        if !choices.is_empty() {
            let i = ((self.random() * choices.len() as f64).floor() as usize).min(choices.len() - 1);
            let st = if choices[i] == "random" { self.random_stage() } else { choices[i].clone() };
            self.matches.get_mut(mid).unwrap()["stage"] = st;
        }
        let m = &self.matches[mid];
        if m["stage"] == RUINS && !players.iter().all(|p| m["ruins"][p.as_str()] == true) {
            let others: Vec<&str> = STAGES.iter().copied().filter(|s| *s != RUINS).collect();
            let st = others[((self.random() * others.len() as f64).floor() as usize).min(others.len() - 1)];
            self.matches.get_mut(mid).unwrap()["stage"] = json!(st);
        }
        let m = self.matches.get_mut(mid).unwrap();
        m["phase"] = json!("connecting");
        m["deadline"] = num(self.now + CONNECT_SECONDS * 1000.0);
        self.push_select(mid);
        let m = self.matches[mid].clone();
        let views: Vec<Value> = players.iter().enumerate().map(|(j, p)| {
            let mut v = self.member_view_on(Some(p), match_ladder(&m));
            v["side"] = json!(j + 1);
            v["char"] = opt(m["picks"].get(p.as_str()));
            if let Some(c) = creation_view(&m, p, true) { v["creation"] = c; }
            if let Some(l) = m.get("looks").and_then(|l| l.get(p.as_str())) {
                for k in ["color", "weapon"] { if l[k].is_u64() { v[k] = l[k].clone(); } }
            }
            v
        }).collect();
        for (i, pid) in players.iter().enumerate() {
            self.to_player(pid, json!({ "t": "match.start", "matchId": m["id"], "mode": m["mode"], "ladder": opt(m.get("ladder")), "side": i + 1, "seed": m["seed"],
                "stage": m["stage"], "key": opt(m["keys"].get(pid.as_str())), "udp": true, "players": views,
                "netcode": self.netcode.map(Value::from).unwrap_or(Value::Null) }));
        }
        if t(&m["tournamentId"]) || t(&m["lobbyId"]) { self.tn_spec_start(mid, None); }
    }

    /// UDP rendezvous packet: {matchId, playerId, key, local?:{ip,port}} from endpoint {address, port}.
    /// Whether to send the peer message for this match / probe now: at most once per PEER_RESEND_MS while the addresses
    /// stay the same, once per PEER_CHANGE_MS when one changed. Every rendezvous packet used to send it to both players over
    /// WebSocket, so an opponent could fill the other player's send queue until the server dropped them mid-game, a
    /// forfeit (security review 2026-12-21).
    fn peer_due(&mut self, id: &str, same: bool) -> bool {
        let now = self.now;
        let gap = if same { PEER_RESEND_MS } else { PEER_CHANGE_MS };
        if self.peer_sent.get(id).map(|at| now - at < gap).unwrap_or(false) { return false; }
        if self.peer_sent.len() > 10_000 { self.peer_sent.retain(|_, at| now - *at < 60_000.0); }
        self.peer_sent.insert(id.to_string(), now);
        true
    }

    pub fn on_udp(&mut self, packet: &Value, endpoint: &Value, now: f64) {
        self.now = now;
        let tt = packet.get("t");
        if tt == Some(&json!("sp.in")) || tt == Some(&json!("sp.sub")) { self.sp_udp(packet, endpoint); return; }
        if tt == Some(&json!("sp.au")) { self.sp_au(packet); return; }
        let Some(mid) = packet.get("matchId").and_then(Value::as_str).map(String::from) else { return };
        let ep = json!({ "address": endpoint["address"], "port": endpoint["port"], "local": nn(packet.get("local")) });
        let ack_ep = json!({ "address": endpoint["address"], "port": endpoint["port"] });
        let pv = packet.get("playerId").cloned().unwrap_or_else(undef);
        let key = packet.get("key").cloned().unwrap_or_else(undef);
        let pkey = js_string(&pv);
        if let Some(p) = self.probes.get_mut(&mid) {
            if !incl(&p["players"], &pv) || p["keys"].get(&pkey).cloned().unwrap_or_else(undef) != key { return; }
            let same = p["endpoints"].get(pkey.as_str()) == Some(&ep);
            p["endpoints"][pkey.as_str()] = ep;
            let p = json!({ "id": p["id"], "players": p["players"], "endpoints": p["endpoints"] });   // only what is sent
            self.udp_send(ack_ep, json!({ "t": "rv.ack", "matchId": p["id"] }));
            let players = strs(&p["players"]);
            if !players.iter().all(|x| p["endpoints"].get(x).is_some()) { return; }
            if !self.peer_due(&mid, same) { return; }
            for pid in &players {
                let oth = other(&p["players"], pid).unwrap_or_default();
                let peer = json!({ "t": "probe.peer", "probeId": p["id"], "matchId": p["id"], "peer": peer_view(&p["endpoints"], pid, &oth), "peerId": oth });
                self.to_player(pid, peer.clone());
                let e = &p["endpoints"][pid.as_str()];
                self.udp_send(json!({ "address": e["address"], "port": e["port"] }), peer);
            }
            return;
        }
        let Some(m) = self.matches.get_mut(&mid) else { return };
        if !incl(&m["players"], &pv) || m["keys"].get(&pkey).cloned().unwrap_or_else(undef) != key { return; }
        if m["phase"] != "connecting" && m["phase"] != "playing" { return; }
        let same = m["endpoints"].get(pkey.as_str()) == Some(&ep);
        m["endpoints"][pkey.as_str()] = ep;
        // only what is sent: cloning the whole match copied its spectator input log on every packet
        let m = json!({ "id": m["id"], "players": m["players"], "endpoints": m["endpoints"] });
        self.udp_send(ack_ep, json!({ "t": "rv.ack", "matchId": m["id"] }));
        let players = strs(&m["players"]);
        if players.iter().all(|p| m["endpoints"].get(p).is_some()) && self.peer_due(&mid, same) {
            for pid in &players {
                let oth = other(&m["players"], pid).unwrap_or_default();
                let peer = json!({ "t": "match.peer", "matchId": m["id"], "peer": peer_view(&m["endpoints"], pid, &oth), "peerId": oth });
                self.to_player(pid, peer.clone());
                let e = &m["endpoints"][pid.as_str()];
                self.udp_send(json!({ "address": e["address"], "port": e["port"] }), peer);
            }
        }
    }

    /// Client says the P2P link is up (both sides must say so).
    pub(crate) fn on_match_ready(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let now = self.now;
        let m = self.matches.get_mut(&mid).unwrap();
        if m["phase"] != "connecting" { return Ok(()); }
        m["ready"][me.as_str()] = json!(true);
        let players = strs(&m["players"]);
        if players.iter().all(|p| t(&m["ready"][p.as_str()])) {
            m["phase"] = json!("playing");
            m["playDeadline"] = num(now + MATCH_MAX_MS);
            for pid in &players { self.to_player(pid, json!({ "t": "match.playing", "matchId": mid })); }
        }
        Ok(())
    }

    /// Both clients report the winner. Agreement finalizes; disagreement voids a ranked match.
    pub(crate) fn on_match_report(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = &self.matches[&mid];
        if m["phase"] != "playing" { return Err(herr("bad_phase", "Match is not in progress.")); }
        let winner = msg.get("winner").cloned().unwrap_or_else(undef);
        if !incl(&m["players"], &winner) { return Err(herr("bad_winner", "Winner must be a player.")); }
        let w = js_string(&winner);
        let mode = js_string(&m["mode"]);
        let now = self.now;
        let m = self.matches.get_mut(&mid).unwrap();
        m["reports"][me.as_str()] = winner;
        let line = format!("match {} ({}): {} reports {} won", mid, mode, self.name(&me), self.name(&w));
        self.log(line);
        let m = self.matches.get_mut(&mid).unwrap();
        if !t(&m["reportDeadline"]) { m["reportDeadline"] = num(now + REPORT_WAIT_MS); }
        let reps: Vec<Value> = strs(&m["players"]).iter().map(|p| m["reports"].get(p.as_str()).cloned().unwrap_or(Value::Null)).collect();
        if reps.iter().all(t) {
            if reps[0] == reps[1] { let w = js_string(&reps[0]); self.finish_match(&mid, Some(&w), "reported"); }
            else { self.finish_match(&mid, None, "disputed"); }
        }
        Ok(())
    }

    pub(crate) fn on_match_disconnect(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = &self.matches[&mid];
        if m["phase"] != "playing" { return Err(herr("bad_phase", "Match is not in progress.")); }
        let oth = other(&m["players"], &me);
        if msg.get("who") == Some(&json!("self")) {
            if m["mode"] == "ranked" { self.finish_match(&mid, oth.as_deref(), "forfeit"); } else { self.finish_match(&mid, None, "no_contest"); }
            return Ok(());
        }
        let now = self.now;
        let m = self.matches.get_mut(&mid).unwrap();
        if m.get("lost").map(Value::is_null).unwrap_or(true) { m["lost"] = json!({}); }
        m["lost"][me.as_str()] = num(now);
        if oth.as_ref().map(|o| t(&m["lost"][o.as_str()])).unwrap_or(false) { self.finish_match(&mid, None, "no_contest"); return Ok(()); }
        if !t(&m["lostDeadline"]) { m["lostDeadline"] = num(now + LOST_WAIT_MS); }
        Ok(())
    }

    /// `match.creations {matchId, ok, sides: {L|R: ok|refused|differs|missing}}`: whether this player's PC built the
    /// match's created fighters. A side one PC could not build fights as its base fighter there only, so the games
    /// would desync: before any result, a failure on a creation side ends the match as an unrated no contest for both.
    pub(crate) fn on_match_creations(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = &self.matches[&mid];
        if (m["phase"] != "connecting" && m["phase"] != "playing") || m["reports"].as_object().is_some_and(|r| !r.is_empty()) { return Ok(()); }
        if msg["ok"] != json!(false) { return Ok(()); }
        let players = strs(&m["players"]);
        let failed: Vec<String> = [("L", 0usize), ("R", 1)].iter()
            .filter(|(s, _)| msg["sides"].get(*s).and_then(Value::as_str).is_some_and(|r| r != "ok"))
            .filter_map(|(s, i)| players.get(*i).filter(|p| creation_view(m, p, false).is_some()).map(|_| s.to_string()))
            .collect();
        if failed.is_empty() { return Ok(()); }
        let line = format!("match {}: {} could not build the created fighter on side(s) {}", mid, self.name(&me), failed.join(","));
        self.log(line);
        self.matches.get_mut(&mid).unwrap()["why"] = json!("creation");
        self.finish_match(&mid, None, "no_contest");
        Ok(())
    }

    pub(crate) fn finish_match(&mut self, mid: &str, winner: Option<&str>, reason: &str) {
        let Some(m) = self.matches.get(mid).cloned() else { return };
        let round_s = if t(&m["round"]) { format!(" round {}", js_string(&m["round"])) } else { String::new() };
        let wname = winner.map(|w| self.name(w)).unwrap_or_else(|| "none".into());
        self.log(format!("match {} ({}{}) finished: {}, winner {}", mid, js_string(&m["mode"]), round_s, reason, wname));
        let now = self.now;
        if t(&m["lobbyId"]) { self.tn_spec_end(mid); }      // lobby watchers: this game is over
        let mode = js_string(&m["mode"]);
        {
            let mm = self.matches.get_mut(mid).unwrap();
            mm["phase"] = json!("done");
            mm["finishedAt"] = num(now);
            if reason == "reported" && !t(&mm["lobbyId"]) && (mode == "casual" || mode == "ranked") { mm["rematchDeadline"] = num(now + REMATCH_WAIT_MS); }
        }
        // a lobby game: count it in the set; the pair may always play on (rematch window): the lobby has no queue
        let mut lobby_defer = false;
        if let (Some(lid), Some(w), true) = (m["lobbyId"].as_str().map(String::from), winner, reason == "reported") {
            let mut set = if m["set"].is_object() { m["set"].clone() } else { new_set(1.0, &strs(&m["players"])) };
            let wins = numf(&set["wins"][w], 0.0) + 1.0;
            set["wins"][w] = num(wins);
            let decided = wins >= numf(&set["firstTo"], 1.0);
            lobby_defer = true;
            let mm = self.matches.get_mut(mid).unwrap();
            mm["set"] = set.clone();
            mm["lastWinner"] = json!(w);
            if lobby_defer { mm["rematchDeadline"] = num(now + REMATCH_WAIT_MS); }
            if decided { self.set_chat(&lid, &set, w); }
        }
        let players = strs(&m["players"]);
        let (a, b) = (players.first().cloned().unwrap_or_default(), players.get(1).cloned().unwrap_or_default());
        let mut deltas = Value::Null;
        let mut rank_changes = Value::Null;
        let friendly = mode == "ranked" && numf(&m["round"], 0.0) >= RANKED_RATED_ROUNDS;
        let (pa, pb) = (self.accounts.get(&a).cloned(), self.accounts.get(&b).cloned());
        if let (Some(w), Some(mut pa), Some(mut pb)) = (winner, pa, pb) {
            if !friendly && mode != "tournament" {
                let a_won = w == a;
                if mode == "ranked" {
                    let (mut wr, mut lr) = if a_won { (pa, pb) } else { (pb, pa) };
                    let ladder = crate::ladders::ladder_name(m.get("ladder"));
                    let r = {
                        let me = &*self;
                        let top10 = |id: &str, wv: &Value, lv: &Value| me.top10(ladder, &[wv, lv]).iter().any(|x| x == id);
                        apply_ranked_result(&mut wr, &mut lr, ladder, reason == "forfeit", now, &top10)
                    };
                    let (wid, lid) = (js_string(&wr["id"]), js_string(&lr["id"]));
                    let mut d = serde_json::Map::new();
                    d.insert(wid.clone(), num(r.delta_win));
                    d.insert(lid.clone(), num(r.delta_lose));
                    deltas = Value::Object(d);
                    rank_changes = Value::Object(r.changes);
                    self.accounts.players.insert(wid, wr);
                    self.accounts.players.insert(lid, lr);
                } else {
                    let inc = |r: &mut Value, k: &str| { let x = numf(&r[k], f64::NAN) + 1.0; r[k] = num(x); };
                    inc(&mut pa, "casualGames"); inc(&mut pb, "casualGames");
                    if a_won { inc(&mut pa, "wins"); inc(&mut pb, "losses"); } else { inc(&mut pb, "wins"); inc(&mut pa, "losses"); }
                    self.accounts.players.insert(a.clone(), pa);
                    self.accounts.players.insert(b.clone(), pb);
                }
                self.boards.clear();
                self.accounts.save_soon();
            }
        }
        if mode == "tournament" {
            let over = self.tn_game_over(mid, winner);
            if !over && winner.is_some() { self.matches.get_mut(mid).unwrap()["rematchDeadline"] = num(now + REMATCH_WAIT_MS); }
        }
        let set_id = nn(m.get("setId"));
        for pid in &players {
            let rc = rank_changes.get(pid.as_str()).cloned().unwrap_or(Value::Null);
            let prof = self.profile(pid);
            let mm = &self.matches[mid];
            let can = t(&mm["rematchDeadline"]);
            let lset = if mm["lobbyId"].is_string() { mm["set"].clone() } else { Value::Null };
            self.to_player(pid, json!({ "t": "match.result", "matchId": mid, "winner": winner, "reason": reason, "deltas": deltas,
                "friendly": friendly, "setId": set_id, "rankChange": rc, "player": prof, "ladder": opt(m.get("ladder")), "why": opt(m.get("why")),
                "canRematch": can, "set": lset }));
        }
        if !lobby_defer { self.release_lobby(mid, winner, !m["lobbyId"].is_string() || reason != "reported"); }
        self.broadcast_stats();
    }

    // ---------- in-game rematch (the game's own after-battle menu) ----------
    pub(crate) fn on_match_rematch(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = self.matches[&mid].clone();
        if m["phase"] != "done" || t(&m["rematchOff"]) || !t(&m["finishedAt"]) {
            return Err(herr("bad_phase", "This match cannot be rematched."));
        }
        if t(&m["next"]) {
            let n = self.matches.get(m["next"].as_str().unwrap_or("")).cloned();
            let v = self.rematched_msg(n.as_ref(), &m, &me);
            self.to_player(&me, v);
            return Ok(());
        }
        let kind = if msg.get("kind") == Some(&json!("change")) { "change" } else { "same" };
        let players = strs(&m["players"]);
        let mut setup = Value::Null;
        if kind == "change" {
            let st = &msg["setup"]["stage"];
            let pk = &msg["setup"]["picks"];
            let ok = st.as_str().map(is_stage).unwrap_or(false) && t(pk)
                && players.iter().all(|p| pk.get(p.as_str()).and_then(Value::as_str).map(is_roster_id).unwrap_or(false));
            if !ok { return Err(herr("bad_setup", "Unknown stage or character.")); }
            for p in &players { if let Some(why) = self.pick_refusal(&mid, p, &pk[p.as_str()]) { return Err(herr("bad_char", why)); } }
            let mut picks = serde_json::Map::new();
            for p in &players { picks.insert(p.clone(), pk[p.as_str()].clone()); }
            setup = json!({ "stage": st, "picks": picks });
        }
        {
            let mm = self.matches.get_mut(&mid).unwrap();
            if mm.get("rematch").map(Value::is_null).unwrap_or(true) { mm["rematch"] = json!({}); }
            mm["rematch"][me.as_str()] = json!({ "kind": kind, "setup": setup });
            if !t(&mm["rematchDeadline"]) { return Err(herr("bad_phase", "This match cannot be rematched.")); }
        }
        let m = self.matches[&mid].clone();
        if !players.iter().all(|p| t(&m["rematch"][p.as_str()])) { return Ok(()); }
        if m["mode"] != "tournament" && players.iter().any(|p| self.tn_busy(p).is_some()) { self.rematch_off(&mid, "busy", None); return Ok(()); }
        let (ra, rb) = (&m["rematch"][players[0].as_str()], &m["rematch"][players[1].as_str()]);
        if ra["kind"] != rb["kind"] || serde_json::to_string(&ra["setup"]).unwrap() != serde_json::to_string(&rb["setup"]).unwrap() {
            self.rematch_off(&mid, "mismatch", None);
            return Ok(());
        }
        let busy = players.iter().any(|p| !self.online.contains_key(p) || self.in_active_match(p).is_some()
            || self.queues.casual.iter().chain(self.queues.ranked.iter()).any(|e| e["playerId"].as_str() == Some(p)));
        if busy { self.rematch_off(&mid, "busy", None); return Ok(()); }
        let lobby_id = m["lobbyId"].as_str().map(String::from);
        let set_done = set_decided(&m["set"]);
        for p in &players { self.leave_queue(p); }
        let id = uid(8);
        let now = self.now;
        let picks = if ra["setup"]["picks"].is_null() { m["picks"].clone() } else { ra["setup"]["picks"].clone() };
        let stage = if ra["setup"]["stage"].is_null() { m["stage"].clone() } else { ra["setup"]["stage"].clone() };
        let mut n = json!({
            "id": id, "mode": m["mode"], "lobbyId": opt(m.get("lobbyId")), "players": players, "round": num(numf(&m["round"], 0.0) + 1.0), "from": m["id"],
            "phase": "playing", "deadline": num(now), "playDeadline": num(now + MATCH_MAX_MS), "hover": {}, "picks": picks,
            "keys": m["keys"], "endpoints": {}, "reports": {}, "ready": {}, "seed": seed32(), "stage": stage, "kind": ra["kind"],
            "ladder": opt(m.get("ladder")), "owned": opt(m.get("owned")),
            "creations": opt(m.get("creations")), "thumbs": opt(m.get("thumbs")), "allowCreations": opt(m.get("allowCreations")),
        });
        if t(&m["tournamentId"]) { n["tournamentId"] = m["tournamentId"].clone(); n["setId"] = opt(m.get("setId")); }
        if lobby_id.is_some() {     // the set goes on, or a new one starts (same length)
            n["set"] = if set_done || !m["set"].is_object() { new_set(numf(&m["set"]["firstTo"], 1.0), &players) } else { m["set"].clone() };
        }
        let n = strip(n);
        self.matches.insert(id.clone(), n.clone());
        {
            let mm = self.matches.get_mut(&mid).unwrap();
            mm["next"] = json!(id);
            mm["rematchDeadline"] = json!(0);
        }
        if t(&n["tournamentId"]) { self.tn_set_match(&js_string(&n["tournamentId"]), &n["setId"], &id); }
        if let Some(lid) = &lobby_id {
            if let Some(l) = self.lobbies.get_mut(lid) {   // the pair's rematch takes the old match's place
                if let Some(a) = l["matches"].as_array_mut() { for x in a.iter_mut() { if x.as_str() == Some(mid.as_str()) { *x = json!(id); } } }
            }
            self.push_lobby(lid);
        }
        for pid in &players { let v = self.rematched_msg(Some(&n), &m, pid); self.to_player(pid, v); }
        if t(&n["tournamentId"]) || t(&n["lobbyId"]) { self.tn_spec_start(&id, None); }
        self.broadcast_stats();
        Ok(())
    }

    /// everything a launcher needs to start its bridge for the new match (same fields as match.start)
    fn rematched_msg(&self, n: Option<&Value>, m: &Value, pid: &str) -> Value {
        // JS would throw on a missing `n` (TypeError -> 'server' error); never happens while m.next exists.
        let Some(n) = n else { panic!("rematch target gone") };
        let players = strs(&n["players"]);
        let views: Vec<Value> = players.iter().enumerate().map(|(j, p)| {
            let mut v = self.member_view_on(Some(p), match_ladder(n));
            v["side"] = json!(j + 1);
            v["char"] = opt(n["picks"].get(p.as_str()));
            if let Some(c) = creation_view(n, p, true) { v["creation"] = c; }
            v
        }).collect();
        let side = players.iter().position(|x| x == pid).map(|i| i as i64 + 1).unwrap_or(0);
        json!({ "t": "match.rematched", "matchId": n["id"], "from": m["id"], "round": opt(n.get("round")), "mode": n["mode"], "ladder": opt(n.get("ladder")),
            "kind": if n["kind"].is_null() { json!("same") } else { n["kind"].clone() },
            "rated": n["mode"] != "ranked" || numf(&n["round"], f64::NAN) < RANKED_RATED_ROUNDS,
            "side": side, "seed": n["seed"], "stage": n["stage"], "key": opt(n["keys"].get(pid)), "udp": true, "players": views })
    }

    pub(crate) fn on_match_rematch_cancel(&mut self, cid: u64, msg: &Value) -> HR {
        let mid = self.my_match(cid, &msg["matchId"])?;
        let me = self.me(cid);
        let m = self.matches[&mid].clone();
        if m["phase"] != "done" || t(&m["rematchOff"]) { return Ok(()); }
        if t(&m["next"]) {
            let nid = js_string(&m["next"]);
            if let Some(n) = self.matches.get(&nid) {
                let no_reports = n["reports"].as_object().map(|o| o.is_empty()).unwrap_or(true);
                if n["phase"] == "playing" && no_reports && self.now - numf(&n["deadline"], f64::NAN) < REMATCH_VOID_MS {
                    self.finish_match(&nid, None, "no_contest");
                }
            }
            return Ok(());
        }
        self.rematch_off(&mid, "left", Some(&me));
        Ok(())
    }

    pub(crate) fn rematch_off(&mut self, mid: &str, reason: &str, by: Option<&str>) {
        let Some(mm) = self.matches.get_mut(mid) else { return };
        mm["rematchOff"] = json!(reason);
        mm["rematchDeadline"] = json!(0);
        let m = mm.clone();
        for pid in strs(&m["players"]) {
            if Some(pid.as_str()) != by { self.to_player(&pid, json!({ "t": "match.rematch_off", "matchId": mid, "reason": reason })); }
        }
        if t(&m["tournamentId"]) && !t(&m["next"]) { self.tn_recall(mid); }
        if let (Some(lid), false) = (m["lobbyId"].as_str().map(String::from), t(&m["next"])) {
            let w = set_winner(&m, by);
            if let (Some(w), false) = (w.as_deref(), set_decided(&m["set"])) {
                let l = other(&m["players"], w).unwrap_or_default();
                let text = format!("{} defeats {} ({} left the set).", self.uname_str(w), self.uname_str(&l), self.uname_str(&l));
                self.system_chat(&lid, text);
            }
            let out: Vec<String> = match (reason, by) {
                ("left", Some(l)) => vec![l.to_string()],
                ("timeout", _) => strs(&m["players"]),
                _ => vec![],
            };
            self.release_lobby_out(mid, w.as_deref(), false, &out);
        }
    }

    /// The set result in the lobby chat: "A defeats B!" (First to 1) or "A defeats B 3-1!".
    fn set_chat(&mut self, lid: &str, set: &Value, w: &str) {
        let players: Vec<String> = set["wins"].as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
        let l = players.iter().find(|p| *p != w).cloned().unwrap_or_default();
        let text = if numf(&set["firstTo"], 1.0) > 1.0 {
            format!("{} defeats {} {}-{}!", self.uname_str(w), self.uname_str(&l), numf(&set["wins"][w], 0.0), numf(&set["wins"][l.as_str()], 0.0))
        } else { format!("{} defeats {}!", self.uname_str(w), self.uname_str(&l)) };
        self.system_chat(lid, text);
    }

    pub(crate) fn abort_match(&mut self, mid: &str, reason: &str, leaver: Option<&str>) {
        let Some(m) = self.matches.get(mid).cloned() else { return };
        let by = leaver.map(|l| format!(" by {}", self.name(l))).unwrap_or_default();
        self.log(format!("match {} ({}) aborted: {}{} in phase {}", mid, js_string(&m["mode"]), reason, by, js_string(&m["phase"])));
        if let Some(l) = leaver {
            if m["phase"] == "playing" && (m["mode"] == "tournament" || m["mode"] == "ranked") {
                let w = other(&m["players"], l);
                self.finish_match(mid, w.as_deref(), "forfeit");
                if m["mode"] == "tournament" {
                    let m2 = &self.matches[mid];
                    if t(&m2["rematchDeadline"]) && !t(&m2["next"]) { self.rematch_off(mid, "left", Some(l)); }
                }
                return;
            }
        }
        self.matches.get_mut(mid).unwrap()["phase"] = json!("done");
        for pid in strs(&m["players"]) { self.to_player(&pid, json!({ "t": "match.aborted", "matchId": mid, "reason": reason })); }
        if t(&m["tournamentId"]) { self.tn_recall(mid); }
        if t(&m["lobbyId"]) { self.tn_spec_end(mid); }
        self.release_lobby(mid, None, false);
        self.broadcast_stats();
    }

    /// A lobby match is over for good: it leaves the lobby's list. chat = post "A defeats B!" here (lobby sets post their
    /// own result). out: kept for the callers (there is no queue to keep anyone out of now).
    fn release_lobby(&mut self, mid: &str, winner: Option<&str>, chat: bool) { self.release_lobby_out(mid, winner, chat, &[]) }
    fn release_lobby_out(&mut self, mid: &str, winner: Option<&str>, chat: bool, out: &[String]) {
        let m = &self.matches[mid];
        let Some(lid) = m["lobbyId"].as_str().filter(|s| !s.is_empty()).map(String::from) else { return };
        let players = strs(&m["players"]);
        if !self.lobbies.contains_key(&lid) { return; }
        let _ = out;
        if let Some(a) = self.lobbies.get_mut(&lid).unwrap()["matches"].as_array_mut() { a.retain(|x| x.as_str() != Some(mid)); }
        if let Some(w) = winner {
            let loser = players.iter().find(|p| *p != w).cloned().unwrap_or_default();
            if chat { let text = format!("{} defeats {}!", self.uname_str(w), self.uname_str(&loser)); self.system_chat(&lid, text); }
        }
        self.push_lobby(&lid);
    }

    pub(crate) fn tick_matches(&mut self, now: f64) {
        let mids: Vec<String> = self.matches.keys().cloned().collect();
        for mid in mids {
            let Some(m) = self.matches.get(&mid) else { continue };
            let phase = js_string(&m["phase"]);
            let dl = |k: &str| t(&m[k]) && now >= numf(&m[k], f64::NAN);
            if phase == "select" {
                if now >= numf(&m["deadline"], f64::NAN) { self.to_connect(&mid); } else { self.push_select(&mid); }
            } else if phase == "connecting" && now >= numf(&m["deadline"], f64::NAN) {
                self.abort_match(&mid, "connect_timeout", None);
            } else if phase == "playing" && dl("lostDeadline") {
                // one side says the link is lost, the other said nothing. The silent player is still connected to
                // the lobby (a dropped lobby connection forfeits at once, go_offline), so the claim stands alone:
                // no contest, never a forfeit win on one player's word (findings O2, decided 2026-12-05).
                let reporter = m["lost"].as_object().and_then(|o| o.keys().next().cloned());
                let accused = reporter.as_deref().and_then(|r| other(&m["players"], r));
                let accused_gone = accused.as_deref().map(|p| !self.online.contains_key(p)).unwrap_or(false);
                if m["mode"] == "ranked" && accused_gone { self.finish_match(&mid, reporter.as_deref(), "forfeit"); } else { self.finish_match(&mid, None, "no_contest"); }
            } else if phase == "playing" && (dl("reportDeadline") || dl("playDeadline")) {
                self.finish_match(&mid, None, "no_contest");
            }
            let Some(m) = self.matches.get(&mid) else { continue };
            if m["phase"] == "done" && t(&m["rematchDeadline"]) && now >= numf(&m["rematchDeadline"], f64::NAN) { self.rematch_off(&mid, "timeout", None); }
            let m = &self.matches[&mid];
            if m["phase"] == "done" && now - numf(&m["deadline"], f64::NAN).max(numf(&m["finishedAt"], 0.0)) > 10.0 * 60_000.0 {
                if t(&m["rematchDeadline"]) && !t(&m["next"]) && !t(&m["rematchOff"]) { self.rematch_off(&mid, "timeout", None); }
                self.matches.shift_remove(&mid);
                self.input_pend.remove(&mid);
                self.peer_sent.remove(&mid);
            }
        }
    }
}

/// `oth`'s endpoint as sent to `me`: its LAN address (`local`, as the client sent it) only when both are behind the same
/// public address, where it helps; else the opponent could make `me` punch any address it names (findings PA-11).
fn peer_view(eps: &Value, me: &str, oth: &str) -> Value {
    let mut e = eps[oth].clone();
    if e["address"] != eps[me]["address"] { e["local"] = Value::Null; }
    e
}
