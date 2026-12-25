// TOSS UP / QUALIA — port-443 relay (serverless-friendly: any player, LAN host or community volunteer can run it).
// Carries the same tiny input packets as WebRTC, over traffic that looks like ordinary HTTPS:
//   * WSS (WebSocket over TLS over TCP 443): built in, NO npm dependencies.
//   * WebTransport (HTTP/3 datagrams over QUIC over UDP 443): optional, needs @fails-components/webtransport (+ its prebuilt
//     libquiche binary) in ../../wt-optional/node_modules; if missing the relay logs it and runs WSS only.
// Inputs-only by construction: a datagram is forwarded only if it decodes as a tu-net packet (mesh/up/bundle/ping/pong, <= 600 B);
// a control message only if it is one of hello/nb/start/ready/go/bye (<= 4 KB JSON). Everything else is dropped and counted.
// Community mode (--community): per-connection rate limits, per-IP connection caps, room caps, join timeout, logs without room
// names or IPs, and it prints the relays.json entry to submit. Options: --max-rooms 200 --max-conns 400 --per-ip 6 --pps 120 --bps 8192
//   --operator text --region text --contact url --public-host relay.example.org (the DNS name players will use)
// usage: node relay443.mjs [--port 443] [--host 0.0.0.0] [--name text] [--no-wt] [--cert f --key f] [--ips 127.0.0.1,192.168.1.5]
// Ports below 1024 need root on Linux/macOS (Windows allows 443 for normal users). The certificate is generated at start
// (ECDSA P-256, 13 days, no openssl needed). Browsers reach WebTransport by its SHA-256 hash (no trust prompt); WSS needs a
// trusted certificate (a real domain + Let's Encrypt for community relays, or the player accepts it once at https://host:port/).
import https from 'node:https'; import { createHash, randomBytes } from 'node:crypto'; import { readFileSync, existsSync } from 'node:fs'; import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url'; import { dirname, join } from 'node:path'; import { makeCert } from './certgen.mjs';
const HERE = dirname(fileURLToPath(import.meta.url)), arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d; };
const PORT = +arg('port', 443), HOST = arg('host', '0.0.0.0'), NAME = arg('name', os.hostname()).slice(0, 40), V = 'tu-relay/1';
const { decAny } = await import(pathToFileURL(join(HERE, '..', 'web', 'net.js')).href);
const ips = (arg('ips', '') || ['127.0.0.1', ...Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address)].join(',')).split(',').filter(Boolean);
const C = arg('cert') ? { cert: readFileSync(arg('cert'), 'utf8'), key: readFileSync(arg('key'), 'utf8'), sha256: createHash('sha256').update(Buffer.from(readFileSync(arg('cert'), 'utf8').replace(/-----[^-]+-----|\s/g, ''), 'base64')).digest('hex') } : makeCert({ ips, dns: ['localhost', os.hostname()] });
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);
const CTL_OK = new Set(['hello', 'nb', 'start', 'ready', 'go', 'bye', 'drop', 'dropsus', 'dropinp']), TYPES = { 1: 'mesh', 3: 'up', 4: 'bundle', 5: 'ping', 6: 'pong' };
const rooms = new Map(), S = { t0: Date.now(), conns: 0, dropped: { badType: 0, tooBig: 0, badCtl: 0, noRoute: 0, rate: 0 }, refused: { rooms: 0, conns: 0, perIp: 0, joinTimeout: 0 }, g: {}, ctl: {}, perConn: [] };
const COMM = process.argv.includes('--community'), LIM = COMM ? { maxRooms: +arg('max-rooms', 200), maxConns: +arg('max-conns', 400), perIp: +arg('per-ip', 6), pps: +arg('pps', 120), bps: +arg('bps', 8192), joinMs: 10000 } : { maxRooms: 1e9, maxConns: 1e9, perIp: 1e9, pps: 1e9, bps: 1e12, joinMs: 0 };
const META = { operator: arg('operator', null), region: arg('region', null), contact: arg('contact', null), publicHost: arg('public-host', null) }, live = new Set(), perIp = new Map();
// token bucket per connection (inputs are ~4 packets/s and ~0.5 KB/s per player, so the community defaults leave 30x headroom)
function allow(c, n) { if (!COMM) return true; const t = Date.now(), b = c.bucket || (c.bucket = { p: LIM.pps, b: LIM.bps, t }); const dt = (t - b.t) / 1000; b.t = t; b.p = Math.min(LIM.pps, b.p + dt * LIM.pps); b.b = Math.min(LIM.bps, b.b + dt * LIM.bps);
  if (b.p < 1 || b.b < n) { S.dropped.rate++; return false; } b.p -= 1; b.b -= n; return true; }
