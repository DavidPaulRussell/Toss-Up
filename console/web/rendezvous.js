// TOSS UP / QUALIA — internet rendezvous (tu-rv/1). Finds the other players of a room with NO server of our own:
// the same small, end-to-end-encrypted signaling envelopes are sent over several independent public networks at once and
// the first copy to arrive wins (duplicates are dropped by message id):
//   * WebTorrent trackers (WebSocket JSON; the tracker forwards "offers"/"answers" between peers of one info-hash)
//   * Nostr relays (ephemeral event kind 25391 — relays forward but never store; BIP340-signed with a throwaway key)
//   * MQTT brokers over WebSocket (QoS 0, not retained, clean session; one topic per room)
//   * the BitTorrent DHT (Node only, see rv-dht.mjs: the host announces its relay port, joiners look it up)
//   * the invite code itself (TU3.…) carries relays/hints, and the old copy-paste TU1 codes still work as the last fallback.
// Privacy: the room id, topic, tag and info-hash are hashes of a 128-bit random room secret that only travels inside the
// invite code; every envelope is AES-256-GCM sealed with a key derived from that secret, so public servers see only
// random-looking bytes and nobody without the invite can read or forge signaling. No accounts, nothing retained.
export const RV_VERSION = "tu-rv/1", NOSTR_KIND = 25391;
export const DEFAULT_ENDPOINTS = {
  tracker: ["wss://tracker.openwebtorrent.com", "wss://tracker.webtorrent.dev", "wss://tracker.btorrent.xyz", "wss://tracker.files.fm:7073/announce"],
  nostr: ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://nostr.mom", "wss://relay.nostr.band"],
  mqtt: ["wss://broker.emqx.io:8084/mqtt", "wss://test.mosquitto.org:8081/mqtt", "wss://broker.hivemq.com:8884/mqtt"],
  dht: ["router.bittorrent.com:6881", "dht.transmissionbt.com:6881", "router.utorrent.com:6881", "dht.libtorrent.org:25401"] };
const te = new TextEncoder(), td = new TextDecoder(), now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
export const b64u = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const ub64u = (s) => { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); const b = atob(s + "===".slice((s.length + 3) % 4)); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
export const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
const cat = (...a) => { const u = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of a) { u.set(x, o); o += x.length; } return u; };
export const sha256 = async (u8) => new Uint8Array(await crypto.subtle.digest("SHA-256", typeof u8 === "string" ? te.encode(u8) : u8));
const sha1 = async (u8) => new Uint8Array(await crypto.subtle.digest("SHA-1", typeof u8 === "string" ? te.encode(u8) : u8));
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const latin1 = (u8) => String.fromCharCode(...u8);
async function pipe(u8, T) { const s = new Blob([u8]).stream().pipeThrough(T); return new Uint8Array(await new Response(s).arrayBuffer()); }

// ---------------------------------------------------------------- room secret -> ids and key
export async function deriveRoom(secret) { const s = typeof secret === "string" ? ub64u(secret) : secret, base = latin1(s);
  const id = hex(await sha256("tu-rv/1|room|" + base)).slice(0, 32), kraw = await sha256("tu-rv/1|key|" + base);
  const key = await crypto.subtle.importKey("raw", kraw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return { secret: b64u(s), id, key, infoHash: await sha1("tu-rv/1|ih|" + base), topic: "tossup/rv1/" + id, tag: "tu-rv1-" + id, relayRoom: "r" + id.slice(0, 24) }; }
export async function seal(key, obj) { const iv = rnd(12), ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, te.encode(JSON.stringify(obj)))); return "1" + b64u(cat(iv, ct)); }
export async function open(key, s) { try { if (typeof s !== "string" || s[0] !== "1" || s.length > 12000) return null; const u = ub64u(s.slice(1)); return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.subarray(0, 12) }, key, u.subarray(12)))); } catch { return null; } }

