// TOSS UP / QUALIA — strict-router helper for the HOST machine (Node, no npm dependencies). Order of attempts:
//   1. IPv6: if this machine has a global IPv6 address, players with IPv6 can reach the relay directly (no NAT; firewall permitting)
//   2. UPnP-IGD: ask the router (SSDP + SOAP AddPortMapping) to forward TCP+UDP <port>
//   3. NAT-PMP (RFC 6886) and 4. PCP (RFC 6887, also opens IPv6 firewall pinholes on routers that support it)
//   5. UDP hole punching with port prediction (Node-to-Node, see punch()) for symmetric NATs
//   6. otherwise: community relay (web/relays.json) — the game falls back automatically.
// It writes web/host-reach.json, which the host's game page puts into the invite (WebTransport URL + certificate hash), and removes
// every mapping it made when you press Ctrl+C. Nothing is changed on the router unless you run it.
//   node nat-host.mjs [--port 443] [--internal-port 443] [--lease 3600] [--gateway 192.168.1.1] [--no-upnp] [--no-pmp] [--no-pcp] [--dry]
import dgram from 'node:dgram'; import http from 'node:http'; import os from 'node:os'; import { randomBytes } from 'node:crypto'; import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url'; import { dirname, join } from 'node:path';
const HERE = dirname(fileURLToPath(import.meta.url));
// ---------------------------------------------------------------- addresses
export function localAddrs() { const v4 = [], v6 = []; for (const [name, L] of Object.entries(os.networkInterfaces())) for (const a of L || []) { if (a.internal) continue;
    if (a.family === 'IPv4' || a.family === 4) v4.push({ name, address: a.address, private: /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a.address) });
    else if (/^[23]/.test(a.address) && !a.address.startsWith('2001:db8')) v6.push({ name, address: a.address, temporary: !!(a.scopeid === 0 && a.address) }); } return { v4, v6 }; }
