// TOSS UP / QUALIA — BitTorrent-DHT rendezvous helper (Node only; browsers cannot speak UDP). No npm dependencies.
// The host announces its relay port under the room's info-hash (a hash of the invite's room secret, so nobody can find the room
// without the invite); a joiner looks the info-hash up and gets the host's public IP:port candidates. Mainline DHT (BEP 5).
//   node rv-dht.mjs announce <TU3 invite> [--port 443]   (re-announces every 15 min until Ctrl+C)
//   node rv-dht.mjs find <TU3 invite>                    (prints the peers found as JSON)
//   node rv-dht.mjs serve [--api 8797]                   (loopback HTTP for the game page: GET /dht/find?ih=<40 hex>)
// options: --bootstrap host:port,...  (default: the public routers below)   --timeout 15  (seconds per lookup)
import dgram from 'node:dgram'; import { randomBytes } from 'node:crypto'; import { lookup as dnsLookup } from 'node:dns/promises'; import http from 'node:http';
import { pathToFileURL, fileURLToPath } from 'node:url'; import { dirname, join } from 'node:path';
const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BOOTSTRAP = ['router.bittorrent.com:6881', 'dht.transmissionbt.com:6881', 'router.utorrent.com:6881', 'dht.libtorrent.org:25401'];
// ---- bencode
export function benc(v) { if (Buffer.isBuffer(v) || v instanceof Uint8Array) { const b = Buffer.from(v); return Buffer.concat([Buffer.from(b.length + ':'), b]); }
  if (typeof v === 'string') return benc(Buffer.from(v)); if (typeof v === 'number') return Buffer.from('i' + Math.trunc(v) + 'e');
  if (Array.isArray(v)) return Buffer.concat([Buffer.from('l'), ...v.map(benc), Buffer.from('e')]);
  const ks = Object.keys(v).filter((k) => v[k] !== undefined).sort(); return Buffer.concat([Buffer.from('d'), ...ks.flatMap((k) => [benc(k), benc(v[k])]), Buffer.from('e')]); }
export function bdec(buf) { let i = 0; const rd = () => { const c = buf[i];
    if (c === 0x69) { const e = buf.indexOf(0x65, i); const n = +buf.toString('latin1', i + 1, e); i = e + 1; return n; }
    if (c === 0x6c) { i++; const a = []; while (buf[i] !== 0x65) a.push(rd()); i++; return a; }
    if (c === 0x64) { i++; const o = {}; while (buf[i] !== 0x65) { const k = rd().toString('latin1'); o[k] = rd(); } i++; return o; }
    const col = buf.indexOf(0x3a, i), n = +buf.toString('latin1', i, col); if (!(n >= 0) || col < 0) throw new Error('bad bencode'); const s = buf.subarray(col + 1, col + 1 + n); i = col + 1 + n; return s; };
  return rd(); }