// ---------------------------------------------------------------- invite codes "TU3." (fallback: always copy-pasteable)
// { v, s: room secret, p: protocol, b: build hash, ver, n: players, m: map, md: mode, r: [relay urls], wt: {url, cert}, rv: backends, h: host hints }
export async function makeInvite(o = {}) { const inv = { v: RV_VERSION, s: o.secret || b64u(rnd(16)), p: o.proto ?? 3, b: o.build || null, ver: o.ver || null, n: o.peers || 2, m: o.map || null, md: o.mode || null, r: o.relays || [], wt: o.wt || null, rv: o.backends || ["tracker", "nostr", "mqtt", "dht"], h: o.hints || [] };
  for (const k of Object.keys(inv)) if (inv[k] == null || (Array.isArray(inv[k]) && !inv[k].length)) delete inv[k];
  return { code: "TU3." + b64u(await pipe(te.encode(JSON.stringify(inv)), new CompressionStream("deflate-raw"))), invite: inv }; }
export async function readInvite(code) { code = String(code).trim().replace(/\s+/g, ""); if (!code.startsWith("TU3.")) { const e = new Error(/^TU[12]/.test(code) ? "this is an older TOSS UP code (protocol 1/2): update the game" : "not a TOSS UP invite"); e.old = /^TU[12]/.test(code); throw e; }
  const inv = JSON.parse(td.decode(await pipe(ub64u(code.slice(4)), new DecompressionStream("deflate-raw")))); if (inv.v !== RV_VERSION) { const e = new Error("invite version " + inv.v + " is not " + RV_VERSION); e.old = true; throw e; } return inv; }

// ---------------------------------------------------------------- tiny secp256k1 + BIP340 (Schnorr) for Nostr, BigInt only
const P = 2n ** 256n - 2n ** 32n - 977n, N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];
const md = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };
const inv = (a, m = P) => { let [x, y, u, v] = [md(a, m), m, 1n, 0n]; while (x) { const q = y / x; [x, y, u, v] = [y - q * x, x, v - q * u, u]; } return md(v, m); };
function jdbl([X, Y, Z]) { if (!Y) return [0n, 1n, 0n]; const YY = md(Y * Y), S = md(4n * X * YY), M = md(3n * X * X), X3 = md(M * M - 2n * S); return [X3, md(M * (S - X3) - 8n * YY * YY), md(2n * Y * Z)]; }
function jadd(p, q) { if (!p[2]) return q; if (!q[2]) return p; const Z1Z1 = md(p[2] * p[2]), Z2Z2 = md(q[2] * q[2]), U1 = md(p[0] * Z2Z2), U2 = md(q[0] * Z1Z1), S1 = md(p[1] * q[2] * Z2Z2), S2 = md(q[1] * p[2] * Z1Z1);
  if (U1 === U2) return S1 === S2 ? jdbl(p) : [0n, 1n, 0n]; const H = md(U2 - U1), R = md(S2 - S1), HH = md(H * H), HHH = md(H * HH), V = md(U1 * HH), X3 = md(R * R - HHH - 2n * V); return [X3, md(R * (V - X3) - S1 * HHH), md(H * p[2] * q[2])]; }
function mulG(k) { let R = [0n, 1n, 0n], A = [G[0], G[1], 1n]; while (k > 0n) { if (k & 1n) R = jadd(R, A); A = jdbl(A); k >>= 1n; } const zi = inv(R[2]), z2 = md(zi * zi); return [md(R[0] * z2), md(R[1] * z2 * zi)]; }
const be = (n) => unhex(n.toString(16).padStart(64, "0")), num = (u8) => BigInt("0x" + (hex(u8) || "0"));
async function tagged(tag, ...m) { const t = await sha256(tag); return sha256(cat(t, t, ...m)); }
export async function schnorrPub(sk) { return be(mulG(num(sk))[0]); }
export async function schnorrSign(msg, sk, aux = rnd(32)) { let d = num(sk); const Pt = mulG(d); if (Pt[1] & 1n) d = N - d; const px = be(Pt[0]);
  const t = be(d ^ num(await tagged("BIP0340/aux", aux))), k0 = md(num(await tagged("BIP0340/nonce", t, px, msg)), N); if (!k0) throw new Error("bad nonce");
  const R = mulG(k0), k = R[1] & 1n ? N - k0 : k0, rx = be(R[0]), e = md(num(await tagged("BIP0340/challenge", rx, px, msg)), N); return cat(rx, be(md(k + e * d, N))); }
export async function nostrEvent(sk, content, tags, kind = NOSTR_KIND) { const pubkey = hex(await schnorrPub(sk)), created_at = Math.floor(Date.now() / 1000);
  const id = await sha256(JSON.stringify([0, pubkey, created_at, kind, tags, content])); return { id: hex(id), pubkey, created_at, kind, tags, content, sig: hex(await schnorrSign(id, sk)) }; }