function admit(c, ip) { if (live.size >= LIM.maxConns) { S.refused.conns++; return false; } if (ip) { const n = perIp.get(ip) || 0; if (n >= LIM.perIp) { S.refused.perIp++; return false; } perIp.set(ip, n + 1); c.ip = ip; }
  live.add(c); if (LIM.joinMs) c.jt = setTimeout(() => { if (!c.room) { S.refused.joinTimeout++; c.close('join timeout'); } }, LIM.joinMs); return true; }
function gone(c) { if (!live.delete(c)) return; clearTimeout(c.jt); if (c.ip) { const n = (perIp.get(c.ip) || 1) - 1; n ? perIp.set(c.ip, n) : perIp.delete(c.ip); } }
const rlog = (...a) => log(...(COMM ? a.map((x, i) => (i === 2 ? '#' + createHash('sha256').update(String(x)).digest('hex').slice(0, 6) : x)) : a));
// ---- room logic (transport-neutral). A conn: { kind, room, slot, sendFrame(type, a, payload, preferDatagram), st }
function joinRoom(c, j) { const room = String(j.room || '').replace(/[^\w-]/g, '').slice(0, 40), slot = j.slot | 0; if (!room || slot < 0 || slot > 15) return false;
  if (!rooms.has(room)) { if (rooms.size >= LIM.maxRooms) { S.refused.rooms++; return false; } rooms.set(room, new Map()); } const R = rooms.get(room); const old = R.get(slot); if (old && old !== c) old.close('replaced');
  c.room = room; c.slot = slot; R.set(slot, c); c.sendFrame(4, 0, Buffer.from(JSON.stringify({ v: V, name: NAME, slots: [...R.keys()], wt: !!WT })));
  for (const [s, o] of R) if (o !== c) { o.sendFrame(2, slot, Buffer.from([1])); } rlog('join', c.kind, room, 'slot', slot, 'peers', R.size); clearTimeout(c.jt); return true; }
function leave(c) { const R = c.room && rooms.get(c.room); if (!R || R.get(c.slot) !== c) return; R.delete(c.slot); for (const o of R.values()) o.sendFrame(2, c.slot, Buffer.from([0])); if (!R.size) rooms.delete(c.room); rlog('leave', c.kind, c.room, 'slot', c.slot); }
function onFrame(c, type, a, p, viaDatagram) { const st = c.st; st.rxMsgs++; st.rxPayload += p.length; if (!allow(c, p.length + 2)) return;
  if (type === 3) { if (c.room) return; try { if (!joinRoom(c, JSON.parse(p.toString()))) c.close('bad join'); } catch { c.close('bad join'); } return; }
  if (!c.room) return; const R = rooms.get(c.room), to = R && R.get(a); if (!to) { S.dropped.noRoute++; return; }
  if (type === 0) { if (p.length > 600) { S.dropped.tooBig++; return; } let q; try { q = decAny(new Uint8Array(p)); } catch { S.dropped.badType++; return; }
    const k = TYPES[q.t] || 'other'; const b = S.g[k] || (S.g[k] = { n: 0, bytes: 0 }); b.n++; b.bytes += p.length; to.sendFrame(0, c.slot, p, true); return; }
  if (type === 1) { if (p.length > 4096) { S.dropped.tooBig++; return; } let m; try { m = JSON.parse(p.toString()); } catch { S.dropped.badCtl++; return; } if (!CTL_OK.has(m.k)) { S.dropped.badCtl++; return; }
    const b = S.ctl[m.k] || (S.ctl[m.k] = { n: 0, bytes: 0 }); b.n++; b.bytes += p.length; to.sendFrame(1, c.slot, p); return; }
  S.dropped.badType++; }
