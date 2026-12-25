// TOSS UP / QUALIA — opt-in LAN lobby + signaling mailbox (serverless: every machine runs its own copy; there is no central server).
// serve.mjs is unchanged (loopback, GET/HEAD only). This separate script is only started by "Start TOSS UP LAN Lobby.cmd" or by hand.
//   node lan-host.mjs                 loopback-only mailbox for same-machine play (no network exposure)
//   node lan-host.mjs --lan           + LAN lobby: UDP multicast announce/discover (239.255.77.88:41234, TTL 1) and a LAN HTTP endpoint
//                                     bound to this machine's private-range IPv4 address only (10/8, 172.16/12, 192.168/16)
// options: --api-port 8799 (loopback API used by the game page) --lan-port 8800 --mport 41234 --group 239.255.77.88 --iface <ip> --name <text>
// API (127.0.0.1 only, CORS): GET /lan/list, POST /lan/host {room,map,mode,submode,modeLabel,mapName,peers,stars}, POST /lan/join {id},
//   POST /lan/quick {char} -> Quick Find (join the best open match of any mode, else auto-host one; see quickFind below),
//   GET|POST /mb/<room>/<to>[/<from>/<kind>] (offer/answer mailbox; rooms owned by another LAN host are proxied to that host).
import { createServer, request } from 'node:http'; import dgram from 'node:dgram'; import os from 'node:os'; import { randomBytes } from 'node:crypto'; import https from 'node:https';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d; };
const LAN = process.argv.includes('--lan'), API = +arg('api-port', 8799), LPORT = +arg('lan-port', 8800), MPORT = +arg('mport', 41234), GROUP = arg('group', '239.255.77.88');
const isPriv = (ip) => /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
const ifaces = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal && isPriv(a.address)).map((a) => a.address);
const IP = arg('iface', ifaces[0]); const NAME = arg('name', os.hostname()).slice(0, 40); const ID = randomBytes(6).toString('hex'); const T0 = Date.now();
if (LAN && (!IP || !isPriv(IP))) { console.error('No private-range IPv4 interface found (10/8, 172.16/12, 192.168/16); refusing to open the LAN lobby.'); process.exit(2); }
// --relay <port>: a port-443 relay (relay/relay443.mjs) runs on this machine; hosted matches then carry r443=<lan ip>:<port>&wtcert=<sha256>
// so every joiner races WebTransport/WSS on that port against direct WebRTC. Reads the relay's /tu/info from localhost only.
const RELAY_PORT = +arg('relay', 0); let R443 = null;
async function relayInfo() { if (!RELAY_PORT) return null; return new Promise((res) => { https.get({ host: '127.0.0.1', port: RELAY_PORT, path: '/tu/info', rejectUnauthorized: false, timeout: 2000 }, (r) => { let s = ''; r.on('data', (c) => s += c); r.on('end', () => { try { const j = JSON.parse(s); res({ q: 'r443=' + (LAN ? IP : '127.0.0.1') + ':' + RELAY_PORT + '&wtcert=' + j.certSha256, wt: j.wt, name: j.name }); } catch { res(null); } }); }).on('error', () => res(null)); }); }
const withRelay = async (q) => { R443 = await relayInfo(); return R443 ? (q ? q + '&' : '') + R443.q : q; };
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const boxes = new Map(); // room -> Map(to -> [{from, kind, code}])
const seen = new Map();  // host id -> announce + {firstSeen, lastSeen, pingMs, discoveryMs}
let hosting = null;      // {room, map, mode, ..., joined, since}
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-allow-private-network': 'true', 'cache-control': 'no-store' };
const body = (req) => new Promise((res, rej) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 16384) { rej(new Error('too large')); req.destroy(); } }); req.on('end', () => res(s)); });
const json = (res, code, obj) => { res.writeHead(code, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
function mbPut(room, to, from, kind, code) { if (!/^TU1[\w-]{10,12000}$/.test(code)) throw new Error('bad code'); if (!boxes.has(room)) boxes.set(room, new Map()); const m = boxes.get(room); if (!m.has(to)) m.set(to, []); const L = m.get(to); if (!L.some((x) => x.from === from && x.kind === kind)) L.push({ from, kind, code }); }
const mbGet = (room, to) => (boxes.get(room) && boxes.get(room).get(to)) || [];
function owner(room) { if (hosting && hosting.room === room) return null; for (const h of seen.values()) if (h.room === room && Date.now() - h.lastSeen < 6000) return h; return null; }
function fwd(h, method, path, data) { return new Promise((res, rej) => { const r = request({ host: h.ip, port: h.lanPort, method, path, timeout: 3000, headers: { 'content-type': 'text/plain' } }, (rs) => { let s = ''; rs.on('data', (c) => s += c); rs.on('end', () => res({ code: rs.statusCode, s })); }); r.on('error', rej); r.on('timeout', () => r.destroy(new Error('timeout'))); if (data) r.write(data); r.end(); }); }
async function mailbox(req, res, parts, local) { const room = decodeURIComponent(parts[1] || ''), to = +parts[2]; if (!room || !(to >= 0 && to < 16)) return json(res, 400, { error: 'bad path' });
  const h = local ? owner(room) : null;
  if (req.method === 'POST') { const from = +parts[3], kind = parts[4]; if (!(from >= 0 && from < 16) || !['o', 'a'].includes(kind)) return json(res, 400, { error: 'bad path' }); const code = (await body(req)).trim();
    if (h) { const r = await fwd(h, 'POST', req.url, code); return json(res, r.code, { proxied: h.name }); } mbPut(room, to, from, kind, code); return json(res, 200, { ok: true }); }
  if (h) { const r = await fwd(h, 'GET', req.url); res.writeHead(r.code, { ...cors, 'content-type': 'application/json' }); return res.end(r.s); } return json(res, 200, mbGet(room, to)); }
function claim(room) { if (!hosting || hosting.room !== room || hosting.closed) return null; const total = hosting.peers + (hosting.stars || 0); if (hosting.joined >= total) return null; const slot = hosting.joined++; return slot; }
// ---- Quick Find: any mode, fastest pairing. Rank open matches by ping (unknown ping last), then most filled (closest to starting), then oldest.
// Try each in turn (a lost slot race just moves on). If nothing is open within ~1 s, auto-host Party Mode · Toss-Up Core on a random map.
// Two simultaneous searchers on an empty network both auto-host; within the convergence window the one with the higher host id withdraws its
// still-empty lobby and joins the lower id's lobby, so they converge on one match (the lower id never withdraws, so they cannot swap).
const QF_WAIT = +arg('qf-wait', 1000), QF_CONVERGE = +arg('qf-converge', 250);
const openList = () => { const now = Date.now(); return [...seen.values()].filter((h) => h.id !== ID && !h.gone && now - h.lastSeen < 4000 && h.joined < h.peers + (h.stars || 0)); };
const rank = (a, b) => ((a.pingMs ?? 999) - (b.pingMs ?? 999)) || (b.joined / (b.peers + (b.stars || 0)) - a.joined / (a.peers + (a.stars || 0))) || (a.since - b.since);
async function tryJoin(h) { try { const r = await fwd(h, 'POST', '/lan/claim/' + encodeURIComponent(h.room)); if (r.code !== 200) { h.joined = h.peers + (h.stars || 0); return null; } return { ...JSON.parse(r.s), room: h.room, map: h.map, mapName: h.mapName, modeLabel: h.modeLabel || h.mode + ' · ' + h.submode, owner: h.name }; } catch { return null; } }
let qfBusy = null;
async function quickFind() { const t0 = Date.now(), tried = new Set(), attempts = []; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (hosting && hosting.joined > 1) return { error: 'already hosting a match with players' };
  if (LAN) global.query();
  while (true) { for (const h of openList().sort(rank)) { if (tried.has(h.id + h.room)) continue; tried.add(h.id + h.room); const j = await tryJoin(h); attempts.push({ host: h.name, room: h.room, ok: !!j, pingMs: h.pingMs ?? null });
      if (j) { if (hosting) withdraw(); return { how: 'joined', ...j, attempts, ms: Date.now() - t0 }; } }
    if (Date.now() - t0 >= QF_WAIT) break; await sleep(25); }
  const maps = ['map01', 'map02', 'map03'], MN = { map01: 'Family Park', map02: 'Two-Level Fortress', map03: 'Cyber Ring' }, map = maps[randomBytes(1)[0] % 3];
  hosting = { room: 'qf-' + randomBytes(4).toString('hex'), map, mapName: MN[map], mode: 'Party Mode', submode: 'Toss-Up Core', modeLabel: 'Party Mode · Toss-Up Core', peers: 2, stars: 0, query: await withRelay('peers=2'), joined: 1, since: Date.now(), quick: true };
  announce(); log('quick find: auto-hosted', hosting.room, map); const tH = Date.now();
  while (Date.now() - tH < QF_CONVERGE) { await sleep(20); if (!hosting || hosting.joined > 1) break;
    const rival = openList().filter((h) => h.quick && h.joined === 1 && h.id < ID).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    if (rival) { hosting.closed = true; const j = await tryJoin(rival); attempts.push({ host: rival.name, room: rival.room, ok: !!j, merge: true });
      if (j) { withdraw(); log('quick find: merged into', rival.name, rival.room); return { how: 'merged', ...j, attempts, ms: Date.now() - t0 }; } hosting.closed = false; } }
  return { how: 'hosted', room: hosting.room, map, mapName: MN[map], modeLabel: hosting.modeLabel, slot: 0, peers: 2, stars: 0, query: hosting.query, star: false, attempts, ms: Date.now() - t0 }; }
function withdraw() { if (LAN && hosting) global.gone(); hosting = null; }
// ---- loopback API for the game page
createServer(async (req, res) => { try { if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); } const u = new URL(req.url, 'http://x'), parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'mb') return await mailbox(req, res, parts, true);
    if (u.pathname === '/lan/list') { const now = Date.now(); const list = [...seen.values()].filter((h) => !h.gone && now - h.lastSeen < 4000).map((h) => ({ id: h.id, name: h.name, ip: h.ip, room: h.room, map: h.map, mapName: h.mapName, mode: h.mode, submode: h.submode, modeLabel: h.modeLabel, quick: !!h.quick, topo: h.topo || 'mesh', players: h.joined, cap: h.peers, stars: h.stars, pingMs: h.pingMs, discoveryMs: h.discoveryMs, self: h.id === ID }));
      return json(res, 200, { lan: LAN, self: { id: ID, name: NAME, ip: LAN ? IP : '127.0.0.1', hosting }, matches: list }); }
    if (u.pathname === '/lan/host' && req.method === 'POST') { const b = JSON.parse(await body(req)); const room = String(b.room || ('r' + randomBytes(3).toString('hex'))).replace(/[^\w-]/g, '').slice(0, 32);
      hosting = { room, map: String(b.map || 'map01').slice(0, 8), mapName: String(b.mapName || '').slice(0, 40), mode: String(b.mode || 'Party Mode').slice(0, 40), submode: String(b.submode || 'Toss-Up Core').slice(0, 40), modeLabel: String(b.modeLabel || '').slice(0, 80), peers: Math.max(2, Math.min(8, +b.peers || 2)), stars: Math.max(0, Math.min(4, +b.stars || 0)), query: await withRelay(String(b.query || '').slice(0, 300)), joined: 1, since: Date.now() };
      announce(); log('hosting', JSON.stringify(hosting)); return json(res, 200, { room, slot: 0, hosting }); }
    if (u.pathname === '/lan/join' && req.method === 'POST') { const b = JSON.parse(await body(req)); const h = seen.get(b.id); if (!h) return json(res, 404, { error: 'match not found' }); const r = await fwd(h, 'POST', '/lan/claim/' + encodeURIComponent(h.room));
      if (r.code !== 200) return json(res, r.code, { error: 'match full or closed' }); const c = JSON.parse(r.s); return json(res, 200, { ...c, room: h.room, map: h.map, owner: h.name }); }
    if (u.pathname === '/lan/quick' && req.method === 'POST') { await body(req); if (!qfBusy) qfBusy = quickFind().finally(() => { qfBusy = null; }); const r = await qfBusy; return json(res, r.error ? 409 : 200, r); }
    if (u.pathname === '/lan/stop' && req.method === 'POST') { withdraw(); return json(res, 200, { ok: true }); }
    json(res, 404, { error: 'not found' }); } catch (e) { json(res, 500, { error: String(e.message || e) }); } }).listen(API, '127.0.0.1', () => log('TOSS UP lobby API on http://127.0.0.1:' + API + (LAN ? '' : ' (loopback only, no LAN)')));
