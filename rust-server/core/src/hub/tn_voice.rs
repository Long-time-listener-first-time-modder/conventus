// SPDX-License-Identifier: MIT
//! Tournament commentary: which Stream Tech's launcher receives the commentators' voices (`voiceHost`), the voice
//! signalling between a Commentator and that launcher (`tn.rtc`), and the commentary mix played in viewers' games
//! (`sp.au` on the spectator relay, only to watchers who listen; players never get it).
//! Spec: docs/design/specs/2026-12-20-obs-commentary-design.md
use super::util::*;
use super::*;
use super::tn_roles::*;

/// largest `body` of one tn.rtc message (an SDP offer with its codecs is a few kB)
pub const RTC_BODY_MAX: usize = 16 * 1024;
/// tn.rtc messages one player may send in RTC_WINDOW_MS (an offer, an answer and their ICE candidates, a few times over)
pub const RTC_MAX_IN_WINDOW: usize = 60;
pub const RTC_WINDOW_MS: f64 = 10_000.0;
/// sp.au: Opus frames in one packet (20 ms each), and the base64 length of one frame (24 kbit/s: about 80 characters)
pub const AU_FRAMES_MAX: usize = 6;
pub const AU_CHUNK_MAX: usize = 400;
/// sp.au packets a spectated game may pass on per second, and at once (the launcher sends one every 100 ms)
const AU_RATE: f64 = 20.0;
const AU_BURST: f64 = 20.0;
/// highest frame number an sp.au may carry (the spectator relay keeps at most this many frames of a game)
const AU_FRAME_MAX: f64 = 120_000.0;