// ---------------------------------------------------------------- minimal MQTT 3.1.1 over WebSocket (QoS 0 only)
const vint = (n) => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
const mstr = (s) => { const u = typeof s === "string" ? te.encode(s) : s; return cat(new Uint8Array([u.length >> 8, u.length & 255]), u); };
const mpkt = (h, body) => cat(new Uint8Array([h, ...vint(body.length)]), body);

// ---------------------------------------------------------------- backends: one WebSocket each, same tiny interface
class WsBackend {
  constructor(kind, url, rv) { Object.assign(this, { kind, url, rv, ws: null, st: { kind, url, state: "new", connectMs: null, readyMs: null, tx: 0, rx: 0, rxBytes: 0, txBytes: 0, err: null, firstRxMs: null, closedBy: null } }); }
  start() { const t0 = now(); this.t0 = t0; let ws; try { ws = this.ws = new WebSocket(this.url, this.subproto); } catch (e) { this.st.state = "error"; this.st.err = String(e.message || e); return; }
    if (this.binary) ws.binaryType = "arraybuffer"; this.st.state = "connecting";
    const to = setTimeout(() => { if (this.st.state === "connecting") { this.st.state = "timeout"; this.st.err = "no connection in 10 s"; try { ws.close(); } catch {} } }, 10000);
    ws.onopen = () => { clearTimeout(to); this.st.connectMs = +(now() - t0).toFixed(1); this.st.state = "open"; this.onOpen(); };
    ws.onerror = () => { if (!this.st.err) this.st.err = "websocket error"; };
    ws.onclose = (e) => { clearTimeout(to); if (this.st.state !== "closed") { this.st.closedBy = "remote " + (e && e.code); if (this.st.state !== "timeout") this.st.state = this.st.state === "connecting" ? "error" : "closed"; } this.ready = false; };
    ws.onmessage = (e) => { const d = e.data; this.st.rxBytes += typeof d === "string" ? d.length : d.byteLength; try { this.onData(d); } catch (x) { this.st.err = "parse: " + x.message; } }; }
  raw(x) { if (!this.ws || this.ws.readyState !== 1) return false; this.ws.send(x); this.st.txBytes += typeof x === "string" ? x.length : x.byteLength; return true; }
  gotReady() { if (!this.ready) { this.ready = true; this.st.readyMs = +(now() - this.t0).toFixed(1); this.rv.flushTo(this); } }
  deliver(s) { this.st.rx++; this.rv.incoming(s, this); }
  close() { this.st.state = "closed"; try { this.ws && this.ws.close(); } catch {} } }
class MqttBackend extends WsBackend {
  constructor(url, rv) { super("mqtt", url, rv); this.subproto = ["mqtt"]; this.binary = true; this.buf = new Uint8Array(0); }
  onOpen() { const id = "tu" + hex(rnd(8)); this.raw(mpkt(0x10, cat(mstr("MQTT"), new Uint8Array([4, 2, 0, 60]), mstr(id)))); this.ping = setInterval(() => this.raw(new Uint8Array([0xc0, 0])), 25000); }
  onData(d) { this.buf = cat(this.buf, new Uint8Array(d)); for (;;) { const b = this.buf; if (b.length < 2) return; let len = 0, mul = 1, i = 1; for (;; i++) { if (i >= b.length) return; len += (b[i] & 127) * mul; mul *= 128; if (!(b[i] & 128)) break; }
      const end = i + 1 + len; if (b.length < end) return; const type = b[0] >> 4, body = b.subarray(i + 1, end); this.buf = b.slice(end);
      if (type === 2) { if (body[1] !== 0) { this.st.err = "CONNACK refused " + body[1]; return; } this.raw(mpkt(0x82, cat(new Uint8Array([0, 1]), mstr(this.rv.room.topic), new Uint8Array([0])))); }
      else if (type === 9) this.gotReady();
      else if (type === 3) { const tl = (body[0] << 8) | body[1], qos = (b[0] >> 1) & 3, off = 2 + tl + (qos ? 2 : 0); this.deliver(td.decode(body.subarray(off))); } } }
  send(s) { return this.ready && this.raw(mpkt(0x30, cat(mstr(this.rv.room.topic), te.encode(s)))) && ++this.st.tx; }
  close() { clearInterval(this.ping); if (this.ws && this.ws.readyState === 1) try { this.ws.send(new Uint8Array([0xe0, 0])); } catch {} super.close(); } }