if (LAN) {
  // ---- LAN endpoint: bound to the private interface address only; answers private-range clients only
  createServer(async (req, res) => { try { const ra = (req.socket.remoteAddress || '').replace(/^::ffff:/, ''); if (!isPriv(ra) && ra !== '127.0.0.1') { res.writeHead(403); return res.end(); }
      const u = new URL(req.url, 'http://x'), parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'mb') return await mailbox(req, res, parts, false);
      if (u.pathname === '/lan/ping') return json(res, 200, { id: ID, t: Date.now() });
      if (parts[0] === 'lan' && parts[1] === 'claim' && req.method === 'POST') { const s = claim(decodeURIComponent(parts[2] || '')); if (s === null) return json(res, 409, { error: 'full' }); log('slot', s, 'claimed by', ra); announce(); return json(res, 200, { slot: s, peers: hosting.peers, stars: hosting.stars, query: hosting.query, star: s >= hosting.peers }); }
      json(res, 404, { error: 'not found' }); } catch (e) { json(res, 500, { error: String(e.message || e) }); } }).listen(LPORT, IP, () => log('LAN endpoint on http://' + IP + ':' + LPORT));
  // ---- multicast announce / discover
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('message', (buf, rinfo) => { if (!isPriv(rinfo.address)) return; let m; try { m = JSON.parse(buf.toString()); } catch { return; } if (m.v !== 'tu-lan/1' || !m.id) return; if (m.q) { if (m.id !== ID) announce(); return; } if (!m.room) return;
    const now = Date.now(); const h = seen.get(m.id) || { firstSeen: now, discoveryMs: m.since ? now - m.since : null }; if (m.gone) { const g = seen.get(m.id); if (g && g.room === m.room) g.gone = true; return; } Object.assign(h, m, { lastSeen: now, gone: false }); if (!seen.has(m.id)) log('discovered', m.name, m.room, m.modeLabel, 'after', h.discoveryMs, 'ms'); seen.set(m.id, h); });
  sock.bind(MPORT, process.platform === 'win32' ? IP : GROUP, () => { sock.addMembership(GROUP, IP); sock.setMulticastInterface(IP); sock.setMulticastTTL(1); sock.setMulticastLoopback(true); log('lobby multicast', GROUP + ':' + MPORT, 'on', IP); });
  global.announce = () => { if (!hosting) return; const m = Buffer.from(JSON.stringify({ v: 'tu-lan/1', id: ID, name: NAME, ip: IP, lanPort: LPORT, ...hosting, closed: undefined, topo: /topo=const/.test(hosting.query) ? 'const' : 'mesh', query: undefined })); sock.send(m, MPORT, GROUP); };
  global.query = () => sock.send(Buffer.from(JSON.stringify({ v: 'tu-lan/1', id: ID, q: 1 })), MPORT, GROUP);
  global.gone = () => sock.send(Buffer.from(JSON.stringify({ v: 'tu-lan/1', id: ID, room: hosting.room, gone: 1 })), MPORT, GROUP);
  setInterval(() => announce(), 1000);
  setInterval(() => { for (const h of seen.values()) { if (h.id === ID || Date.now() - h.lastSeen > 4000) continue; const t = process.hrtime.bigint(); fwd(h, 'GET', '/lan/ping').then(() => { h.pingMs = +(Number(process.hrtime.bigint() - t) / 1e6).toFixed(1); }).catch(() => {}); } }, 2000);
} else { global.announce = () => {}; global.query = () => {}; global.gone = () => {}; }
function announce() { global.announce(); }
