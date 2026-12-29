// SPDX-License-Identifier: MIT
//! Flood limits per client address: each kind of traffic has a bucket that refills at a steady rate. The numbers are far
//! above what a launcher (or a few behind one router) does; they stop one address from keeping the server busy or
//! running up its traffic. A large attack from many addresses has to be stopped by the host's network.
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::Instant;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind { Connect, Http, Udp }
impl Kind {
    /// (allowed at once, refilled per second)
    fn rate(self) -> (f64, f64) {
        match self { Kind::Connect => (60.0, 2.0), Kind::Http => (600.0, 10.0), Kind::Udp => (4000.0, 1500.0) }
    }
}
/// messages of one WebSocket connection: allowed at once, refilled per second
pub const WS_BURST: f64 = 600.0;
pub const WS_RATE: f64 = 100.0;
/// addresses remembered at once; full buckets are forgotten first
const KEEP: usize = 50_000;

pub struct Bucket { left: f64, at: Instant }
impl Bucket {
    pub fn new(burst: f64, now: Instant) -> Bucket { Bucket { left: burst, at: now } }
    pub fn take(&mut self, burst: f64, rate: f64, now: Instant) -> bool {
        self.left = (self.left + now.saturating_duration_since(self.at).as_secs_f64() * rate).min(burst);
        self.at = now;
        if self.left < 1.0 { return false; }
        self.left -= 1.0;
        true
    }
}

/// One household: an IPv4 address, or an IPv6 /64.
fn house(ip: IpAddr) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(a) => IpAddr::V6((u128::from(a) & !(u64::MAX as u128)).into()),
        v4 => v4,
    }
}

#[derive(Default)]
pub struct Limits(Mutex<HashMap<(Kind, IpAddr), Bucket>>);
impl Limits {
    /// False: this address is over its limit. Loopback (local tools) is exempt.
    pub fn ok(&self, kind: Kind, ip: IpAddr, now: Instant) -> bool {
        let ip = house(ip);
        if ip.is_loopback() { return true; }
        let (burst, rate) = kind.rate();
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if m.len() >= KEEP && !m.contains_key(&(kind, ip)) {
            m.retain(|(k, _), b| { let (bu, r) = k.rate(); b.left + now.saturating_duration_since(b.at).as_secs_f64() * r < bu });
            if m.len() >= KEEP { return false; }
        }
        m.entry((kind, ip)).or_insert_with(|| Bucket::new(burst, now)).take(burst, rate, now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    #[test]
    fn an_address_over_its_limit_waits_and_others_do_not() {
        let (l, t) = (Limits::default(), Instant::now());
        let (a, b): (IpAddr, IpAddr) = ("203.0.113.5".parse().unwrap(), "203.0.113.6".parse().unwrap());
        assert!((0..60).all(|_| l.ok(Kind::Connect, a, t)));
        assert!(!l.ok(Kind::Connect, a, t));
        assert!(l.ok(Kind::Connect, b, t) && l.ok(Kind::Http, a, t));
        assert!(l.ok(Kind::Connect, a, t + Duration::from_secs(1)));
        assert!((0..9999).all(|_| l.ok(Kind::Connect, "127.0.0.1".parse().unwrap(), t)));
    }
    #[test]
    fn ipv6_addresses_of_one_network_share_a_limit() {
        let (l, t) = (Limits::default(), Instant::now());
        for i in 0..60 { assert!(l.ok(Kind::Connect, format!("2001:db8::{i:x}").parse().unwrap(), t)); }
        assert!(!l.ok(Kind::Connect, "2001:db8::ffff".parse().unwrap(), t));
        assert!(l.ok(Kind::Connect, "2001:db8:0:1::1".parse().unwrap(), t));
    }
}