export function guessGateways() { return [...new Set(localAddrs().v4.filter((a) => a.private).map((a) => a.address.replace(/\.\d+$/, '.1')))]; }
// ---------------------------------------------------------------- UPnP IGD
export async function upnpDiscover({ target = '239.255.255.250', port = 1900, ms = 2500 } = {}) { const s = dgram.createSocket({ type: 'udp4', reuseAddr: true }), found = new Map();
  await new Promise((r) => s.bind(0, r)); s.on('message', (m) => { const t = m.toString(), loc = (t.match(/^location:\s*(.+)$/im) || [])[1]; if (loc) found.set(loc.trim(), t); });
  for (const st of ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:service:WANIPConnection:1', 'urn:schemas-upnp-org:service:WANIPConnection:2'])
    s.send(Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`), port, target);
  await new Promise((r) => setTimeout(r, ms)); s.close(); return [...found.keys()]; }
const httpReq = (url, { method = 'GET', headers = {}, body = null } = {}) => new Promise((res, rej) => { const q = http.request(url, { method, headers, timeout: 4000 }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => res({ status: r.statusCode, body: b })); }); q.on('error', rej); q.on('timeout', () => q.destroy(new Error('timeout'))); if (body) q.write(body); q.end(); });
export async function upnpService(location) { const { body } = await httpReq(location), base = (body.match(/<URLBase>([^<]+)<\/URLBase>/i) || [, location])[1];
  for (const blk of body.split(/<service>/i).slice(1)) { const type = (blk.match(/<serviceType>([^<]+)</i) || [])[1] || '', ctl = (blk.match(/<controlURL>([^<]+)</i) || [])[1];
    if (/WAN(IP|PPP)Connection:\d/.test(type) && ctl) return { type, control: new URL(ctl, base).href }; } throw new Error('no WANIPConnection service'); }
async function soap(svc, action, args) { const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${svc.type}">` +
    Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('') + `</u:${action}></s:Body></s:Envelope>`;
  const r = await httpReq(svc.control, { method: 'POST', body, headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${svc.type}#${action}"`, 'content-length': Buffer.byteLength(body) } });
  if (r.status !== 200) throw new Error(action + ' HTTP ' + r.status + ' ' + ((r.body.match(/<errorDescription>([^<]+)</) || [])[1] || '')); return r.body; }
export async function upnpMap(svc, { ext, int, host, proto, lease, desc = 'TOSS UP relay' }) { await soap(svc, 'AddPortMapping', { NewRemoteHost: '', NewExternalPort: ext, NewProtocol: proto, NewInternalPort: int, NewInternalClient: host, NewEnabled: 1, NewPortMappingDescription: desc, NewLeaseDuration: lease });
  const ip = (await soap(svc, 'GetExternalIPAddress', {})).match(/<NewExternalIPAddress>([^<]*)</)[1]; return { ip, port: ext, proto }; }
export const upnpUnmap = (svc, ext, proto) => soap(svc, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: ext, NewProtocol: proto });
// ---------------------------------------------------------------- NAT-PMP and PCP (both on UDP 5351 of the gateway)
function udpAsk(host, port, msg, ms = 1500, tries = 3) { return new Promise((res) => { const s = dgram.createSocket(host.includes(':') ? 'udp6' : 'udp4'); let n = 0, t;
    const go = () => { if (n++ >= tries) { s.close(); return res(null); } s.send(msg, port, host); t = setTimeout(go, ms * n); }; s.on('message', (m) => { clearTimeout(t); s.close(); res(m); }); s.on('error', () => { clearTimeout(t); try { s.close(); } catch {} res(null); }); s.bind(0, go); }); }
export async function pmpMap(gw, { int, ext, proto, lease, port = 5351 }) { const a = await udpAsk(gw, port, Buffer.from([0, 0])); if (!a || a.length < 12 || a.readUInt16BE(2) !== 0) return { ok: false, err: a ? 'result ' + a.readUInt16BE(2) : 'no answer' };
  const ip = [...a.subarray(8, 12)].join('.'), q = Buffer.alloc(12); q[1] = proto === 'UDP' ? 1 : 2; q.writeUInt16BE(int, 4); q.writeUInt16BE(ext, 6); q.writeUInt32BE(lease, 8);
  const r = await udpAsk(gw, port, q); if (!r || r.length < 16) return { ok: false, err: 'no answer to map' }; const rc = r.readUInt16BE(2); return rc ? { ok: false, err: 'result ' + rc } : { ok: true, ip, port: r.readUInt16BE(10), lease: r.readUInt32BE(12), proto }; }
const v4mapped = (ip) => { const b = Buffer.alloc(16); b[10] = b[11] = 0xff; ip.split('.').forEach((x, i) => (b[12 + i] = +x)); return b; };
export async function pcpMap(gw, { int, ext, proto, lease, client, port = 5351, nonce = randomBytes(12) }) { const q = Buffer.alloc(60); q[0] = 2; q[1] = 1; q.writeUInt32BE(lease, 4); v4mapped(client).copy(q, 8);
  nonce.copy(q, 24); q[36] = proto === 'UDP' ? 17 : 6; q.writeUInt16BE(int, 40); q.writeUInt16BE(ext, 42); const r = await udpAsk(gw, port, q);
  if (!r || r.length < 60) return { ok: false, err: 'no answer' }; if (r[3]) return { ok: false, err: 'result ' + r[3] }; if (!r.subarray(24, 36).equals(nonce)) return { ok: false, err: 'nonce mismatch' };
  return { ok: true, ip: [...r.subarray(56, 60)].join('.'), port: r.readUInt16BE(42), lease: r.readUInt32BE(4), proto, nonce }; }
// ---------------------------------------------------------------- STUN (RFC 5389 binding) + hole punching with port prediction
export function stunAsk(sock, host, port, ms = 1500) { return new Promise((res) => { const tid = randomBytes(12), q = Buffer.concat([Buffer.from([0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42]), tid]);
    const on = (m, ri) => { if (m.length < 20 || !m.subarray(8, 20).equals(tid)) return; sock.off('message', on); clearTimeout(t); let o = 20;
      while (o + 4 <= m.length) { const ty = m.readUInt16BE(o), len = m.readUInt16BE(o + 2), v = m.subarray(o + 4, o + 4 + len); if ((ty === 0x20 || ty === 1) && v[1] === 1) { const p = v.readUInt16BE(2) ^ (ty === 0x20 ? 0x2112 : 0), ip = [...v.subarray(4, 8)].map((x, i) => x ^ (ty === 0x20 ? [0x21, 0x12, 0xa4, 0x42][i] : 0)).join('.'); return res({ ip, port: p, from: ri.address + ':' + ri.port }); } o += 4 + len + ((4 - (len % 4)) % 4); } res(null); };
    sock.on('message', on); const t = setTimeout(() => { sock.off('message', on); res(null); }, ms); sock.send(q, port, host); }); }
// classify the NAT from two or more STUN answers on ONE socket: same mapped port = endpoint-independent (easy); different = symmetric, delta = step
export async function natProfile(sock, servers) { const m = []; for (const s of servers) { const [h, p] = s.split(':'); const r = await stunAsk(sock, h, +p); if (r) m.push(r); }
  if (m.length < 2) return { type: m.length ? 'unknown (one STUN answer)' : 'no STUN answer', mapped: m };
  const ports = m.map((x) => x.port), deltas = ports.slice(1).map((p, i) => p - ports[i]), same = deltas.every((d) => d === 0), delta = same ? 0 : deltas[deltas.length - 1];
  return { type: same ? 'endpoint-independent mapping (cone)' : 'endpoint-dependent mapping (symmetric)', mapped: m, ip: m[0].ip, lastPort: ports[ports.length - 1], delta, predictable: same || deltas.every((d) => d === deltas[0]) }; }
// punch: both sides know each other's profile (exchanged through rendezvous). Each side sends small probes to the peer's predicted ports
// lastPort + delta*k (k = 1..spread) and, for cone NATs, to lastPort itself. The first probe that arrives opens the path; reply on it.
export function punch(sock, me, peer, { spread = 24, ms = 6000, every = 60, token = 'tu-punch' } = {}) { return new Promise((res) => { const t0 = Date.now(), cands = new Set();
    const add = (p) => { if (p > 0 && p < 65536) cands.add(p); }; if (peer.delta) { for (let k = 1; k <= spread; k++) add(peer.lastPort + peer.delta * k); } else add(peer.lastPort); // symmetric peer: only predicted ports, in allocation order, so both sides' k-th new mappings face each other
    let done = false, sent = 0; const on = (m, ri) => { const s = m.toString(); if (!s.startsWith(token)) return; if (s.endsWith(':ack') || s.endsWith(':probe')) { if (s.endsWith(':probe')) { sock.send(Buffer.from(token + ':ack'), ri.port, ri.address); sent++; }
        if (!done) { done = true; clearInterval(iv); clearTimeout(to); sock.off('message', on); res({ ok: true, ms: Date.now() - t0, path: ri.address + ':' + ri.port, probesSent: sent, candidates: cands.size }); } } };
    sock.on('message', on); const iv = setInterval(() => { for (const p of cands) { sock.send(Buffer.from(token + ':probe'), p, peer.ip); sent++; } }, every);
    const to = setTimeout(() => { if (!done) { done = true; clearInterval(iv); sock.off('message', on); res({ ok: false, ms: Date.now() - t0, probesSent: sent, candidates: cands.size }); } }, ms); }); }
// ---------------------------------------------------------------- CLI
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; }, has = (k) => process.argv.includes('--' + k);
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) { const PORT = +arg('port', 443), INT = +arg('internal-port', PORT), LEASE = +arg('lease', 3600), A = localAddrs(), lan = (A.v4.find((a) => a.private) || A.v4[0] || {}).address;
  const rep = { date: new Date().toISOString(), lan, ipv6: A.v6.map((a) => a.address), attempts: [], reachable: [] }, undo = [];
  if (A.v6.length) rep.reachable.push({ via: 'ipv6', url: `https://[${A.v6[0].address}]:${INT}/tu/wt`, note: 'direct if the router firewall allows inbound IPv6 (PCP below may open it)' });
  const gws = arg('gateway') ? [arg('gateway')] : guessGateways();
  if (!has('no-upnp') && !has('dry')) { try { const locs = await upnpDiscover({ target: arg('ssdp-target', '239.255.255.250'), port: +arg('ssdp-port', 1900) }); if (!locs.length) throw new Error('no UPnP router answered');
      const svc = await upnpService(locs[0]); for (const proto of ['TCP', 'UDP']) { const m = await upnpMap(svc, { ext: PORT, int: INT, host: lan, proto, lease: LEASE }); undo.push(() => upnpUnmap(svc, PORT, proto)); rep.attempts.push({ via: 'upnp', ok: true, ...m }); }
      rep.reachable.push({ via: 'upnp', url: `https://${rep.attempts.at(-1).ip}:${PORT}/tu/wt` }); } catch (e) { rep.attempts.push({ via: 'upnp', ok: false, err: e.message }); } }
  if (!rep.reachable.some((r) => r.via === 'upnp') && !has('no-pmp') && !has('dry')) for (const gw of gws) { const out = []; for (const proto of ['TCP', 'UDP']) out.push(await pmpMap(gw, { int: INT, ext: PORT, proto, lease: LEASE, port: +arg('pmp-port', 5351) }));
      rep.attempts.push({ via: 'nat-pmp', gw, results: out }); if (out.every((x) => x.ok)) { for (const x of out) undo.push(() => pmpMap(gw, { int: INT, ext: 0, proto: x.proto, lease: 0, port: +arg('pmp-port', 5351) })); rep.reachable.push({ via: 'nat-pmp', url: `https://${out[1].ip}:${out[1].port}/tu/wt` }); break; } }
  if (!rep.reachable.some((r) => r.via === 'upnp' || r.via === 'nat-pmp') && !has('no-pcp') && !has('dry')) for (const gw of gws) { const out = []; for (const proto of ['TCP', 'UDP']) out.push(await pcpMap(gw, { int: INT, ext: PORT, proto, lease: LEASE, client: lan, port: +arg('pmp-port', 5351) }));
      rep.attempts.push({ via: 'pcp', gw, results: out.map(({ nonce, ...x }) => x) }); if (out.every((x) => x.ok)) { for (const x of out) undo.push(() => pcpMap(gw, { int: INT, ext: 0, proto: x.proto, lease: 0, client: lan, port: +arg('pmp-port', 5351), nonce: x.nonce })); rep.reachable.push({ via: 'pcp', url: `https://${out[1].ip}:${out[1].port}/tu/wt` }); break; } }
  if (!rep.reachable.length) rep.reachable.push({ via: 'community-relay', note: 'router refused or does not support mapping: players will use a community relay from web/relays.json' });
  // the local relay's certificate hash lets remote browsers open WebTransport to the mapped address without a trusted certificate
  rep.relay = await new Promise((res) => { import('node:https').then((h) => { const q = h.get(`https://127.0.0.1:${INT}/tu/info`, { rejectUnauthorized: false, timeout: 2000 }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => { try { const j = JSON.parse(b); res({ certSha256: j.certSha256, wt: j.wt, v: j.v }); } catch { res(null); } }); }); q.on('error', () => res(null)); q.on('timeout', () => { q.destroy(); res(null); }); }); });
  if (!rep.relay) rep.note = 'relay443.mjs is not running on port ' + INT + ' yet: start it first so the invite can carry its certificate hash';
  const out = arg('out', join(HERE, 'web', 'host-reach.json')); if (!has('dry')) writeFileSync(out, JSON.stringify(rep, null, 1)); console.log(JSON.stringify(rep, null, 1));
  if (undo.length) { console.log('mappings stay open while this runs; Ctrl+C removes them'); const bye = async () => { for (const u of undo) { try { await u(); } catch {} } console.log('mappings removed'); process.exit(0); }; process.on('SIGINT', bye); process.on('SIGTERM', bye); setInterval(() => {}, 1 << 30); } }
