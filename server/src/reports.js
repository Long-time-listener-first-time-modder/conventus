// POST /report: a tester's "Send report" from the launcher (pre-alpha installer design 2026-11-26).
// Body: gzipped JSON { meta, files: [{ name, text }] }; header Authorization: Bearer <session token>.
// Stored as <dir>/<YYYYMMDD>-<playerId>-<6 hex>.json.gz. Limits: 2 MB body, 10 reports per player per UTC day, and a
// global byte cap per UTC day (accounts are free, so the per-player limit alone can't protect the disk).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

export const MAX_REPORT_BYTES = 2 * 1024 * 1024;
export const MAX_REPORTS_PER_DAY = 10;
export const MAX_DAY_BYTES = 200 * 1024 * 1024;

const ymd = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');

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
    const body = Buffer.concat(chunks);
    let report;
    try { report = JSON.parse(zlib.gunzipSync(body, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8')); } catch { return reply(400, { error: 'Bad report.' }); }
    if (!report || typeof report !== 'object' || !Array.isArray(report.files)) return reply(400, { error: 'Bad report.' });
    try {
      const day = ymd(now());
      fs.mkdirSync(dir, { recursive: true });
      const todays = fs.readdirSync(dir).filter(f => f.startsWith(`${day}-`));
      if (todays.filter(f => f.startsWith(`${day}-${playerId}-`)).length >= MAX_REPORTS_PER_DAY) return reply(429, { error: 'Too many reports today.' });
      const used = todays.reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0);
      if (used + body.length > maxDayBytes && todays.length) return reply(429, { error: 'The server is taking no more reports today. Please try tomorrow.' });
      const id = crypto.randomBytes(3).toString('hex');
      fs.writeFileSync(path.join(dir, `${day}-${playerId}-${id}.json.gz`), body);
      console.log(`report ${id} from ${playerId} (${body.length} bytes)`);
      reply(201, { id });
    } catch (e) {
      console.error('report: could not store - ' + e.message);
      reply(500, { error: 'The server could not store the report.' });
    }
  });
}