const newStats = (kind) => { const st = { kind, t0: Date.now(), rxMsgs: 0, rxPayload: 0, txMsgs: 0, txPayload: 0, rawRx: 0, rawTx: 0, dgramTx: 0, dgramRx: 0 }; S.perConn.push(st); S.conns++; return st; };
// ---- WSS (RFC 6455) on HTTPS, no dependencies
const raws = new Map(); const srv = https.createServer({ cert: C.cert, key: C.key, minVersion: 'TLSv1.3' }, (req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-private-network': 'true', 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (req.url === '/tu/info') { res.writeHead(200, cors); return res.end(JSON.stringify({ v: V, name: NAME, port: PORT, wt: !!WT, wtError: WT_ERR, certSha256: C.sha256, spkiSha256: C.spki || null, notAfter: C.notAfter, rooms: rooms.size, community: COMM, limits: COMM ? LIM : null, ...(COMM ? META : {}) })); }
  if (req.url === '/tu/stats') { res.writeHead(200, cors); return res.end(JSON.stringify(stats())); }
  res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>TOSS UP relay ' + V + ' is running. Certificate accepted for this browser; you can close this tab.</p>'); });
srv.on('connection', (s) => { raws.set(s.remotePort, s); s.on('close', () => raws.delete(s.remotePort)); });
srv.on('upgrade', (req, sock, head) => { if (!req.url.startsWith('/tu/ws') || (req.headers.upgrade || '').toLowerCase() !== 'websocket') return sock.destroy();
  const acc = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n'); sock.setNoDelay(true);
  const raw = raws.get(sock.remotePort), st = newStats('wss'); let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  const c = { kind: 'wss', st, close: (why) => { try { sock.end(Buffer.from([0x88, 0])); } catch {} sock.destroy(); },
    sendFrame: (type, a, p) => { const body = Buffer.concat([Buffer.from([type, a]), p]); const h = body.length < 126 ? Buffer.from([0x82, body.length]) : Buffer.from([0x82, 126, body.length >> 8, body.length & 255]);
      st.txMsgs++; st.txPayload += p.length; sock.write(Buffer.concat([h, body])); } };
  const rawRx0 = raw ? raw.bytesRead : 0, rawTx0 = raw ? raw.bytesWritten : 0; st.raw = () => raw ? { rx: raw.bytesRead - rawRx0, tx: raw.bytesWritten - rawTx0 } : null;
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= 2) { const op = buf[0] & 15, masked = buf[1] & 128; let n = buf[1] & 127, o = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); o = 4; } else if (n === 127) { c.close('too big'); return; }
      const mk = masked ? buf.subarray(o, o + 4) : null; o += masked ? 4 : 0; if (buf.length < o + n) return; const p = Buffer.from(buf.subarray(o, o + n)); buf = buf.subarray(o + n);
      if (mk) for (let i = 0; i < p.length; i++) p[i] ^= mk[i & 3];
      if (op === 8) { c.close('bye'); return; } if (op === 9) { sock.write(Buffer.concat([Buffer.from([0x8a, p.length]), p])); continue; } if (op !== 2 || p.length < 2) continue;
      onFrame(c, p[0], p[1], p.subarray(2), false); } });
  if (!admit(c, sock.remoteAddress)) { c.close('busy'); return; }
  sock.on('close', () => { leave(c); gone(c); }); sock.on('error', () => {}); });
// --ipv6: listen dual-stack ('::' accepts IPv4 and IPv6) so players with IPv6 reach this relay without any NAT in the way
if (process.argv.includes('--ipv6') && !arg('host')) srv.once('error', (e) => { if (e.code === 'EAFNOSUPPORT' || e.code === 'EADDRNOTAVAIL') { log('no IPv6 here, IPv4 only'); srv.listen(PORT, '0.0.0.0'); } });
srv.listen(PORT, process.argv.includes('--ipv6') && !arg('host') ? '::' : HOST, () => log(`TOSS UP relay ${V} "${NAME}" WSS on https://${srv.address().address}:${PORT}/tu/ws  cert sha256 ${C.sha256} (valid to ${C.notAfter})`));
// ---- WebTransport (optional dependency, isolated behind this feature check)
let WT = null, WT_ERR = null;
if (!process.argv.includes('--no-wt')) { try { const mod = await import(pathToFileURL(join(HERE, '..', '..', 'wt-optional', 'node_modules', '@fails-components', 'webtransport', 'lib', 'index.node.js')).href);
    WT = new mod.Http3Server({ port: PORT, host: HOST, secret: randomBytes(16).toString('hex'), cert: C.cert, privKey: C.key, defaultDatagramsReadableMode: 'bytes' }); WT.startServer(); await WT.ready;
    log('WebTransport (HTTP/3, UDP) on https://' + HOST + ':' + PORT + '/tu/wt'); wtLoop(WT.sessionStream('/tu/wt')); } catch (e) { WT = null; WT_ERR = String(e.message || e).slice(0, 200); log('WebTransport unavailable, WSS only:', WT_ERR); } }