const xor = (a, b) => { const o = Buffer.alloc(20); for (let i = 0; i < 20; i++) o[i] = a[i] ^ b[i]; return o; };
const cmpD = (t) => (x, y) => Buffer.compare(xor(x.id, t), xor(y.id, t));
const peers6 = (vals) => (vals || []).filter((v) => v.length === 6).map((v) => v[0] + '.' + v[1] + '.' + v[2] + '.' + v[3] + ':' + v.readUInt16BE(4));
const nodes26 = (b) => { const o = []; if (!b) return o; for (let i = 0; i + 26 <= b.length; i += 26) o.push({ id: b.subarray(i, i + 20), host: b[i + 20] + '.' + b[i + 21] + '.' + b[i + 22] + '.' + b[i + 23], port: b.readUInt16BE(i + 24) }); return o.filter((n) => n.port > 0); };
// ---- a minimal KRPC client (answers ping/find_node/get_peers politely with an empty node list so it never stores anything)
export class Dht {
  constructor(o = {}) { this.o = o; this.id = o.id || randomBytes(20); this.sock = dgram.createSocket('udp4'); this.pend = new Map(); this.tid = 0; this.st = { q: 0, r: 0, e: 0, timeouts: 0, rxBytes: 0, txBytes: 0 };
    this.sock.on('message', (m, ri) => this.onMsg(m, ri)); this.sock.on('error', (e) => { this.err = e.message; }); }
  bind(port = 0) { return new Promise((r) => this.sock.bind(port, this.o.host, r)); }
  onMsg(m, ri) { this.st.rxBytes += m.length; let d; try { d = bdec(m); } catch { return; } const y = d.y && d.y.toString(), t = d.t && d.t.toString('hex');
    if (y === 'r' || y === 'e') { const p = this.pend.get(t); if (!p) return; this.pend.delete(t); clearTimeout(p.to); y === 'r' ? (this.st.r++, p.res({ r: d.r, from: ri, ms: Date.now() - p.t0 })) : (this.st.e++, p.res({ e: d.e, from: ri, ms: Date.now() - p.t0 })); return; }
    if (y === 'q') { const q = d.q.toString(), r = { id: this.id }; if (q === 'get_peers') { r.token = randomBytes(4); r.nodes = Buffer.alloc(0); } if (q === 'find_node') r.nodes = Buffer.alloc(0);
      if (['ping', 'find_node', 'get_peers'].includes(q)) this.send({ t: d.t, y: 'r', r }, ri.address, ri.port); } }
  send(o, host, port) { const b = benc(o); this.st.txBytes += b.length; this.sock.send(b, port, host); }
  query(host, port, q, a, ms = 2000) { const tb = Buffer.alloc(2); tb.writeUInt16BE(this.tid = (this.tid + 1) & 0xffff); const t = tb.toString('hex'); this.st.q++;
    return new Promise((res) => { const p = { res, t0: Date.now(), to: setTimeout(() => { this.pend.delete(t); this.st.timeouts++; res(null); }, ms) }; this.pend.set(t, p); this.send({ t: tb, y: 'q', q, a: { id: this.id, ...a } }, host, port); }); }
  async bootstrapNodes(list) { const o = []; for (const hp of list) { const i = hp.lastIndexOf(':'); try { const a = await dnsLookup(hp.slice(0, i), { family: 4 }); o.push({ host: a.address, port: +hp.slice(i + 1), id: null, name: hp }); } catch (e) { o.push({ name: hp, dnsError: e.code }); } } return o; }
  // iterative get_peers (alpha 8, K 8): returns peers + the closest responding nodes with their announce tokens
  async lookup(ih, { bootstrap = DEFAULT_BOOTSTRAP, maxQueries = 120, timeoutS = 15 } = {}) { const t0 = Date.now(), seen = new Set(), peers = new Set(), resp = [], boot = await this.bootstrapNodes(bootstrap);
    const bootInfo = []; let cand = boot.filter((b) => b.host).map((b) => ({ ...b, boot: true }));
    while (cand.length && this.st.q < maxQueries && Date.now() - t0 < timeoutS * 1000) { const batch = cand.splice(0, 8); await Promise.all(batch.map(async (n) => { const k = n.host + ':' + n.port; if (seen.has(k)) return; seen.add(k);
        const r = await this.query(n.host, n.port, 'get_peers', { info_hash: ih }); if (n.boot) bootInfo.push({ name: n.name, addr: k, ok: !!(r && r.r), ms: r ? r.ms : null });
        if (!r || !r.r) return; const id = r.r.id; resp.push({ id, host: n.host, port: n.port, token: r.r.token, ms: r.ms }); for (const p of peers6(r.r.values)) peers.add(p);
        for (const x of nodes26(r.r.nodes)) if (!seen.has(x.host + ':' + x.port)) cand.push(x); }));
      cand.sort(cmpD(ih)); const best = resp.slice().sort(cmpD(ih)).slice(0, 8); if (best.length >= 8 && cand.length && Buffer.compare(xor(cand[0].id, ih), xor(best[7].id, ih)) > 0) break; cand = cand.slice(0, 32); }
    resp.sort(cmpD(ih)); return { peers: [...peers], closest: resp.slice(0, 8), responded: resp.length, queried: seen.size, ms: Date.now() - t0, bootstrap: bootInfo }; }
  async announce(ih, port, opt) { const L = await this.lookup(ih, opt); let ok = 0; await Promise.all(L.closest.filter((n) => n.token).map(async (n) => { const r = await this.query(n.host, n.port, 'announce_peer', { info_hash: ih, port, token: n.token, implied_port: 0 }); if (r && r.r) ok++; })); return { ...L, announcedTo: ok }; }
  close() { for (const p of this.pend.values()) clearTimeout(p.to); try { this.sock.close(); } catch {} } }
// ---- CLI
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
async function ihOf(code) { const R = await import(pathToFileURL(join(HERE, 'web', 'rendezvous.js')).href); const inv = await R.readInvite(code); return Buffer.from((await R.deriveRoom(inv.s)).infoHash); }
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) { const cmd = process.argv[2], boot = arg('bootstrap') ? arg('bootstrap').split(',') : DEFAULT_BOOTSTRAP, timeoutS = +arg('timeout', 15);
  const d = new Dht(); await d.bind(+arg('dhtport', 0));
  if (cmd === 'find') { const r = await d.lookup(await ihOf(process.argv[3]), { bootstrap: boot, timeoutS }); console.log(JSON.stringify({ peers: r.peers, responded: r.responded, ms: r.ms, bootstrap: r.bootstrap })); d.close(); }
  else if (cmd === 'announce') { const ih = await ihOf(process.argv[3]), port = +arg('port', 443); const go = async () => { const r = await d.announce(ih, port, { bootstrap: boot, timeoutS }); console.log(new Date().toLocaleTimeString(), 'announced port', port, 'to', r.announcedTo, 'DHT nodes (' + r.responded + ' answered)'); }; await go(); setInterval(go, 15 * 60 * 1000); }
  else if (cmd === 'serve') { http.createServer(async (q, s) => { const u = new URL(q.url, 'http://x'); s.setHeader('access-control-allow-origin', '*'); if (u.pathname !== '/dht/find' || !/^[0-9a-f]{40}$/.test(u.searchParams.get('ih') || '')) { s.writeHead(404); return s.end(); }
      const r = await d.lookup(Buffer.from(u.searchParams.get('ih'), 'hex'), { bootstrap: boot, timeoutS: 10 }); s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify({ peers: r.peers, ms: r.ms, responded: r.responded })); }).listen(+arg('api', 8797), '127.0.0.1', () => console.log('DHT lookup API on http://127.0.0.1:' + arg('api', 8797) + '/dht/find?ih=<hex>')); }
  else { console.log('usage: node rv-dht.mjs announce|find <TU3 invite> [--port 443] | serve [--api 8797]'); d.close(); } }
