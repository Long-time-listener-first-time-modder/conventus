// POST /report: a tester's "Send report" from the launcher (pre-alpha installer design 2026-11-26).
// Body: gzipped JSON { meta, files: [{ name, text }] }; header Authorization: Bearer <session token>.
// Stored as <dir>/<YYYYMMDD>-<playerId>-<6 hex>.json.gz. Limits: 2 MB body, 10 reports per player per UTC day.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

export const MAX_REPORT_BYTES = 2 * 1024 * 1024;
export const MAX_REPORTS_PER_DAY = 10;

const ymd = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');

export function handleReport(req, res, { accounts, dir, now = Date.now }) {
  const reply = (code, obj) => { if (!res.headersSent) res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(obj)); };
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  const playerId = token ? accounts.playerForToken(token) : null;
  if (!playerId) { req.resume(); return reply(401, { error: 'Log in first.' }); }
  const chunks = []; let size = 0, tooBig = false;
  req.on('data', c => {
    if (tooBig) return;
    size += c.length;
    if (size > MAX_REPORT_BYTES) { tooBig = true; reply(413, { error: 'Report too large.' }); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    if (tooBig) return;
    const body = Buffer.concat(chunks);
    let report;
    try { report = JSON.parse(zlib.gunzipSync(body, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8')); } catch { return reply(400, { error: 'Bad report.' }); }
    if (!report || typeof report !== 'object' || !Array.isArray(report.files)) return reply(400, { error: 'Bad report.' });
    const day = ymd(now());
    fs.mkdirSync(dir, { recursive: true });
    const today = fs.readdirSync(dir).filter(f => f.startsWith(`${day}-${playerId}-`)).length;
    if (today >= MAX_REPORTS_PER_DAY) return reply(429, { error: 'Too many reports today.' });
    const id = crypto.randomBytes(3).toString('hex');
    fs.writeFileSync(path.join(dir, `${day}-${playerId}-${id}.json.gz`), body);
    console.log(`report ${id} from ${playerId} (${body.length} bytes)`);
    reply(201, { id });
  });
}