fn b64ish(s: &str) -> bool { s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/' || c == b'=' || c == b'-' || c == b'_') }

impl Hub {
    // tn.voice {id, on}: this Stream Tech's launcher receives the commentary (one per tournament: the newest asks).
    // On: a new voice key, sent to them alone; their bridge signs the commentary mix (sp.au) with it.
    pub(crate) fn on_tn_voice(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        self.fanout_slow(cid)?;   // turning voice on or off is sent to everyone in the tournament (security review 2026-12-21)
        let pid = self.me(cid);
        let tv = &self.tournaments[&tid];
        if !t(&m["on"]) {
            if tv["voiceHost"].as_str() != Some(pid.as_str()) { self.tn_send_state(cid, &tid); return Ok(()); }
            let tvm = self.tournaments.get_mut(&tid).unwrap();
            tvm["voiceHost"] = Value::Null;
            tvm["hub"]["voiceKey"] = Value::Null;
            self.tn_log(&tid, &pid, "voice", json!(pid), json!({ "on": false }));
            self.tn_push(&tid);
            return Ok(());
        }
        if !has_role(tv, "streamTechs", &pid) { return Err(terr("not_allowed", "Only a Stream Tech's launcher receives the commentary.")); }
        let key = uid(16);
        let tvm = self.tournaments.get_mut(&tid).unwrap();
        tvm["voiceHost"] = json!(pid);
        tvm["hub"]["voiceKey"] = json!(key);
        self.tn_log(&tid, &pid, "voice", json!(pid), json!({ "on": true }));
        self.to_player(&pid, json!({ "t": "tn.voiceKey", "id": tid, "key": key }));
        self.tn_push(&tid);
        Ok(())
    }

    /// The receiving launcher lost its Stream Tech role: nobody receives until another Stream Tech turns it on.
    pub(crate) fn tn_voice_check(&mut self, tid: &str) {
        let Some(tv) = self.tournaments.get_mut(tid) else { return };
        let Some(h) = tv["voiceHost"].as_str().map(String::from) else { return };
        if !has_role(tv, "streamTechs", &h) { tv["voiceHost"] = Value::Null; tv["hub"]["voiceKey"] = Value::Null; }
    }

    // tn.rtc {id, to, kind, body}: voice signalling (offer / answer / ice / bye), passed on as is between a Commentator
    // and the receiving Stream Tech only. 16 KB a message, RTC_MAX_IN_WINDOW per player per RTC_WINDOW_MS.
    pub(crate) fn on_tn_rtc(&mut self, cid: u64, m: &Value) -> HR {
        let tid = self.tn(&m["id"])?;
        let pid = self.me(cid);
        let kind = m["kind"].as_str().unwrap_or("");
        if !matches!(kind, "offer" | "answer" | "ice" | "bye") { return Err(terr("bad_rtc", "No such voice message.")); }
        let to = m["to"].as_str().unwrap_or("").to_string();
        let tv = &self.tournaments[&tid];
        let host = tv["voiceHost"].as_str().unwrap_or("");
        let up = !host.is_empty() && has_role(tv, "commentators", &pid) && to == host;
        let down = !host.is_empty() && pid == host && has_role(tv, "streamTechs", &pid) && has_role(tv, "commentators", &to);
        if !(up || down) { return Err(terr("not_allowed", "Voice goes only between a Commentator and the Stream Tech receiving the commentary.")); }
        let body = m.get("body").cloned().unwrap_or(Value::Null);
        if body.to_string().len() > RTC_BODY_MAX { return Err(terr("too_big", "That voice message is too big.")); }
        let now = self.now;
        let times = self.rtc_times.entry(pid.clone()).or_default();
        times.retain(|x| now - x < RTC_WINDOW_MS);
        if times.len() >= RTC_MAX_IN_WINDOW { return Err(terr("slow_down", "Too many voice messages. Try again in a few seconds.")); }
        times.push(now);
        self.to_player(&to, json!({ "t": "tn.rtc", "id": tid, "from": pid, "kind": kind, "body": body }));
        Ok(())
    }

    /// sp.au (UDP) {matchId, playerId, key, f, a:[base64 Opus frames]}: the commentary mix from the receiving Stream
    /// Tech's bridge, stamped with the match frame the commentators were watching. Passed on to the watchers of that
    /// game who listen (their sp.sub says au:true), never to its players, only for the set on stream.
    pub(crate) fn sp_au(&mut self, packet: &Value) {
        let Some(mid) = packet.get("matchId").and_then(Value::as_str).map(String::from) else { return };
        let Some(m) = self.matches.get(&mid) else { return };
        let Some(tv) = m["tournamentId"].as_str().and_then(|tid| self.tournaments.get(tid)) else { return };
        let pid = packet.get("playerId").and_then(Value::as_str).unwrap_or("");
        if pid.is_empty() || tv["voiceHost"].as_str() != Some(pid) || !has_role(tv, "streamTechs", pid) { return; }
        let key = tv["hub"]["voiceKey"].as_str().unwrap_or("");
        if key.is_empty() || packet.get("key").and_then(Value::as_str) != Some(key) { return; }
        if m["setId"].is_null() || tv["streamSet"] != m["setId"] { return; }
        let f = &packet["f"];
        if !is_integer(f) || f.as_f64().unwrap() < 0.0 || f.as_f64().unwrap() >= AU_FRAME_MAX { return; }
        let Some(a) = packet["a"].as_array() else { return };
        if a.is_empty() || a.len() > AU_FRAMES_MAX { return; }
        if !a.iter().all(|x| x.as_str().map(|s| !s.is_empty() && s.len() <= AU_CHUNK_MAX && b64ish(s)).unwrap_or(false)) { return; }
        // budget per game: a key that leaked still cannot flood the watchers
        let now = self.now;
        if self.au_budget.len() > 512 { let ms = &self.matches; self.au_budget.retain(|k, _| ms.contains_key(k)); }
        let (tok, at) = self.au_budget.get(&mid).copied().unwrap_or((AU_BURST, now));
        let tok = (tok + (now - at).max(0.0) / 1000.0 * AU_RATE).min(AU_BURST);
        if tok < 1.0 { self.au_budget.insert(mid, (tok, now)); return; }
        self.au_budget.insert(mid.clone(), (tok - 1.0, now));
        let players = &m["players"];
        let eps: Vec<Value> = m["specSubs"].as_object().map(|subs| subs.iter()
            .filter(|(p, s)| !incl_s(players, p) && s["au"] == json!(true) && t(&s["ep"]))
            .map(|(_, s)| s["ep"].clone()).collect()).unwrap_or_default();
        let msg = json!({ "t": "sp.au", "matchId": mid, "f": f, "a": a });
        for ep in eps { self.udp_send(ep, msg.clone()); }
    }
}