async function wtLoop(stream) { const rd = stream.getReader(); while (true) { const { done, value: sess } = await rd.read(); if (done) return; wtSession(sess).catch((e) => log('wt session error', e.message)); } }
async function wtSession(sess) { await sess.ready; const st = newStats('wt'); const dw = sess.datagrams.writable.getWriter(); let sw = null, closed = false;
  const c = { kind: 'wt', st, close: () => { closed = true; try { sess.close(); } catch {} },
    sendFrame: (type, a, p, preferDgram) => { const body = Buffer.concat([Buffer.from([type, a]), p]); st.txMsgs++; st.txPayload += p.length;
      if (preferDgram && type === 0) { st.dgramTx++; dw.write(new Uint8Array(body)).catch(() => {}); return; } if (!sw) return; const f = Buffer.concat([Buffer.from([body.length >> 8, body.length & 255]), body]); sw.write(new Uint8Array(f)).catch(() => {}); } };
  if (!admit(c, null)) { c.close('busy'); return; }
  sess.closed.then(() => { closed = true; leave(c); gone(c); }).catch(() => { closed = true; leave(c); gone(c); });
  (async () => { const r = sess.datagrams.readable.getReader(); while (!closed) { const { done, value } = await r.read(); if (done) break; const b = Buffer.from(value); if (b.length >= 2) { st.dgramRx++; onFrame(c, b[0], b[1], b.subarray(2), true); } } })().catch(() => {});
  const bi = sess.incomingBidirectionalStreams.getReader(); const { value: bs } = await bi.read(); if (!bs) return; sw = bs.writable.getWriter(); const rr = bs.readable.getReader(); let buf = Buffer.alloc(0);
  while (!closed) { const { done, value } = await rr.read(); if (done) break; buf = Buffer.concat([buf, Buffer.from(value)]); while (buf.length >= 2) { const n = buf.readUInt16BE(0); if (buf.length < 2 + n) break; const f = buf.subarray(2, 2 + n); buf = buf.subarray(2 + n); if (f.length >= 2) onFrame(c, f[0], f[1], f.subarray(2), false); } }
  leave(c); }
function stats() { return { v: V, name: NAME, community: COMM, refused: S.refused, live: live.size, upS: (Date.now() - S.t0) / 1000, rooms: COMM ? rooms.size : [...rooms].map(([k, R]) => ({ room: k, slots: [...R.keys()] })), dropped: S.dropped, gByType: S.g, ctlByKind: S.ctl,
  conns: S.perConn.map((s) => ({ kind: s.kind, secs: +((Date.now() - s.t0) / 1000).toFixed(1), rxMsgs: s.rxMsgs, rxPayload: s.rxPayload, txMsgs: s.txMsgs, txPayload: s.txPayload, dgramTx: s.dgramTx, dgramRx: s.dgramRx, tlsBytes: s.raw ? s.raw() : null })) }; }
if (COMM) srv.on('listening', () => { const h = META.publicHost || 'YOUR.DNS.NAME'; log('community relay entry for relays.json (send it as a pull request to the game repo):\n' + JSON.stringify({ name: NAME, operator: META.operator, region: META.region, wss: 'wss://' + h + (PORT === 443 ? '' : ':' + PORT) + '/tu/ws', wt: WT ? 'https://' + h + (PORT === 443 ? '' : ':' + PORT) + '/tu/wt' : null, wtCert: null, maxRooms: LIM.maxRooms, contact: META.contact })); });
process.on('SIGINT', () => process.exit(0)); process.on('SIGTERM', () => process.exit(0));
