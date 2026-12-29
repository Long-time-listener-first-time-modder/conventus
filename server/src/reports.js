// SPDX-License-Identifier: MIT
// POST /report - facade over the Rust core (rust-server/core/src/reports.rs). The body is read here with the same
// 2 MB limit; checking and storing it is native.
import { native } from './addon.js';

export const MAX_REPORT_BYTES = 2 * 1024 * 1024;
export const MAX_REPORTS_PER_DAY = 10;
export const MAX_DAY_BYTES = 200 * 1024 * 1024;

export function handleReport(req, res, { accounts, dir, now = Date.now, maxDayBytes = MAX_DAY_BYTES }) {
  const reply = (code, obj) => { if (!res.headersSent) res.writeHead(code, { 'Content-Type': 'application/json', Connection: 'close' }).end(JSON.stringify(obj)); };
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  const playerId = token ? accounts.playerForToken(token) : null;
  if (!playerId) { req.resume(); return reply(401, { error: 'Log in first.' }); }
  const chunks = []; let size = 0, tooBig = false;
  req.on('data', c => {
    if (tooBig) return;
    size += c.length;
    if (size > MAX_REPORT_BYTES) { tooBig = true; reply(413, { error: 'Report too large.' }); req.unpipe?.(); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('error', () => {});
  req.on('end', () => {
    if (tooBig) return;
    const r = native.storeReport(Buffer.concat(chunks), playerId, dir, now(), maxDayBytes);
    if (r.log) console.log(r.log);
    reply(r.status, r.body);
  });
}