class NostrBackend extends WsBackend {
  constructor(url, rv) { super("nostr", url, rv); this.sub = "tu" + hex(rnd(6)); this.oks = new Map(); this.st.okMs = []; }
  onOpen() { this.raw(JSON.stringify(["REQ", this.sub, { kinds: [NOSTR_KIND], "#t": [this.rv.room.tag], since: Math.floor(Date.now() / 1000) - 30 }])); }
  onData(d) { const m = JSON.parse(d); if (m[0] === "EOSE" && m[1] === this.sub) this.gotReady(); else if (m[0] === "EVENT" && m[1] === this.sub && m[2] && m[2].kind === NOSTR_KIND) { if (this.rv.sentIds.has(m[2].id)) return; this.deliver(m[2].content); }
    else if (m[0] === "OK") { const t = this.oks.get(m[1]); if (t != null) { this.oks.delete(m[1]); if (m[2]) this.st.okMs.push(+(now() - t).toFixed(1)); else this.st.err = "rejected: " + m[3]; } } else if (m[0] === "NOTICE" || m[0] === "CLOSED") this.st.err = String(m[m.length - 1]).slice(0, 160); }
  async send(s) { if (!this.ready) return false; const ev = await this.rv.nostrSign(s); this.rv.sentIds.add(ev.id); this.oks.set(ev.id, now()); return this.raw(JSON.stringify(["EVENT", ev])) && ++this.st.tx; }
  close() { this.raw(JSON.stringify(["CLOSE", this.sub])); super.close(); } }
class TrackerBackend extends WsBackend {
  constructor(url, rv) { super("tracker", url, rv); this.peers = new Map(); this.lastAnn = -1e9; this.pend = []; this.st.peers = 0; }
  ann(extra) { return { action: "announce", info_hash: latin1(this.rv.room.infoHash), peer_id: this.rv.peerId, uploaded: 0, downloaded: 0, left: 1, ...extra }; }
  onOpen() { this.raw(JSON.stringify(this.ann({ event: "started", numwant: 0, offers: [] }))); }
  onData(d) { const m = JSON.parse(d); if (m["failure reason"]) { this.st.err = String(m["failure reason"]).slice(0, 160); return; } if (m.info_hash !== latin1(this.rv.room.infoHash)) return;
    if (m.action === "announce" && !m.offer && !m.answer) { this.gotReady(); return; } if (m.peer_id === this.rv.peerId) return;
    if (m.offer && m.offer_id) { if (!this.peers.has(m.peer_id)) { this.peers.set(m.peer_id, m.offer_id); this.st.peers = this.peers.size; this.rv.flushTo(this); } else this.peers.set(m.peer_id, m.offer_id); this.deliver(String(m.offer.sdp || "")); }
    else if (m.answer) { if (!this.peers.has(m.peer_id)) { this.peers.set(m.peer_id, m.offer_id); this.st.peers = this.peers.size; } this.deliver(String(m.answer.sdp || "")); } }
  // directed copies go to every peer already seen (tracker "answer" path, unlimited); a broadcast copy rides on an announce's
  // offers (reaches peers not yet seen). Announces are spaced >= 4 s apart so public trackers never see a burst.
  send(s) { if (!this.ready) return false; let n = 0; for (const [pid, oid] of this.peers) { if (this.raw(JSON.stringify(this.ann({ to_peer_id: pid, offer_id: oid, answer: { type: "answer", sdp: s } })))) n++; }
    this.pend.push(s); this.pend = this.pend.slice(-6); if (now() - this.lastAnn >= 4000) this.flushAnn(); else if (!this.annT) this.annT = setTimeout(() => { this.annT = null; this.flushAnn(); }, 4000 - (now() - this.lastAnn));
    this.st.tx += n || 1; return true; }
  flushAnn() { if (!this.pend.length || !this.ws || this.ws.readyState !== 1) return; const k = Math.min(this.rv.o.fanout || 5, 10), offers = [];
    for (let i = 0; i < k; i++) offers.push({ offer: { type: "offer", sdp: this.pend[i % this.pend.length] }, offer_id: latin1(rnd(20)) });
    this.pend = []; this.lastAnn = now(); this.raw(JSON.stringify(this.ann({ numwant: k, offers }))); }
  close() { clearTimeout(this.annT); this.raw(JSON.stringify(this.ann({ event: "stopped", numwant: 0 }))); super.close(); } }
