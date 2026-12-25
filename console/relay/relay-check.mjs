// Checks a relays.json list file: schema, unique names, wss/https URLs, and (unless --offline) each relay's /tu/info:
// reachable, tu-relay/1, community mode on, round-trip time. Exit code 1 if any listed relay fails (useful in CI for list PRs).
//   node relay-check.mjs [../web/relays.json] [--offline] [--insecure (local self-signed tests only)]
import { readFileSync } from 'node:fs'; import https from 'node:https'; import { fileURLToPath } from 'node:url'; import { dirname, join } from 'node:path';
const HERE = dirname(fileURLToPath(import.meta.url)), file = process.argv.slice(2).find((a) => !a.startsWith('--')) || join(HERE, '..', 'web', 'relays.json');
const OFF = process.argv.includes('--offline'), INSECURE = process.argv.includes('--insecure'), j = JSON.parse(readFileSync(file, 'utf8')), rows = [], errs = [];
if (j.format !== 'tu-relays/1') errs.push('format must be tu-relays/1'); if (!Array.isArray(j.relays)) errs.push('relays must be an array');
const names = new Set(); for (const r of j.relays || []) { const e = []; if (!r.name || names.has(r.name)) e.push('missing or duplicate name'); names.add(r.name);
  if (!/^wss:\/\/[^/]+\/tu\/ws$/.test(r.wss || '')) e.push('wss must look like wss://host[:port]/tu/ws'); if (r.wt && !/^https:\/\/[^/]+\/tu\/wt$/.test(r.wt)) e.push('wt must look like https://host[:port]/tu/wt');
  if (!r.operator || !r.contact) e.push('operator and contact are required'); rows.push({ name: r.name, wss: r.wss, schemaErrors: e }); }
const get = (u) => new Promise((res) => { const t0 = Date.now(); const q = https.get(u, { rejectUnauthorized: !INSECURE, timeout: 5000 }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => { try { res({ ms: Date.now() - t0, info: JSON.parse(b) }); } catch { res({ err: 'not JSON' }); } }); });
  q.on('error', (e) => res({ err: e.code || e.message })); q.on('timeout', () => { q.destroy(); res({ err: 'timeout' }); }); });
if (!OFF) for (const row of rows) { if (row.schemaErrors.length) { row.ok = false; row.err = "schema"; continue; } const r = await get(row.wss.replace(/^wss:/, 'https:').replace(/\/tu\/ws$/, '/tu/info')); Object.assign(row, r.err ? { ok: false, err: r.err } : { ok: r.info.v === 'tu-relay/1' && r.info.community === true, ms: r.ms, v: r.info.v, community: r.info.community, wt: r.info.wt, rooms: r.info.rooms, limits: r.info.limits }); }
const bad = errs.length || rows.some((r) => r.schemaErrors.length || (!OFF && !r.ok)); console.log(JSON.stringify({ file, errors: errs, relays: rows, pass: !bad }, null, 1)); process.exit(bad ? 1 : 0);
