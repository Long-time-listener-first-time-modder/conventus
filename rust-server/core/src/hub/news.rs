//! Upcoming tournaments: the news panel under the profile on the main menu. Any player can announce an upcoming
//! tournament with a short form (name, start time, size, a line about it, optionally their own tournament on this
//! server). Plain text only: links are refused, so an announcement can't send people somewhere else. Kept in the
//! tournaments backup; an announcement goes away 6 hours after its start time.
use super::util::*;
use super::*;
use super::tn_roles::*;
use crate::js::num;

pub const NEWS_MAX: usize = 60;
pub const NEWS_PER_PLAYER: usize = 3;
pub const NEWS_NAME_MAX: usize = 40;
pub const NEWS_ABOUT_MAX: usize = 160;
/// how far ahead a start time may be
pub const NEWS_AHEAD_MS: f64 = 120.0 * 86_400_000.0;
/// shown until this long after the start time
pub const NEWS_KEEP_MS: f64 = 6.0 * 3_600_000.0;
const NEWS_SUBMITS: usize = 6;
const NEWS_WINDOW_MS: f64 = 3_600_000.0;

const TLDS: [&str; 24] = ["com", "net", "org", "gg", "io", "tv", "co", "me", "ly", "xyz", "info", "link", "app", "live",
    "us", "uk", "ru", "de", "fr", "site", "online", "shop", "store", "be"];

/// A web address or something that reads as one (a.b with a known ending, www., ://, discord invites).
pub fn has_link(s: &str) -> bool {
    let l = s.to_lowercase();
    if l.contains("://") || l.contains("www.") || l.contains("discord.gg") || l.contains("dsc.gg") { return true; }
    let words: Vec<&str> = l.split(|c: char| c.is_whitespace() || c == ',' || c == '(' || c == ')' || c == '"').collect();
    words.iter().any(|w| {
        let w = w.trim_end_matches(['.', '!', '?', ':', ';']);
        let parts: Vec<&str> = w.split('.').collect();
        if parts.len() < 2 { return false; }
        let tld = parts.last().unwrap().split('/').next().unwrap_or("");
        parts[..parts.len() - 1].iter().all(|p| !p.is_empty()) && TLDS.contains(&tld)
    })
}

impl Hub {
    fn news_view(&self, pid: &str) -> Vec<Value> {
        let mut items: Vec<Value> = self.upcoming.iter().map(|n| {
            let by = n["by"].as_str().unwrap_or("");
            let mut v = json!({ "id": n["id"], "name": n["name"], "startsAt": n["startsAt"], "size": n["size"], "about": n["about"],
                "byName": self.name(by), "mine": by == pid });
            if let Some(tid) = n["tournamentId"].as_str() {
                if let Some(tv) = self.tournaments.get(tid) {
                    if !t(&tv["private"]) || self.tn_member(tv, pid) {
                        v["tournament"] = json!({ "id": tid, "state": tv["state"], "count": arr(&tv["entrants"]).len(), "size": tv["size"],
                            "icon": if tv["size"].as_i64().unwrap_or(0) >= super::tn_scale::ICON_MIN_SIZE { tv["icon"].clone() } else { Value::Null } });
                    }
                    if can_organize(tv, pid) { v["mine"] = json!(true); }
                }
            }
            v
        }).collect();
        items.sort_by(|a, b| numf(&a["startsAt"], 0.0).partial_cmp(&numf(&b["startsAt"], 0.0)).unwrap_or(std::cmp::Ordering::Equal));
        items
    }

    pub(crate) fn on_news_list(&mut self, cid: u64) {
        let pid = self.me(cid);
        let items = self.news_view(&pid);
        self.send(cid, json!({ "t": "news.list", "items": items }));
    }

    /// The list to everyone online (after a change).
    fn news_push(&mut self) {
        let cids: Vec<(u64, String)> = self.conns.iter().filter_map(|(c, k)| k.player_id.clone().map(|p| (*c, p))).collect();
        for (cid, pid) in cids { let items = self.news_view(&pid); self.send(cid, json!({ "t": "news.list", "items": items })); }
    }