export const BACKENDS = { mqtt: MqttBackend, nostr: NostrBackend, tracker: TrackerBackend };

// ---------------------------------------------------------------- the mailbox the game uses: post(to, kind, code) / list()
export class Rendezvous {
  // o: { invite (object from readInvite), me (slot), endpoints {mqtt:[],nostr:[],tracker:[]}, backends [..], resendMs, maxResends, log }
  constructor(o) { this.o = o; this.me = o.me; this.out = new Map(); this.inbox = []; this.seen = new Set(); this.sentIds = new Set(); this.bk = []; this.peerId = "-TU0300-" + Array.from(rnd(12), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
    this.st = { t0: now(), firstRx: {}, rxBy: {}, dups: 0, bad: 0, posts: 0, resends: 0 }; this.nsk = rnd(32); }
  async start() { this.room = await deriveRoom(this.o.invite.s); const E = { ...DEFAULT_ENDPOINTS, ...(this.o.endpoints || {}) }, want = this.o.backends || this.o.invite.rv || ["tracker", "nostr", "mqtt"];
    for (const k of want) if (BACKENDS[k]) for (const u of E[k] || []) { const b = new BACKENDS[k](u, this); this.bk.push(b); b.start(); }
    this.timer = setInterval(() => this.resend(), 500); return this; }
  async nostrSign(s) { return nostrEvent(this.nsk, s, [["t", this.room.tag]]); }
  async post(to, kind, code) { const id = b64u(rnd(9)), env = { v: 1, id, to, from: this.me, kind, code, t: Date.now() }, s = await seal(this.room.key, env); this.out.set(to + "/" + kind, { s, n: 0, id, t0: Date.now(), next: Date.now() + (this.o.resendMs || 3000) }); this.st.posts++; for (const b of this.bk) if (b.ready) b.send(s); return id; }
  flushTo(b) { for (const m of this.out.values()) b.send(m.s); }
  // re-send until answered (done) or maxAgeMs (default 10 min), with back-off 3 s -> 4.5 s -> ... capped at 20 s, so a player who opens
  // the invite minutes later still gets the offer, while an idle lobby sends at most ~3 small messages per minute per peer.
  resend() { const t = Date.now(), max = this.o.maxResends ?? 1e9, age = this.o.maxAgeMs ?? 600000; for (const [k, m] of this.out) { if (t < m.next) continue; if (++m.n > max || t - m.t0 > age) { this.out.delete(k); continue; }
      m.next = t + Math.min(20000, (this.o.resendMs || 3000) * Math.pow(1.5, m.n)); this.st.resends++; for (const b of this.bk) if (b.ready) b.send(m.s); } }
  done(to, kind) { this.out.delete(to + "/" + kind); }
  async incoming(s, b) { const m = await open(this.room.key, s); if (!m || m.v !== 1) { this.st.bad++; return; } if (m.from === this.me) return; if (m.to !== this.me && m.to !== "*") return;
    const k = b.kind + " " + b.url; this.st.rxBy[k] = (this.st.rxBy[k] || 0) + 1; if (b.st.firstRxMs == null) b.st.firstRxMs = +(now() - b.t0).toFixed(1);
    if (this.seen.has(m.id)) { this.st.dups++; return; } this.seen.add(m.id); m.via = b.kind; m.viaUrl = b.url; m.rxMs = +(now() - this.st.t0).toFixed(1); m.lagMs = Date.now() - m.t; this.inbox.push(m); if (this.o.onMessage) this.o.onMessage(m); }
  list() { return this.inbox.slice(); }
  stats() { return { ...this.st, backends: this.bk.map((b) => ({ ...b.st, okMs: b.st.okMs ? b.st.okMs.slice() : undefined, ready: !!b.ready })) }; }
  close() { clearInterval(this.timer); for (const b of this.bk) b.close(); } }