    /// `news.submit {name, startsAt, size?, about?, tournamentId?, id?}`: announce (or, with the id of your own, change)
    /// an upcoming tournament.
    pub(crate) fn on_news_submit(&mut self, cid: u64, m: &Value) -> HR {
        let pid = self.me(cid);
        let now = self.now;
        let name = clean(m.get("name"), NEWS_NAME_MAX);
        let about = clean(m.get("about"), NEWS_ABOUT_MAX);
        if name.is_empty() { return Err(terr("bad_news", "Give the tournament a name.")); }
        if has_link(&name) || has_link(&about) { return Err(terr("bad_news", "No web addresses, please. Players find the tournament in Conventus.")); }
        let starts = m["startsAt"].as_f64().filter(|x| x.is_finite()).ok_or_else(|| terr("bad_news", "Pick a start date and time."))?;
        if starts < now - 60_000.0 { return Err(terr("bad_news", "The start time has already passed.")); }
        if starts > now + NEWS_AHEAD_MS { return Err(terr("bad_news", "Announce tournaments up to 120 days ahead.")); }
        let size = m["size"].as_f64().filter(|x| x.is_finite()).map(|x| x.trunc() as i64).unwrap_or(0);
        if size != 0 && !(crate::tournament::MIN_ENTRANTS..=crate::tournament::MAX_ENTRANTS).contains(&size) {
            return Err(terr("bad_news", "Players: 4 to 500."));
        }
        let tid = match m.get("tournamentId").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            None => Value::Null,
            Some(id) => {
                let tv = self.tournaments.get(id).ok_or_else(|| terr("bad_news", "That tournament is no longer on this server."))?;
                if !can_organize(tv, &pid) { return Err(terr("not_allowed", "Only its Creator or a Mod can link a tournament.")); }
                json!(id)
            }
        };
        let edit = m.get("id").and_then(Value::as_str).map(String::from);
        if let Some(eid) = &edit {
            let i = self.upcoming.iter().position(|n| n["id"].as_str() == Some(eid)).ok_or_else(|| terr("bad_news", "That announcement is gone."))?;
            if self.upcoming[i]["by"].as_str() != Some(&pid) { return Err(terr("not_allowed", "You can only change your own announcements.")); }
        } else {
            let mine = self.upcoming.iter().filter(|n| n["by"].as_str() == Some(&pid)).count();
            if mine >= NEWS_PER_PLAYER { return Err(terr("limit", "You have 3 announcements up. Remove one first.")); }
            if self.upcoming.len() >= NEWS_MAX { return Err(terr("limit", "The news list is full. Try again after some tournaments have run.")); }
        }
        let times = self.news_times.entry(pid.clone()).or_default();
        times.retain(|x| now - x < NEWS_WINDOW_MS);
        if times.len() >= NEWS_SUBMITS { return Err(terr("slow_down", "Too many announcements. Try again later.")); }
        times.push(now);
        let item = json!({ "id": edit.clone().unwrap_or_else(|| uid(6)), "by": pid, "name": name, "startsAt": num(starts),
            "size": size, "about": about, "tournamentId": tid, "createdAt": num(now) });
        match edit {
            Some(eid) => { let i = self.upcoming.iter().position(|n| n["id"].as_str() == Some(&eid)).unwrap(); self.upcoming[i] = item; }
            None => self.upcoming.push(item),
        }
        self.log(format!("news: {} announced \"{}\"", self.name(&pid), name));
        self.news_push();
        Ok(())
    }

    /// `news.remove {id}`: its author, or a Creator / Mod of the tournament it links.
    pub(crate) fn on_news_remove(&mut self, cid: u64, m: &Value) -> HR {
        let pid = self.me(cid);
        let id = m["id"].as_str().unwrap_or("");
        let i = self.upcoming.iter().position(|n| n["id"].as_str() == Some(id)).ok_or_else(|| terr("bad_news", "That announcement is gone."))?;
        let n = &self.upcoming[i];
        let linked_staff = n["tournamentId"].as_str().and_then(|t| self.tournaments.get(t)).is_some_and(|tv| can_organize(tv, &pid));
        if n["by"].as_str() != Some(&pid) && !linked_staff { return Err(terr("not_allowed", "You can only remove your own announcements.")); }
        self.upcoming.remove(i);
        self.news_push();
        Ok(())
    }

    /// Drops announcements past their time (every tick; pushes only when one went).
    pub(crate) fn news_gc(&mut self) {
        let now = self.now;
        let n = self.upcoming.len();
        self.upcoming.retain(|x| numf(&x["startsAt"], 0.0) + NEWS_KEEP_MS > now);
        if self.upcoming.len() != n { self.news_push(); }
    }

    pub(crate) fn news_restore(&mut self, v: &Value) {
        self.upcoming = arr(v).iter().filter(|x| x["id"].is_string() && x["by"].is_string() && x["name"].is_string())
            .take(NEWS_MAX).cloned().collect();
    }
}

#[cfg(test)]
mod tests {
    use super::has_link;
    #[test]
    fn links_found() {
        for s in ["see https://x.y", "www.example.org", "join discord.gg/abc", "brackets at start.gg/abc", "go to mysite.com.", "evil.co/x"] {
            assert!(has_link(s), "{s}");
        }
        for s in ["Friday Brawl", "Best of 3, double elim", "Ver. 2.31 rules", "Top 8 at 9 p.m.", "No.1 seed"] { assert!(!has_link(s), "{s}"); }
    }
}
