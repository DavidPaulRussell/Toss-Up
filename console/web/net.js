// TOSS UP / QUALIA — serverless peer-to-peer netplay + Constellation relay (loaded only with ?net=...; single-player never imports this file).
// Transport: WebRTC RTCDataChannel per pair of nodes, public STUN only, no game / signaling / TURN server. Channel "g": unordered,
//   maxRetransmits 0 (datagram); channel "c": reliable, ordered, session control only. Test-only transport "bridge" (?nbridge=1): the CDP
//   harness carries the same datagrams between headless browsers when the browser policy forbids UDP (see evidence/net/README.md).
// Signaling: non-trickle offer/answer in a compact code (deflate-raw + base64url): pasted by hand, shuttled as files (tools/net/net-peer.mjs),
//   or posted to a LAN/loopback mailbox (tools/net/lan-host.mjs).
// Netcode: deterministic input exchange with rollback (GGPO-style): 3-byte input records (v1.32 MCL9 layout: 8-bit yaw, 6-bit pitch,
//   9 directions, button bits), span-coded (v1.32 codec8 idea: literal, XOR-delta, run-length), unacked inputs re-sent (redundancy),
//   frame/advantage time sync, 32-bit state hash of confirmed frames for desync detection.
// Constellation (spec: evidence/net/CONSTELLATION.md): star nodes bundle every origin's inputs into one packet per receiver; players send
//   one packet to their star; critical frames also go direct (two paths, first arrival wins); Ed25519 checkpoint signatures let receivers
//   detect star forgery; players re-attach to another star when bundles stop (self-healing); blocked pairs fall back to a star.
// Toss-up teams: commit-reveal match seed (SHA-256 of all players' nonces in slot order), one fair coin per player in join order, team caps.
export const NET_VERSION = "tu-net/3"; export const PROTO = 3; // PROTO: integer, bumped whenever the wire format or simulation rules change (tu-net/2 = netplay build)
export const ACK_OH = { wss: 52, wt: 62 }; // transport ACK-only packet on the wire: TCP/IPv4 40 + options 12 | QUIC short hdr+ACK ~18 + AEAD 16 + UDP/IPv4 28 (measured 32-39 B UDP payload)
export const WIRE_OH = { rtc: 93, bridge: 93, wss: 82, wt: 61 }; // modelled per-datagram overhead: SCTP+DTLS+UDP/IPv4 | mux 2 + WS 6 + TLS1.3 22 + TCP/IPv4 52 | mux 2 + QUIC short hdr ~12 + AEAD 16 + DATAGRAM/session 3 + UDP/IPv4 28
export const STUN = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun.cloudflare.com:3478" }];
export const DIR = [[0, 0], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
export const BTN = { fire: 1, sprint: 2, jump: 4 };
export const packIn = (yawQ, pitchQ, dir, btn) => ((yawQ & 255) << 16) | ((pitchQ & 63) << 10) | ((dir & 15) << 6) | (btn & 63);
export const NEUTRAL = packIn(0, 40, 0, 0);
export function dirIndex(mx, mz) { mx = Math.sign(Math.round(mx)); mz = Math.sign(Math.round(mz)); for (let i = 0; i < 9; i++) if (DIR[i][0] === mx && DIR[i][1] === mz) return i; return 0; }
const T_MESH = 1, T_UP = 3, T_BUNDLE = 4, T_PING = 5, T_PONG = 6, F_SIG = 128, F_HASH = 64;
// ---------------------------------------------------------------- span codec
export function encSpan(vals) { const o = []; if (!vals.length) return o; let p = vals[0]; o.push((p >>> 16) & 255, (p >>> 8) & 255, p & 255);
  for (let i = 1; i < vals.length;) { if (vals[i] === p) { let r = 0; while (i < vals.length && vals[i] === p && r < 127) { r++; i++; } o.push(128 | r); continue; }
    const x = (vals[i] ^ p) >>> 0; let m = 0; const b = []; for (let k = 0; k < 3; k++) { const by = (x >>> (16 - 8 * k)) & 255; if (by) { m |= 1 << k; b.push(by); } } o.push(m, ...b); p = vals[i]; i++; }
  return o; }
export function decSpan(u8, off, n) { const out = []; if (!n) return [out, off]; let p = (u8[off] << 16) | (u8[off + 1] << 8) | u8[off + 2]; off += 3; out.push(p);
  while (out.length < n) { const c = u8[off++]; if (c === undefined) throw new Error("span truncated"); if (c & 128) { for (let r = c & 127; r > 0 && out.length < n; r--) out.push(p); continue; }
    let x = 0; for (let k = 0; k < 3; k++) if (c & (1 << k)) x |= u8[off++] << (16 - 8 * k); p = (p ^ x) >>> 0; out.push(p); }
  return [out, off]; }
class W { constructor() { this.a = []; } u8(v) { this.a.push(v & 255); return this; } i8(v) { return this.u8(Math.max(-127, Math.min(127, v | 0))); } u16(v) { this.a.push((v >>> 8) & 255, v & 255); return this; } u32(v) { this.u16(v >>> 16); return this.u16(v & 65535); } bytes(b) { for (const x of b) this.a.push(x); return this; } done() { return new Uint8Array(this.a); } }
class R { constructor(u) { this.u = u; this.o = 0; } u8() { if (this.o >= this.u.length) throw new Error("short"); return this.u[this.o++]; } i8() { const v = this.u8(); return v > 127 ? v - 256 : v; } u16() { return (this.u8() << 8) | this.u8(); } u32() { return ((this.u16() << 16) | this.u16()) >>> 0; } bytes(n) { if (this.o + n > this.u.length) throw new Error("short"); const b = this.u.subarray(this.o, this.o + n); this.o += n; return b; } span(n) { const [v, o] = decSpan(this.u, this.o, n); this.o = o; return v; } }
const SIGLEN = 64;
function wSig(w, s) { w.u8(s.o).u16(s.a).u16(s.b).bytes(s.sig); } function rSig(r) { return { o: r.u8(), a: r.u16(), b: r.u16(), sig: r.bytes(SIGLEN).slice() }; }
// mesh packet: u8 type|F_SIG, u16 frame, i8 adv, u16 ack, u16 start, u8 n, span, [sig]
export function encMesh(q) { const w = new W().u8(T_MESH | (q.sig ? F_SIG : 0) | (q.hash ? F_HASH : 0)).u16(q.frame).i8(q.adv).u16(q.ack < 0 ? 65535 : q.ack).u16(q.start).u8(q.vals.length).bytes(encSpan(q.vals)); if (q.hash) w.u16(q.hash[0]).u32(q.hash[1]); if (q.sig) wSig(w, q.sig); return w.done(); }
// up packet (player -> star): u8 type|F_SIG, u16 frame, i8 adv, ackvec (u16 base + N x u8 offset, 255 = none), u16 start, u8 n, span, [sig]
export function encUp(q) { const w = new W().u8(T_UP | (q.sig ? F_SIG : 0) | (q.hash ? F_HASH : 0)).u16(q.frame).i8(q.adv); const base = Math.max(0, Math.min(...q.ackv.filter((x) => x >= 0), 65535)); w.u16(base).u8(q.ackv.length); for (const a of q.ackv) w.u8(a < 0 || a - base > 254 ? 255 : a - base);
  w.u16(q.start).u8(q.vals.length).bytes(encSpan(q.vals)); if (q.hash) w.u16(q.hash[0]).u32(q.hash[1]); if (q.sig) wSig(w, q.sig); return w.done(); }
// bundle (star -> receiver): u8 type|F_SIG, u16 starFrame, u16 ackForYou, u8 nEntries, entries [u8 origin, u16 frame, i8 adv, u16 start, u8 n, span], [u8 k, k x sig]
export function encBundle(q) { const w = new W().u8(T_BUNDLE | (q.sigs.length ? F_SIG : 0)).u16(q.frame).u16(q.ack < 0 ? 65535 : q.ack).u8(q.ents.length);
  for (const e of q.ents) { w.u8(e.o | (e.hash ? 128 : 0)).u16(e.frame).i8(e.adv).u16(e.start).u8(e.vals.length).bytes(encSpan(e.vals)); if (e.hash) w.u16(e.hash[0]).u32(e.hash[1]); } if (q.sigs.length) { w.u8(q.sigs.length); for (const s of q.sigs) wSig(w, s); } return w.done(); }
export function decAny(u) { const r = new R(u), t0 = r.u8(), t = t0 & 63, q = { t };
  if (t === T_MESH) { q.frame = r.u16(); q.adv = r.i8(); q.ack = r.u16(); if (q.ack === 65535) q.ack = -1; q.start = r.u16(); const n = r.u8(); q.vals = r.span(n); if (t0 & F_HASH) q.hash = [r.u16(), r.u32()]; if (t0 & F_SIG) q.sigs = [rSig(r)]; }
  else if (t === T_UP) { q.frame = r.u16(); q.adv = r.i8(); const base = r.u16(), n = r.u8(); q.ackv = []; for (let i = 0; i < n; i++) { const x = r.u8(); q.ackv.push(x === 255 ? -1 : base + x); } q.start = r.u16(); const m = r.u8(); q.vals = r.span(m); if (t0 & F_HASH) q.hash = [r.u16(), r.u32()]; if (t0 & F_SIG) q.sigs = [rSig(r)]; }
  else if (t === T_BUNDLE) { q.frame = r.u16(); q.ack = r.u16(); if (q.ack === 65535) q.ack = -1; const n = r.u8(); q.ents = []; for (let i = 0; i < n; i++) { const ob = r.u8(), e = { o: ob & 127, frame: r.u16(), adv: r.i8(), start: r.u16() }; const m = r.u8(); e.vals = r.span(m); if (ob & 128) e.hash = [r.u16(), r.u32()]; q.ents.push(e); } q.sigs = []; if (t0 & F_SIG) { const k = r.u8(); for (let i = 0; i < k; i++) q.sigs.push(rSig(r)); } }
  else if (t === T_PING || t === T_PONG) q.ts = r.u32(); else throw new Error("type " + t);
  return q; }
// ---------------------------------------------------------------- signaling codes
const b64u = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const ub64u = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); const b = atob(s + "===".slice((s.length + 3) % 4)); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
export { b64u, ub64u };
async function pipe(u8, T) { const s = new Blob([u8]).stream().pipeThrough(T); return new Uint8Array(await new Response(s).arrayBuffer()); }
export async function encCode(obj) { return "TU1" + b64u(await pipe(new TextEncoder().encode(JSON.stringify(obj)), new CompressionStream("deflate-raw"))); }
export async function decCode(code) { code = String(code).trim().replace(/\s+/g, ""); if (!code.startsWith("TU1")) throw new Error("not a TOSS UP netplay code"); return JSON.parse(new TextDecoder().decode(await pipe(ub64u(code.slice(3)), new DecompressionStream("deflate-raw")))); }
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join(""), unhex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
export const sha256 = async (u8) => new Uint8Array(await crypto.subtle.digest("SHA-256", u8));
// ---------------------------------------------------------------- toss-up teams (pure, shared with tools/net/toss-test.mjs)
// bits = SHA-256(seed || "toss-up/teams"); player i (join order) gets team bit i unless a team is full, then the other team
export function tossTeams(bits, n, capA, capB) { const t = [], c = [0, 0], cap = [capA, capB], coin = []; for (let i = 0; i < n; i++) { const b = (bits[i >> 3] >> (i & 7)) & 1; coin.push(b); let team = b; if (c[team] >= cap[team]) team = 1 - team; t.push(team); c[team]++; } return { teams: t, coins: coin }; }
export function cmpVer(a, b) { const x = String(a).split(/[.-]/), y = String(b).split(/[.-]/); for (let i = 0; i < Math.max(x.length, y.length); i++) { const p = parseInt(x[i] || "0", 10), q = parseInt(y[i] || "0", 10); if (p !== q) return (p || 0) > (q || 0) ? 1 : -1; } return 0; }
export async function tossBits(seed) { const tag = new TextEncoder().encode("toss-up/teams"), u = new Uint8Array(seed.length + tag.length); u.set(seed); u.set(tag, seed.length); return sha256(u); }

// ---------------------------------------------------------------- one link to one remote node
class Link {
  constructor(net, remote) { Object.assign(this, { net, remote, pc: null, g: null, c: null, open: false, tCreate: 0, tOpen: 0, ack: -1, lastSentT: -1, lastSentV: -1, lastSend: -1e9, tokens: 0, tTok: 0, rFrame: -1, rAdv: 0, lAdv: 0, lastRecv: 0,
    tx: { pkts: 0, bytes: 0, modelWire: 0, byType: {} }, rx: { pkts: 0, bytes: 0, dropped: 0, bad: 0 }, stats0: null, wire: null, rttMs: null, pingRtt: null, dtls: null, cand: null, dead: false }); }
  make() { const pc = this.pc = new RTCPeerConnection({ iceServers: this.net.o.stun === false ? [] : STUN }); this.tCreate = performance.now(); pc.onconnectionstatechange = () => this.net.log("link " + this.remote + " " + pc.connectionState); return pc; }
  bind(ch) { ch.binaryType = "arraybuffer"; if (ch.label === "g") { this.rtcG = ch; ch.onmessage = (e) => this.net.impair(this, new Uint8Array(e.data)); } else { this.rtcC = ch; ch.onmessage = (e) => this.net.onCtl(this, JSON.parse(e.data)); }
    ch.onopen = () => { if (this.rtcG && this.rtcC && this.rtcG.readyState === "open" && this.rtcC.readyState === "open") this.pathUp("rtc", { g: this.rtcG, c: this.rtcC }); }; ch.onclose = () => this.pathDown("rtc"); ch.onopen(); }
  // transport race: every path that comes up is kept for receiving; the FIRST one up carries this side's sends; if it drops, the next one takes over
  pathUp(kind, p) { this.paths = this.paths || {}; if (this.paths[kind]) return; this.paths[kind] = p; (this.pathT = this.pathT || {})[kind] = +(performance.now() - (this.tCreate || this.net.tInit)).toFixed(1);
    if (!this.via) { this.via = kind; this.g = p.g; this.c = p.c; this.net.log("link " + this.remote + " via " + kind + " (first path up)"); this.opened(); } else this.net.log("link " + this.remote + " also has " + kind + " (kept as standby)"); }
  pathDown(kind) { if (!this.paths || !this.paths[kind]) return; delete this.paths[kind]; if (this.via !== kind) return; const alt = Object.keys(this.paths)[0];
    if (alt) { this.via = alt; this.g = this.paths[alt].g; this.c = this.paths[alt].c; this.switches = (this.switches || 0) + 1; this.net.log("link " + this.remote + " " + kind + " lost -> " + alt); return; }
    this.open = false; this.dead = true; this.tDead = performance.now(); this.net.log("link " + this.remote + " closed"); }
  opened() { if (this.open) return; this.open = true; this.tOpen = performance.now(); this.net.onOpen(this); }
  bridge() { const net = this.net, me = net.me, r = this.remote; this.tCreate = this.tCreate || performance.now();
    this.g = { readyState: "open", send: (u8) => window.__tuBridge(me, r, "g", b64u(u8)) }; this.c = { readyState: "open", send: (s) => window.__tuBridge(me, r, "c", s) }; this.via = "bridge"; }
  async gathered() { const pc = this.pc; if (pc.iceGatheringState === "complete") return; await new Promise((r) => { const t = setTimeout(r, this.net.o.iceWaitMs || 2500); pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); r(); } }); }); }
  chans(pc) { this.bind(pc.createDataChannel("g", { ordered: false, maxRetransmits: 0, negotiated: true, id: 1 })); this.bind(pc.createDataChannel("c", { ordered: true, negotiated: true, id: 2 })); }
  async offer() { if (this.net.o.bridge) { this.tCreate = performance.now(); return "bridge"; } const pc = this.make(); this.chans(pc); await pc.setLocalDescription(await pc.createOffer()); await this.gathered(); return pc.localDescription.sdp; }
  async answer(sdp) { if (this.net.o.bridge) { this.tCreate = performance.now(); this.bridge(); setTimeout(() => this.opened(), 0); return "bridge"; } const pc = this.make(); this.chans(pc); await pc.setRemoteDescription({ type: "offer", sdp }); await pc.setLocalDescription(await pc.createAnswer()); await this.gathered(); return pc.localDescription.sdp; }
  async accept(sdp) { if (this.net.o.bridge) { this.bridge(); this.opened(); return; } await this.pc.setRemoteDescription({ type: "answer", sdp }); }
  sendCtl(m) { if (this.c && this.c.readyState === "open" && !this.dead) this.c.send(JSON.stringify(m)); }
  sendG(u8, kind) { if (!this.g || this.g.readyState !== "open" || this.dead) return false; try { this.g.send(u8); } catch (e) { return false; } const oh = WIRE_OH[this.via] ?? this.net.o.overhead, w = u8.length + oh + ((4 - (u8.length & 3)) & 3);
    this.tx.pkts++; this.tx.bytes += u8.length; this.tx.modelWire += w; const b = this.tx.byType[kind] || (this.tx.byType[kind] = { pkts: 0, bytes: 0, wire: 0 }); b.pkts++; b.bytes += u8.length; b.wire += w; return w; }
  rtt() { return this.rttMs ?? this.pingRtt ?? 1e9; }
  async poll() { if (!this.pc) return; try { const r = await this.pc.getStats(); let pair = null, tr = null; r.forEach((s) => { if (s.type === "transport") tr = s; }); r.forEach((s) => { if (s.type === "candidate-pair" && (tr ? s.id === tr.selectedCandidatePairId : s.nominated)) pair = s; });
      if (tr) this.dtls = { version: tr.tlsVersion || null, cipher: tr.dtlsCipher || null };
      if (pair) { const lc = r.get(pair.localCandidateId), rc = r.get(pair.remoteCandidateId); const ip6 = lc && String(lc.address || lc.ip || "").includes(":"); this.cand = lc && rc ? { local: lc.candidateType + "/" + lc.protocol, remote: rc.candidateType + "/" + rc.protocol, ipv6: !!ip6 } : null;
        const ps = pair.packetsSent ?? (tr && tr.packetsSent), pr = pair.packetsReceived ?? (tr && tr.packetsReceived), h = ip6 ? 48 : 28;
        this.wire = { udpBytesSent: pair.bytesSent, udpBytesRecv: pair.bytesReceived, pktsSent: ps, pktsRecv: pr, wireSent: ps != null ? pair.bytesSent + h * ps : null, wireRecv: pr != null ? pair.bytesReceived + h * pr : null, t: performance.now() };
        if (pair.currentRoundTripTime != null) this.rttMs = pair.currentRoundTripTime * 1000; } } catch (e) {} }
}

// ---------------------------------------------------------------- port-443 relay client: WebTransport (UDP 443) and WSS (TCP 443) raced, first up wins
// frame = u8 type, u8 slot (to on send, from on receive), payload. 0 input datagram, 1 control JSON, 2 presence, 3 join, 4 welcome.
class RelayClient {
  constructor(net, o) { this.net = net; this.o = o; this.kind = null; this.t = {}; this.err = {}; this.st = { txFrames: 0, txBytes: 0, rxFrames: 0, rxBytes: 0, dgramTx: 0, dgramRx: 0 }; }
  async start() { const t0 = performance.now(), tries = [];
    if (this.o.relayWt && typeof WebTransport !== "undefined") tries.push(this.tryWT(t0)); else if (this.o.relayWt) this.err.wt = "WebTransport not supported by this browser";
    if (this.o.relayWss) tries.push(this.tryWSS(t0));
    let w; try { w = await Promise.any(tries); } catch (e) { this.net.log("relay: no 443 path (" + JSON.stringify(this.err) + ")"); return; }
    this.kind = w.kind; this.x = w; this.net.log("relay: " + w.kind + " won the race in " + this.t[w.kind] + " ms"); for (const p of tries) p.then((o) => { if (o !== w) o.close(); }).catch(() => {});
    this.send(3, 0, new TextEncoder().encode(JSON.stringify({ room: this.o.room, slot: this.net.me }))); }
  frame(type, a, u8) { const f = new Uint8Array(u8.length + 2); f[0] = type; f[1] = a; f.set(u8, 2); return f; }
  send(type, a, u8) { if (!this.x) return; this.st.txFrames++; this.st.txBytes += u8.length + 2; this.x.send(type, this.frame(type, a, u8)); }
  onFrame(f, viaDgram) { if (f.length < 2) return; this.st.rxFrames++; this.st.rxBytes += f.length; if (viaDgram) this.st.dgramRx++; const type = f[0], a = f[1], p = f.subarray(2), net = this.net;
    if (type === 4) { const w = JSON.parse(new TextDecoder().decode(p)); this.welcome = w; for (const s of w.slots) net.relayPeer(s, true); }
    else if (type === 2) net.relayPeer(a, p[0] === 1); else if (type === 0) net.relayG(a, p.slice()); else if (type === 1) net.relayC(a, p); }
  tryWSS(t0) { return new Promise((res, rej) => { const ws = new WebSocket(this.o.relayWss); ws.binaryType = "arraybuffer"; let up = false;
    ws.onopen = () => { up = true; this.t.wss = +(performance.now() - t0).toFixed(1); res({ kind: "wss", send: (type, f) => ws.send(f), close: () => ws.close() }); };
    ws.onmessage = (e) => { if (this.kind === "wss") this.onFrame(new Uint8Array(e.data), false); };
    ws.onerror = () => { this.err.wss = "connect failed"; if (!up) rej(new Error("wss")); }; ws.onclose = () => { if (this.kind === "wss") { this.net.log("relay: wss closed"); for (const L of this.net.links.values()) L.pathDown("wss"); } }; }); }
  async tryWT(t0) { try { const opt = this.o.wtCert ? { serverCertificateHashes: [{ algorithm: "sha-256", value: unhex(this.o.wtCert) }] } : {};
      const wt = new WebTransport(this.o.relayWt, opt); await wt.ready; const bs = await wt.createBidirectionalStream(), sw = bs.writable.getWriter(), dw = wt.datagrams.writable.getWriter();
      this.t.wt = +(performance.now() - t0).toFixed(1); this.wt = wt;
      (async () => { const r = wt.datagrams.readable.getReader(); while (true) { const { done, value } = await r.read(); if (done) break; if (this.kind === "wt") this.onFrame(value, true); } })().catch(() => {});
      (async () => { const r = bs.readable.getReader(); let buf = new Uint8Array(0); while (true) { const { done, value } = await r.read(); if (done) break; const nb = new Uint8Array(buf.length + value.length); nb.set(buf); nb.set(value, buf.length); buf = nb;
          while (buf.length >= 2) { const n = (buf[0] << 8) | buf[1]; if (buf.length < 2 + n) break; const f = buf.slice(2, 2 + n); buf = buf.slice(2 + n); if (this.kind === "wt") this.onFrame(f, false); } } })().catch(() => {});
      wt.closed.then(() => { if (this.kind === "wt") { this.net.log("relay: wt closed"); for (const L of this.net.links.values()) L.pathDown("wt"); } }).catch(() => { if (this.kind === "wt") for (const L of this.net.links.values()) L.pathDown("wt"); });
      return { kind: "wt", send: (type, f) => { if (type === 0 && f.length <= 1100) { this.st.dgramTx++; dw.write(f).catch(() => {}); } else { const g = new Uint8Array(f.length + 2); g[0] = f.length >> 8; g[1] = f.length & 255; g.set(f, 2); sw.write(g).catch(() => {}); } }, close: () => { try { wt.close(); } catch {} } };
    } catch (e) { this.err.wt = String(e.message || e).slice(0, 120); throw e; } }
  info() { return { kind: this.kind, connectMs: this.t, errors: this.err, ...this.st, relayName: this.welcome ? this.welcome.name : null }; }
}

// ---------------------------------------------------------------- session
export class Net {
  constructor(o) { this.o = o; this.N = o.peers; this.NT = o.peers + (o.stars || 0); this.me = o.slot; this.player = this.me < this.N; this.hz = o.hz; this.delay = o.delay; this.maxRB = o.maxRB; this.win = o.win || 64; this.hashEvery = o.hashEvery || o.hz;
    this.topo = o.topo || "mesh"; this.isStar = !this.player || !!o.volunteer; this.links = new Map(); this.logs = []; this.started = false; this.live = false; this.ready = new Map(); this.helloes = new Map(); this.cfg = null; this.t0 = 0; this.tInit = performance.now();
    const T = 65536; this.inp = Array.from({ length: this.N }, () => new Int32Array(T).fill(-1)); this.used = Array.from({ length: this.N }, () => new Int32Array(T).fill(-1)); this.contig = new Int32Array(this.N).fill(-1);
    for (let p = 0; p < this.N; p++) { for (let t = 0; t < this.delay; t++) this.inp[p][t] = NEUTRAL; this.contig[p] = this.delay - 1; }
    this.oFrame = new Int32Array(this.N).fill(-1); this.oAdv = new Int32Array(this.N); this.oLAdv = new Int32Array(this.N); this.oAge = Array.from({ length: this.N }, () => []);
    this.hq = -1; this.frame = 0; this.snaps = new Map(); this.wrongFrom = Infinity; this.hashed = 0; this.trace = []; this.myHash = new Map(); this.remHash = new Map();
    this.m = { rollbacks: 0, rbDepthSum: 0, rbDepthMax: 0, resimMs: [], frameMs: [], tickMs: [], stalls: 0, slips: 0, syncWaits: 0, desyncs: 0, hashChecks: 0, desyncAt: [], mispredict: 0, predicted: 0, lateInputs: 0, tStart: 0,
      firstVia: { direct: 0, star: 0 }, dupVia: { direct: 0, star: 0 }, critical: 0 };
    this.imp = { rtt: o.rtt || 0, jit: o.jit || 0, loss: o.loss || 0 }; this.resim = false; this.nb = new Map(); this.starInfo = new Map();
    // constellation state
    this.star = -1; this.bad = new Map(); this.lastBundle = 0; this.lastBundleFrom = -1; this.failovers = []; this.pendFail = null; this.attached = new Map(); this.starAck = -1; this.sentDirectT = -1; this.failStar = false;
    this.sig = { on: false, alg: null, key: null, pubs: new Map(), every: Math.max(1, Math.round((o.sigEvery || 5) * this.hz)), lastB: this.delay - 1, mine: [], pend: [], verified: new Int32Array(this.N).fill(-1), ok: 0, bad: 0, verifyMs: [], sigBytes: 0, q: new Map() };
    this.lastHash = []; this.relay = { bundles: 0, bundleBytes: 0, entries: 0, forged: 0 }; }
  log(s) { const t = +(performance.now() / 1000).toFixed(3); this.logs.push(t + " " + s); if (this.logs.length > 600) this.logs.shift(); if (this.o.onLog) this.o.onLog(s); }
  link(r) { if (!this.links.has(r)) this.links.set(r, new Link(this, r)); return this.links.get(r); }
  blocked(r) { return (this.o.block || []).some(([a, b]) => (a === this.me && b === r) || (b === this.me && a === r)); }
  async init() { // keys for input signatures + commit for the toss-up seed
    try { const k = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]); this.sig.key = k.privateKey; this.sig.pub = new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey)); this.sig.alg = "Ed25519"; } catch (e) { this.sig.alg = null; this.log("Ed25519 unavailable: " + e.message); }
    this.sig.on = !!this.sig.alg && this.o.sign !== false && this.topo === "const" || (!!this.sig.alg && this.o.sign === true);
    this.nonce = crypto.getRandomValues(new Uint8Array(16)); this.commit = hex(await sha256(this.nonce));
    if (this.o.relayWss || this.o.relayWt) { this.rl = new RelayClient(this, this.o); this.rl.start(); } }
  // ---- signaling
  async makeOffer(r) { if (this.blocked(r)) throw new Error("pair blocked by the impairment shim"); const sdp = await this.link(r).offer(); return encCode({ v: NET_VERSION, k: "o", f: this.me, t: r, room: this.o.room, cfg: this.o.cfgKey, sdp }); }
  async takeCode(code) { const c = await decCode(code); if (c.v !== NET_VERSION) { const pv = parseInt(String(c.v).split("/")[1], 10) || 0; if (!this.incompat) { const B = this.o.build || {}; this.incompat = { with: c.f ?? -1, why: "protocol", mine: { proto: PROTO, build: B.hash || null, ver: B.ver || null, dm: B.dm ?? null }, theirs: { proto: pv, build: null, ver: null, dm: null }, newer: pv > PROTO ? "them" : "me" }; this.log("INCOMPATIBLE code " + c.v); if (this.o.onIncompatible) this.o.onIncompatible(this.incompat); } throw new Error("version mismatch " + c.v + " (this game is " + NET_VERSION + "): the older side needs to update"); } if (c.room !== this.o.room) throw new Error("room mismatch: code is for room " + c.room); if (c.t !== this.me) throw new Error("code is for slot " + c.t + ", this peer is slot " + this.me); if (c.cfg !== this.o.cfgKey) throw new Error("match settings differ: " + c.cfg + " vs " + this.o.cfgKey);
    if (c.k === "o") { const sdp = await this.link(c.f).answer(c.sdp); return encCode({ v: NET_VERSION, k: "a", f: this.me, t: c.f, room: this.o.room, cfg: this.o.cfgKey, sdp }); }
    await this.link(c.f).accept(c.sdp); return null; }
  // ---- port-443 relay (WSS / WebTransport): a relay path to every node in the room, raced against WebRTC
  relayPeer(s, up) { if (s === this.me || s >= this.NT || !this.rl) return; const L = this.link(s); L.tCreate = L.tCreate || performance.now(); const k = this.rl.kind, enc = new TextEncoder();
    if (up) L.pathUp(k, { g: { readyState: "open", send: (u8) => this.rl.send(0, s, u8) }, c: { readyState: "open", send: (str) => this.rl.send(1, s, enc.encode(str)) } }); else L.pathDown(k); }
  relayG(from, u8) { if (from < this.NT) this.impair(this.link(from), u8); }
  relayC(from, u8) { if (from < this.NT) this.onCtl(this.link(from), JSON.parse(new TextDecoder().decode(u8))); }
  bridgeRecv(from, ch, data) { const L = this.link(from); if (!L.g) L.bridge(); if (!L.open) L.opened(); if (L.dead) return; if (ch === "g") this.impair(L, ub64u(data)); else this.onCtl(L, JSON.parse(data)); }
  // ---- session control: HELLO{commit,pub} -> host START{cfg, commits, pubs} -> READY{nonce} -> host GO{nonces}; everyone checks reveals vs commits
  onOpen(L) { this.log("open " + L.remote + " in " + (L.tOpen - L.tCreate).toFixed(0) + " ms"); L.sendCtl({ k: "hello", proto: PROTO, build: (this.o.build || {}).hash || null, ver: (this.o.build || {}).ver || null, dm: (this.o.build || {}).dm ?? null, slot: this.me, char: this.o.char, cfg: this.o.cfgKey, commit: this.player ? this.commit : null, pub: this.sig.pub ? b64u(this.sig.pub) : null, star: this.isStar }); this.sendNb(); this.maybeStart(); }
  sendNb() { const open = [...this.links.values()].filter((l) => l.open).map((l) => l.remote); for (const l of this.links.values()) if (l.open) l.sendCtl({ k: "nb", slot: this.me, open, star: this.isStar }); }
  onCtl(L, m) {
    if (m.k === "dropinp") { this.dropInit(); const p = m.p | 0; if (p >= this.N || !Array.isArray(m.v)) return; const D = this.dropAt[p];
      for (let i = 0; i < m.v.length; i++) { const t = (m.s | 0) + i, v = m.v[i]; if (v === -1 || t < 0) continue; if (D >= 0 && t >= D) continue; if (this.inp[p][t] !== -1) continue; this.inp[p][t] = v; }
      const c0 = this.contig[p]; while (this.inp[p][this.contig[p] + 1] !== -1) this.contig[p]++; if (this.player && this.contig[p] > c0) for (let t = c0 + 1; t <= this.contig[p] && t < this.frame; t++) if (this.used[p][t] !== undefined && this.used[p][t] !== this.inp[p][t] && t < this.wrongFrom) this.wrongFrom = t; return; }
    if (m.k === "drop" || m.k === "dropsus") { this.dropInit(); const p = m.p | 0; if (p >= this.N) return;
      if (m.k === "drop") { if (this.dropAt[p] < 0) this.dropApply(p, m.D | 0, "agreed"); return; }
      if (this.dropCoord() === this.me && this.dropAt[p] < 0 && !this.dropSus.has(p)) this.dropSus.set(p, { t: performance.now(), why: "reported by player " + (L.remote + 1) }); return; }
    if (m.k === "nb") { this.nb.set(m.slot, new Set(m.open)); this.starInfo.set(m.slot, !!m.star); return; }
    if (m.k === "hello") { if (!this.compatible(L, m)) return; this.helloes.set(m.slot, m); this.starInfo.set(m.slot, !!m.star); if (m.pub) this.sig.pubs.set(m.slot, m.pub); this.maybeStart(); return; }
    if (m.k === "start" && this.me !== 0) { this.cfg = m.cfg; for (const [s, p] of Object.entries(m.cfg.pubs || {})) this.sig.pubs.set(+s, p); this.o.onConfig(m.cfg).then(() => this.link(0).sendCtl({ k: "ready", slot: this.me, nonce: this.player ? hex(this.nonce) : null })); return; }
    if (m.k === "ready" && this.me === 0) { this.ready.set(m.slot, m.nonce); this.maybeGo(); return; }
    if (m.k === "go" && this.me !== 0) { this.reveal(m.nonces).then(() => this.go()).catch((e) => this.log("ABORT: " + e.message)); return; }
    if (m.k === "bye") { this.log("peer " + L.remote + " left" + (m.why ? " (" + m.why + ")" : "")); if (m.why === "incompatible" && m.mine && !this.incompat) this.compatible(L, { ...m.mine, slot: L.remote }); } }
  // ---- version / build handshake: same PROTO, same build hash (same simulation code), same deterministic-math state, or no match
  compatible(L, m) { const B = this.o.build || {}, theirs = { proto: m.proto ?? 2, build: m.build ?? null, ver: m.ver ?? null, dm: m.dm ?? null }, mine = { proto: PROTO, build: B.hash || null, ver: B.ver || null, dm: B.dm ?? null };
    const why = theirs.proto !== mine.proto ? "protocol" : B.hash && theirs.build !== mine.build ? "build" : theirs.dm !== mine.dm ? "dmath" : null; if (!why) return true;
    const newer = theirs.proto !== mine.proto ? (theirs.proto > mine.proto ? "them" : "me") : (theirs.ver && mine.ver && theirs.ver !== mine.ver ? (cmpVer(theirs.ver, mine.ver) > 0 ? "them" : "me") : "unknown");
    if (!this.incompat) { this.incompat = { with: m.slot ?? L.remote, why, mine, theirs, newer }; this.log("INCOMPATIBLE with player " + ((m.slot ?? L.remote) + 1) + ": " + why + " (mine " + JSON.stringify(mine) + ", theirs " + JSON.stringify(theirs) + ")");
      try { L.sendCtl({ k: "bye", why: "incompatible", mine }); } catch (e) {} if (this.o.onIncompatible) this.o.onIncompatible(this.incompat); }
    return false; }
  maybeStart() { if (this.me !== 0 || this.cfg || this.incompat || this.helloes.size < this.NT - 1) return; for (let r = 1; r < this.NT; r++) { const L = this.links.get(r); if (!L || !L.open) return; }
    const chars = [this.o.char]; for (let s = 1; s < this.N; s++) chars.push(this.helloes.get(s).char); const used = new Set(); for (let i = 0; i < chars.length; i++) { let c = chars[i]; while (used.has(c)) c = (c % 58) + 1; used.add(c); chars[i] = c; }
    const commits = [this.commit]; for (let s = 1; s < this.N; s++) commits.push(this.helloes.get(s).commit); const pubs = {}; if (this.sig.pub) pubs[0] = b64u(this.sig.pub); for (const [s, p] of this.sig.pubs) pubs[s] = p;
    this.cfg = { chars, commits, pubs, secs: this.o.secs, peers: this.N, stars: this.NT - this.N, hz: this.hz, delay: this.delay, topo: this.topo }; for (const l of this.links.values()) l.sendCtl({ k: "start", cfg: this.cfg });
    this.o.onConfig(this.cfg).then(() => { this.ready.set(0, hex(this.nonce)); this.maybeGo(); }); }
  async maybeGo() { if (this.ready.size < this.NT || this.started || this.going) return; this.going = true; const nonces = []; for (let s = 0; s < this.N; s++) nonces.push(this.ready.get(s));
    try { await this.reveal(nonces); } catch (e) { this.log("ABORT: " + e.message); return; } for (const l of this.links.values()) l.sendCtl({ k: "go", nonces }); this.go(); }
  async reveal(nonces) { const all = new Uint8Array(16 * this.N); for (let s = 0; s < this.N; s++) { const n = unhex(nonces[s]); if (hex(await sha256(n)) !== this.cfg.commits[s]) throw new Error("player " + (s + 1) + " revealed a nonce that does not match its commitment"); all.set(n, 16 * s); }
    const seed = await sha256(all); this.cfg.seedHex = hex(seed); this.cfg.seed = ((seed[0] << 24) | (seed[1] << 16) | (seed[2] << 8) | seed[3]) >>> 0; this.cfg.tossBits = Array.from(await tossBits(seed)); this.cfg.nonces = nonces; }
  go() { if (this.started) return; this.started = true; this.live = true; this.t0 = performance.now(); this.m.tStart = this.t0; for (const l of this.links.values()) l.tTok = this.t0; this.o.onGo(this.cfg); this.log("go seed " + this.cfg.seedHex.slice(0, 16)); }
  // ---- receive (in-app impairment shim on the receiver: loss, then delay rtt/2 +- jitter)
  impair(L, u8) { L.rx.pkts++; L.rx.bytes += u8.length; const I = this.imp; if (I.loss && Math.random() < I.loss) { L.rx.dropped++; return; } const d = I.rtt / 2 + (I.jit ? (Math.random() * 2 - 1) * I.jit : 0); if (d > 0.5) setTimeout(() => this.onDatagram(L, u8), d); else this.onDatagram(L, u8); }
  onDatagram(L, u8) { if (L.dead) return; let q; try { q = decAny(u8); } catch (e) { L.rx.bad++; return; } const now = performance.now(); L.lastRecv = now;
    if (ACK_OH[L.via] != null && this.player && this.o.ackBudget !== false) queueMicrotask(() => this.echo(L, q.t));
    if (q.t === T_PING) { L.sendG(new W().u8(T_PONG).u32(q.ts).done(), "ping"); return; } if (q.t === T_PONG) { const r = (now - q.ts / 10) ; if (r >= 0 && r < 10000) L.pingRtt = L.pingRtt == null ? r : .7 * L.pingRtt + .3 * r; return; }
    if (q.t === T_MESH) { L.ack = Math.max(L.ack, q.ack); L.rFrame = Math.max(L.rFrame, q.frame); L.rAdv = q.adv; L.lAdv = this.frame - q.frame; if (L.remote < this.N) { this.ingest(L.remote, q.start, q.vals, q.frame, q.adv, "direct"); if (q.hash) this.onHash(L.remote, q.hash); } if (q.sigs) for (const s of q.sigs) this.onSig(s); return; }
    if (q.t === T_UP) { // a node attached to this star
      if (!this.isStar || this.failStar) return;
      if (!q.ackv.length) { if (L.remote < this.N) this.ingest(L.remote, q.start, q.vals, q.frame, q.adv, "star"); return; } // two-path copy from a node attached elsewhere: relay it, do not attach
      const a = this.attached.get(L.remote) || { ackv: [], last: 0, lastB: -1e9, sent: new Int32Array(this.N).fill(-1), hsent: new Int32Array(this.N).fill(-1), sigq: [] }; a.ackv = q.ackv; a.last = now; this.attached.set(L.remote, a);
      if (L.remote < this.N) { this.ingest(L.remote, q.start, q.vals, q.frame, q.adv, "star"); if (q.hash) this.onHash(L.remote, q.hash); } if (q.sigs) for (const s of q.sigs) this.onSig(s); return; }
    if (q.t === T_BUNDLE) { if (L.remote !== this.star && !this.isStar) { /* late bundle from a previous star: still valid, dedup handles it */ }
      if (L.remote === this.star) { if (this.pendFail && this.pendFail.to === L.remote) { this.pendFail.gapMs = +(now - this.pendFail.lastOld).toFixed(1); this.pendFail.firstBundleMs = +(now - this.pendFail.t).toFixed(1); this.failovers.push(this.pendFail); this.log("re-attached to star " + L.remote + " after " + this.pendFail.gapMs + " ms gap"); this.pendFail = null; } this.lastBundle = now; this.starAck = Math.max(this.starAck, q.ack); }
      for (const e of q.ents) if (e.o !== this.me && e.o < this.N) { this.ingest(e.o, e.start, e.vals, e.frame, e.adv, "star"); if (e.hash) this.onHash(e.o, e.hash); } for (const s of q.sigs) this.onSig(s); } }
  echo(L, t) { if (L.dead || !L.open) return; const ack = ACK_OH[L.via] ?? 0, now = performance.now();
    const ok = this.o.echo === true && this.live && ((this.topo !== "const" && t === T_MESH && L.remote < this.N) || (this.topo === "const" && t === T_BUNDLE && L.remote === this.star));
    if (ok && now - L.lastSend >= (this.o.echoMinMs ?? 60) && this.send(now, L)) { L.echoes = (L.echoes || 0) + 1; return; }
    L.tokens -= ack; L.tx.ackModel = (L.tx.ackModel || 0) + ack; L.acksAlone = (L.acksAlone || 0) + 1; }
  ingest(p, start, vals, frame, adv, via) { const now = performance.now(); if (frame > this.oFrame[p]) { this.oFrame[p] = frame; this.oAdv[p] = adv; this.oLAdv[p] = this.frame - frame; }
    let fresh = 0; for (let i = 0; i < vals.length; i++) { const t = start + i, v = vals[i]; if (this.inp[p][t] !== -1) { this.m.dupVia[via]++; continue; } this.inp[p][t] = v; fresh++; this.m.firstVia[via]++;
      if (t < this.frame && this.player) { this.m.lateInputs++; if (this.used[p][t] !== v) { this.m.mispredict++; if (t < this.wrongFrom) this.wrongFrom = t; } } }
    while (this.inp[p][this.contig[p] + 1] !== -1) this.contig[p]++;
    if (fresh && this.live) { const t = start + vals.length - 1; this.oAge[p].push((now - this.t0) - (t - this.delay) * 1000 / this.hz); if (this.oAge[p].length > 20000) this.oAge[p].splice(0, 10000); }
    this.verifyPending(); }
  // ---- hashes
  onHash(o, h) { const k = o + ":" + h[0]; if (this.remHash.has(k)) return; this.remHash.set(k, h[1] >>> 0); const lh = this.lastHash[o]; if (!lh || h[0] > lh[0]) this.lastHash[o] = h; this.checkHash(h[0]); }
  checkHash(t) { if (!this.myHash.has(t)) return; for (let o = 0; o < this.N; o++) { const k = o + ":" + t; if (!this.remHash.has(k)) continue; this.m.hashChecks++; const bad = this.myHash.get(t) !== this.remHash.get(k); this.remHash.delete(k); if (bad) { this.m.desyncs++; if (this.m.desyncAt.length < 20) this.m.desyncAt.push(t); this.log("DESYNC at frame " + t + " vs player " + (o + 1)); } } }
  // ---- signatures: origin signs (origin, a, b, SHA-256 of its inputs a..b) every sigEvery seconds; receivers verify once they hold a..b
  async makeSig() { const S = this.sig; if (!S.on || !this.player) return; const b = this.contig[this.me]; if (b - S.lastB < S.every) return; const a = S.lastB + 1; S.lastB = b;
    const msg = await this.sigMsg(this.me, a, b); const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, S.key, msg)); const s = { o: this.me, a, b, sig }; S.mine.push(s); if (S.mine.length > 4) S.mine.shift(); S.out = s; }
  async sigMsg(o, a, b) { const d = new Uint8Array(3 * (b - a + 1)); for (let t = a, i = 0; t <= b; t++, i += 3) { const v = this.inp[o][t]; d[i] = (v >>> 16) & 255; d[i + 1] = (v >>> 8) & 255; d[i + 2] = v & 255; } const h = await sha256(d); const m = new Uint8Array(37); m[0] = o; m[1] = a >> 8; m[2] = a & 255; m[3] = b >> 8; m[4] = b & 255; m.set(h, 5); return m; }
  onSig(s) { const S = this.sig; const key = s.o + ":" + s.a; if (S.q.has(key) || s.o === this.me || s.o >= this.N) return; S.seen = S.seen || new Set(); if (S.seen.has(key)) return; S.seen.add(key); S.q.set(key, { s, t: performance.now() });
    if (this.isStar) for (const a of this.attached.values()) a.sigq.push(s); this.verifyPending(); }
  verifyPending() { const S = this.sig; if (!S.q.size || this.verifying) return; for (const [k, e] of S.q) { if (e.done || this.contig[e.s.o] < e.s.b || !S.pubs.has(e.s.o)) continue; e.done = true; this.verifying = true;
      (async () => { const t0 = performance.now(); const pub = await crypto.subtle.importKey("raw", ub64u(S.pubs.get(e.s.o)), { name: "Ed25519" }, false, ["verify"]); const ok = await crypto.subtle.verify({ name: "Ed25519" }, pub, e.s.sig, await this.sigMsg(e.s.o, e.s.a, e.s.b));
        S.verifyMs.push(performance.now() - t0); if (ok) { S.ok++; S.verified[e.s.o] = Math.max(S.verified[e.s.o], e.s.b); } else { S.bad++; this.log("FORGERY: inputs of player " + (e.s.o + 1) + " frames " + e.s.a + ".." + e.s.b + " fail their signature"); } S.lag = S.lag || []; S.lag.push(performance.now() - e.t); })().finally(() => { this.verifying = false; S.q.delete(k); this.verifyPending(); }); return; } }
  // ---- dropped players (tu-net drop/1): a player whose link is gone (relay "left", closed link) or who sent no input for dropMs
  // is dropped at an agreed input frame D. The lowest live slot still connected ("coordinator") picks D = its latest own input + lead
  // and tells the others ({k:"drop"}); from D on the dropped slot's inputs are NEUTRAL on every peer and its character is driven by the AI.
  dropInit() { if (this.dropAt) return; this.dropAt = new Array(this.NT).fill(-1); this.dropSus = new Map(); this.dropSeen = new Array(this.NT).fill(-1); this.dropLog = []; this.dropLead = +this.o.dropLead || Math.max(45, this.maxRB + 15); }
  dropCoord() { for (let p = 0; p < this.N; p++) if (this.dropAt[p] < 0) return p; return -1; }
  dropDecide(p, why) { const D = this.contig[this.me] + this.dropLead; this.dropApply(p, D, why); for (const L of this.links.values()) if (L.open && L.remote !== p) { try { L.sendCtl({ k: "drop", p, D }); } catch (e) {} } }
  dropApply(p, D, why) { if (p < 0 || p >= this.N || this.dropAt[p] >= 0) return; this.dropAt[p] = D; this.dropFill(p); this.dropLog.push({ slot: p, frame: D, why: why || "agreed" }); this.log("player " + (p + 1) + " dropped: AI takes over from input frame " + D + (why ? " (" + why + ")" : "")); if (this.o.onDrop) this.o.onDrop(p, D); }
  dropFill(p) { const D = this.dropAt[p]; if (D < 0) return; const top = this.contig[this.me] + 2; let changed = false;
    for (let t = Math.max(D, this.contig[p] + 1); t <= top; t++) { if (this.inp[p][t] === -1) { this.inp[p][t] = NEUTRAL; changed = true; } }
    if (this.frame < D) { // before D: share what we have of p (small control messages); real inputs stay authoritative
      const now = performance.now(); this.dropGossipT = this.dropGossipT || []; if (now - (this.dropGossipT[p] || 0) > 400) { this.dropGossipT[p] = now; const st = this.contig[p] + 1, vals = []; for (let t = st; t < D && t < st + 240; t++) vals.push(this.inp[p][t]);
        if (vals.some((v) => v !== -1)) for (const L of this.links.values()) if (L.open && L.remote !== p && !(this.dropAt[L.remote] >= 0)) { try { L.sendCtl({ k: "dropinp", p, s: st, v: vals }); } catch (e) {} } } }
    { const now = performance.now(); this.dropApplyT = this.dropApplyT || []; if (!this.dropApplyT[p]) this.dropApplyT[p] = now; // a stalled sim never reaches D, so gaps before D are closed by wall clock once gossip had time
      if (this.frame >= D || now - this.dropApplyT[p] > (this.o.dropFillMs || 1500)) for (let t = this.contig[p] + 1; t < D; t++) if (this.inp[p][t] === -1) this.inp[p][t] = NEUTRAL; }
    const c0 = this.contig[p]; while (this.inp[p][this.contig[p] + 1] !== -1) this.contig[p]++;
    if (this.player && this.contig[p] > c0) for (let t = c0 + 1; t <= this.contig[p] && t < this.frame; t++) if (this.used[p][t] !== undefined && this.used[p][t] !== this.inp[p][t] && t < this.wrongFrom) this.wrongFrom = t; }
  dropCheck(now) { if (!this.live || !this.player || this.o.dropOff) return; this.dropInit(); if (this.dropAt[this.me] >= 0) return;
    for (let p = 0; p < this.N; p++) { if (p === this.me) continue; const c = this.contig[p]; if (c !== this.dropSeen[p]) { this.dropSeen[p] = c; this.dropSeenT = this.dropSeenT || []; this.dropSeenT[p] = now; } }
    for (let p = 0; p < this.N; p++) if (this.dropAt[p] >= 0) this.dropFill(p);
    const coord = this.dropCoord();
    for (let p = 0; p < this.N; p++) { if (p === this.me || this.dropAt[p] >= 0) continue; const L = this.links.get(p);
      const gone = L && L.dead && now - (L.tDead || now) > (this.o.dropGraceMs || 1500), silent = this.dropSeenT && this.dropSeenT[p] && now - this.dropSeenT[p] > (this.o.dropMs || 6000);
      if (!(gone || silent) && !this.dropSus.has(p)) continue;
      if (!this.dropSus.has(p)) this.dropSus.set(p, { t: now, why: gone ? "link closed" : "no inputs" });
      if (coord === this.me) { if (now - this.dropSus.get(p).t > (this.o.dropSettleMs || 700)) { this.dropDecide(p, this.dropSus.get(p).why); this.dropSus.delete(p); } }
      else if (coord >= 0 && now - (this.dropSusSent && this.dropSusSent[p] || 0) > 1000) { const C = this.links.get(coord); if (C && C.open) { try { C.sendCtl({ k: "dropsus", p }); } catch (e) {} } this.dropSusSent = this.dropSusSent || []; this.dropSusSent[p] = now; } } }
  confirmed() { let c = Infinity; for (let p = 0; p < this.N; p++) c = Math.min(c, this.contig[p] + 1); return c; }
  inputsFor(f) { const a = new Array(this.N); for (let p = 0; p < this.N; p++) { let v = this.inp[p][f]; if (v === -1) { v = this.inp[p][this.contig[p]] & ~(BTN.fire | BTN.jump); this.m.predicted++; } this.used[p][f] = v; a[p] = v; } return a; }
  advance() { const o = this.o;
    if (this.wrongFrom < this.frame) { const t0 = performance.now(), from = this.wrongFrom, depth = this.frame - from; this.resim = true; o.load(this.snaps.get(from));
      for (let f = from; f < this.frame; f++) { if (f > from) this.snaps.set(f, o.save()); o.sim(this.inputsFor(f), f); } this.resim = false; this.wrongFrom = Infinity;
      this.m.rollbacks++; this.m.rbDepthSum += depth; this.m.rbDepthMax = Math.max(this.m.rbDepthMax, depth); this.m.resimMs.push(performance.now() - t0); }
    if (this.frame - this.confirmed() >= this.maxRB) { this.m.stalls++; return false; }
    const t1 = performance.now(); this.snaps.set(this.frame, o.save()); o.sim(this.inputsFor(this.frame), this.frame); this.m.frameMs.push(performance.now() - t1); this.frame++;
    const C = Math.min(this.confirmed(), this.frame - 1);
    while (this.hashed <= C) { const f = this.hashed, s = this.snaps.get(f); if (!s) { this.hashed++; continue; } const h = o.hash(s) >>> 0; this.trace.push(h); if (f % this.hashEvery === 0) { this.myHash.set(f, h); this.hq = f; this.checkHash(f); } this.hashed++; }
    for (const k of this.snaps.keys()) if (k < Math.min(C, this.hashed)) this.snaps.delete(k);
    return true; }
  tick(now) { if (!this.live) return; const tk0 = performance.now(), per = 1000 / this.hz;
    if (this.player) { let target = Math.floor((now - this.t0) / per); if (target - this.frame > 12) { this.t0 += (target - this.frame - 12) * per; this.m.slips++; target = this.frame + 12; }
      let n = 0; while (this.frame < target && n < 8) { const lt = this.frame + this.delay; if (this.inp[this.me][lt] === -1) { this.inp[this.me][lt] = this.o.sample(lt) >>> 0; this.contig[this.me] = lt; } if (!this.advance()) break; n++; }
      if (n) this.m.tickMs.push(performance.now() - tk0); this.timeSync(now); this.makeSig(); }
    else this.frame = Math.floor((now - this.t0) / per);
    this.health(now); this.dropCheck(now); this.send(now); this.ping(now); }
  timeSync(now) { if (now - (this.lastSync || 0) < 500) return; this.lastSync = now; let worst = 0;
    for (let p = 0; p < this.N; p++) { if (p === this.me || this.oFrame[p] < 0) continue; const d = (this.oLAdv[p] - this.oAdv[p]) / 2; if (d > worst) worst = d; }
    if (worst >= 1) { const k = Math.min(3, Math.floor(worst)); this.t0 += k * 1000 / this.hz; this.m.syncWaits += k; } }
  ping(now) { if (now - (this.lastPing || 0) < (this.o.pingMs || 5000)) return; this.lastPing = now; for (const L of this.links.values()) if (L.open && (this.starInfo.get(L.remote) || this.isStar)) L.sendG(new W().u8(T_PING).u32(Math.round(now * 10) >>> 0).done(), "ping"); }
  // ---- star selection / health (self-healing): lowest-RTT healthy star with an open link; fail over when its bundles stop
  needStar() { if (!this.player) return false; if (this.topo === "const") return true; for (let r = 0; r < this.N; r++) if (r !== this.me && !(this.links.get(r) && this.links.get(r).open)) return true; return false; }
  pickStar(now) { let best = -1, br = 1e18; for (const [s, isS] of this.starInfo) { if (!isS || s === this.me) continue; const L = this.links.get(s); if (!L || !L.open || L.dead) continue; if ((this.bad.get(s) || 0) > now) continue; const r = L.rtt() + s * 1e-3; if (r < br) { br = r; best = s; } } return best; }
  backupStar(now) { let best = -1, br = 1e18; for (const [s, isS] of this.starInfo) { if (!isS || s === this.me || s === this.star) continue; const L = this.links.get(s); if (!L || !L.open || L.dead || (this.bad.get(s) || 0) > now) continue; const r = L.rtt() + s * 1e-3; if (r < br) { br = r; best = s; } } return best; }
  health(now) { if (!this.needStar()) return; const fm = this.o.failMs || 750;
    if (this.star >= 0) { const L = this.links.get(this.star); const silent = this.live && this.lastBundle && now - this.lastBundle > fm; if (!L || !L.open || L.dead || silent) { if (L && L.open && !L.dead && this.backupStar(now) < 0) { if (!this.keptStar) this.log("star " + this.star + " silent " + (now - this.lastBundle).toFixed(0) + " ms, no other star: keeping it"); this.keptStar = (this.keptStar || 0) + 1; this.lastBundle = now; return; } this.bad.set(this.star, now + 15000); const old = this.star; this.star = this.pickStar(now); this.log("star " + old + (silent ? " silent " + (now - this.lastBundle).toFixed(0) + " ms" : " lost") + " -> " + this.star);
        this.pendFail = { from: old, to: this.star, t: now, lastOld: this.lastBundle || now, detectMs: +(now - (this.lastBundle || now)).toFixed(1) }; this.lastBundle = now; this.starAck = -1; } }
    else { this.star = this.pickStar(now); if (this.star >= 0) { this.log("attached to star " + this.star); this.lastBundle = now; } } }
  // ---- send: mesh packets to direct players, an up packet to the star, bundles if this node is a star
  send(now, eL = null) { const latest = this.player ? this.contig[this.me] : -1, oh0 = this.o.overhead, needStar = this.needStar(), isConst = this.topo === "const";
    const sigOut = this.sig.out; let sigUsed = false, sent = false;
    if (this.player && latest >= 0) {
      const v = this.inp[this.me][latest], pv = this.inp[this.me][latest - 1], critical = (v & (BTN.fire | BTN.jump)) !== 0 || ((v >>> 6) & 15) !== ((pv >>> 6) & 15);
      const meshTargets = []; for (const L of this.links.values()) if (L.open && L.remote < this.N) meshTargets.push(L);
      const bw = this.o.bw / Math.max(1, isConst ? 1 : meshTargets.length + (needStar ? 1 : 0));
      if (!isConst) for (const L of meshTargets) { if (eL && L !== eL) continue; const ack = ACK_OH[L.via], rl = ack != null && this.o.ackBudget !== false, oh = rl ? WIRE_OH[L.via] : oh0;
        L.tokens = Math.min(L.tokens + (now - L.tTok) * bw / 1000, 3 * (oh + 24) + (rl ? ack : 0)); L.tTok = now;
        const changed = latest > L.lastSentT && v !== L.lastSentV, due = now - L.lastSend >= Math.max(this.o.hbMs, 1000 * (oh + (rl ? ack : 0) + 20) / bw);
        if (eL ? L.tokens < oh + 12 - ack : rl ? !((changed && L.tokens >= 2 * (oh + 20) + ack) || due) : !((changed && L.tokens >= oh + 12) || due)) continue; // heartbeat stretches so N-1 links fit the per-peer budget
        const start = Math.max(L.ack + 1, 0), end = Math.min(latest, start + this.win - 1), vals = []; for (let t = start; t <= end; t++) vals.push(this.inp[this.me][t]);
        const hs = this.hq >= 0 && L.hqSent !== this.hq ? [this.hq, this.myHash.get(this.hq)] : null; const u = encMesh({ frame: this.frame, adv: this.frame - Math.max(0, L.rFrame), ack: this.contig[L.remote] ?? -1, start, vals, sig: null, hash: hs }); const w = L.sendG(u, eL ? "echo" : "mesh"); if (w) { sent = true; if (hs) L.hqSent = hs[0]; L.tokens -= w; L.lastSend = now; L.lastSentT = latest; L.lastSentV = v; } }
      else if (!eL && critical && latest > this.sentDirectT && this.o.twoPath === "direct") { this.sentDirectT = latest; this.m.critical++; // two-path: critical frames also go direct (short span)
        for (const L of meshTargets) { const start = Math.max(latest - 3, 0), vals = []; for (let t = start; t <= latest; t++) vals.push(this.inp[this.me][t]); L.sendG(encMesh({ frame: this.frame, adv: this.frame - Math.max(0, L.rFrame), ack: -1, start, vals }), "direct2"); } }
      if (needStar && this.star >= 0 && (!eL || eL === this.links.get(this.star))) { const L = this.links.get(this.star), ack = ACK_OH[L.via], rl = ack != null && this.o.ackBudget !== false, oh = rl ? WIRE_OH[L.via] : oh0;
        L.tokens = Math.min(L.tokens + (now - L.tTok) * bw / 1000, 3 * (oh + 30) + (rl ? ack : 0)); L.tTok = now;
        const changed = latest > L.lastSentT && v !== L.lastSentV, due = now - L.lastSend >= (rl ? Math.max(this.o.hbMs, 1000 * (oh + 30) / Math.max(100, bw - ack * 1000 / (this.o.starGapRelayMs ?? 320) - 25)) : this.o.hbMs); // 443: the bundles this node receives cost it one ACK each (+~25 B/s pings)
        if (eL ? L.tokens >= oh + 16 - ack : rl ? (changed && L.tokens >= 2 * (oh + 26) + ack) || due || (sigOut && !sigUsed) : (changed && L.tokens >= oh + 16) || due || (sigOut && !sigUsed)) { const start = Math.max(this.starAck + 1, 0), end = Math.min(latest, start + this.win - 1), vals = []; for (let t = start; t <= end; t++) vals.push(this.inp[this.me][t]);
          const ackv = Array.from(this.contig); const sig = sigOut && !sigUsed ? sigOut : null; const hs = this.hq >= 0 && L.hqSent !== this.hq ? [this.hq, this.myHash.get(this.hq)] : null; const u = encUp({ frame: this.frame, adv: this.advVsMin(), ackv, start, vals, sig, hash: hs }); const w = L.sendG(u, eL ? "echo-up" : "up"); if (w) sent = true; if (w && hs) L.hqSent = hs[0];
          if (w) { L.tokens -= w; L.lastSend = now; L.lastSentT = latest; L.lastSentV = v; if (sig) { sigUsed = true; this.sig.sigBytes += 5 + SIGLEN; } }
          // two-path (default): a critical frame (fire/jump/direction change) is also sent to the next-best star, at most n2pHz per second,
          // paid from the same token bucket; receivers dedup by (origin, frame) and the first arrival wins
          const B2 = !eL && this.o.twoPath === "star" && critical && latest > this.sentDirectT && now - (this.last2p || 0) >= 1000 / (this.o.n2pHz || 2) ? this.backupStar(now) : -1;
          if (w && B2 >= 0 && L.tokens >= oh + 16) { const LB = this.links.get(B2); const n2 = Math.min(vals.length, 4), u2 = encUp({ frame: this.frame, adv: this.advVsMin(), ackv: [], start: latest - n2 + 1, vals: vals.slice(-n2) }); const w2 = LB.sendG(u2, "up2"); if (w2) { L.tokens -= w2; this.sentDirectT = latest; this.last2p = now; this.m.critical++; } } } } }
    if (sigUsed) this.sig.out = null;
    if (!eL && this.isStar && !this.failStar) this.sendBundles(now); return sent; }
  advVsMin() { let m = Infinity; for (let p = 0; p < this.N; p++) if (p !== this.me && this.oFrame[p] >= 0) m = Math.min(m, this.oFrame[p]); return m === Infinity ? 0 : this.frame - m; }
  sendBundles(now) { const gap = this.o.starGapMs ?? 40; let pushed = false;
    // inter-star: every star also attaches to the other stars, so stars exchange all origins and players on different stars still see each other
    for (const L of this.links.values()) { if (!L.open || !this.starInfo.get(L.remote) || now - (L.lastUpS || 0) < this.o.hbMs / 2) continue; L.lastUpS = now; L.sendG(encUp({ frame: this.frame, adv: 0, ackv: Array.from(this.contig), start: 0, vals: [] }), "star-up"); }
    for (const [r, a] of this.attached) { if (now - a.last > 3000) continue; const L = this.links.get(r); if (!L || !L.open) continue;
      let fresh = false; const ents = []; for (let o = 0; o < this.N; o++) { if (o === r) continue; const top = this.contig[o]; if (top < 0) continue; const known = Math.max(a.ackv[o] ?? -1, a.sent[o]); if (top > known) fresh = true;
        const start = Math.max((a.ackv[o] ?? -1) + 1, 0); if (start > top) continue; const end = Math.min(top, start + this.win - 1), vals = []; for (let t = start; t <= end; t++) vals.push(this.inp[o][t]);
        if (this.o.forge && o !== this.me && now - (this.lastForge || 0) > 3000 && vals.length > 2) { this.lastForge = now; vals[vals.length - 1] ^= 0x010000; this.inp[o][top] = vals[vals.length - 1]; this.relay.forged++; this.log("TEST: star forged an input of player " + (o + 1) + " at frame " + top); }
        const hh = o === this.me ? (this.hq >= 0 ? [this.hq, this.myHash.get(this.hq)] : null) : this.lastHash[o]; const hsend = hh && a.hsent[o] !== hh[0] ? hh : null; ents.push({ o, frame: o === this.me ? this.frame : Math.max(0, this.oFrame[o]), adv: o === this.me ? this.advVsMin() : this.oAdv[o], start, vals, hash: hsend }); }
      const gapL = ACK_OH[L.via] != null && this.o.ackBudget !== false ? (this.o.starGapRelayMs ?? 320) : gap;
      const due = now - a.lastB >= Math.max(this.o.hbMs, gapL), sigs = a.sigq.splice(0, 4); if (!(((fresh || sigs.length) && now - a.lastB >= gapL) || due)) { a.sigq.unshift(...sigs); continue; }
      if (this.sig.on && this.player && this.sig.out) { sigs.push(this.sig.out); pushed = true; }
      const u = encBundle({ frame: this.frame, ack: this.contig[r] ?? -1, ents: r < this.N ? ents : ents, sigs }); const w = L.sendG(u, "bundle"); if (w) { a.lastB = now; for (const e of ents) { a.sent[e.o] = Math.max(a.sent[e.o], e.start + e.vals.length - 1); if (e.hash) a.hsent[e.o] = e.hash[0]; } this.relay.bundles++; this.relay.bundleBytes += u.length; this.relay.entries += ents.length; } }
    if (pushed) { this.sig.sigBytes += 5 + SIGLEN; this.sig.out = null; } }
  async pollStats() { for (const L of this.links.values()) await L.poll(); }
  markStats() { for (const L of this.links.values()) L.stats0 = { wire: L.wire ? { ...L.wire } : null, tx: JSON.parse(JSON.stringify(L.tx)), rx: { ...L.rx } }; this.mark = { t: performance.now(), relay: { ...this.relay }, sigBytes: this.sig.sigBytes }; }
  metrics() { const now = performance.now(), M0 = this.mark || { t: this.m.tStart, relay: { bundles: 0, bundleBytes: 0, entries: 0 }, sigBytes: 0 }, secs = Math.max(.001, (now - M0.t) / 1000);
    const pc = (a, f) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(f * s.length))].toFixed(3); }, mean = (a) => a.length ? +(a.reduce((p, c) => p + c, 0) / a.length).toFixed(3) : null;
    const links = [...this.links.values()].map((L) => { const s0 = L.stats0 || { tx: { pkts: 0, bytes: 0, modelWire: 0, byType: {} }, rx: { pkts: 0, bytes: 0 }, wire: null }, w = L.wire, w0 = s0.wire, dt = w && w0 ? (w.t - w0.t) / 1000 : 0;
      const byType = {}; for (const [k, b] of Object.entries(L.tx.byType)) { const b0 = s0.tx.byType[k] || { pkts: 0, bytes: 0, wire: 0 }; byType[k] = { pktRate: +((b.pkts - b0.pkts) / secs).toFixed(2), payloadBps: +((b.bytes - b0.bytes) / secs).toFixed(1), modelWireBps: +((b.wire - b0.wire) / secs).toFixed(1) }; }
      return { remote: L.remote, via: L.via || null, pathsUpMs: L.pathT || {}, switches: L.switches || 0, wireOh: WIRE_OH[L.via] ?? null, open: L.open, dead: L.dead, setupMs: L.tOpen ? +(L.tOpen - L.tCreate).toFixed(1) : null, rttMs: L.rttMs, pingRttMs: L.pingRtt != null ? +L.pingRtt.toFixed(1) : null, dtls: L.dtls, cand: L.cand,
        payloadBpsTx: +((L.tx.bytes - s0.tx.bytes) / secs).toFixed(1), modelAckBpsTx: +(((L.tx.ackModel || 0) - (s0.tx.ackModel || 0)) / secs).toFixed(1), echoes: L.echoes || 0, acksAlone: L.acksAlone || 0, payloadBpsRx: +((L.rx.bytes - s0.rx.bytes) / secs).toFixed(1), modelWireBpsTx: +((L.tx.modelWire - s0.tx.modelWire) / secs).toFixed(1), pktRateTx: +((L.tx.pkts - s0.tx.pkts) / secs).toFixed(2), rxDropped: L.rx.dropped, byType,
        measured: w && w0 && dt > 0 ? { secs: +dt.toFixed(1), wireBpsTx: w.wireSent != null ? +((w.wireSent - w0.wireSent) / dt).toFixed(1) : null, wireBpsRx: w.wireRecv != null ? +((w.wireRecv - w0.wireRecv) / dt).toFixed(1) : null, udpPayloadBpsTx: +((w.udpBytesSent - w0.udpBytesSent) / dt).toFixed(1), pktRateTx: w.pktsSent != null ? +((w.pktsSent - w0.pktsSent) / dt).toFixed(2) : null } : null }; });
    const sum = (f) => +links.reduce((p, l) => p + (f(l) || 0), 0).toFixed(1); const rxModel = (l) => l.payloadBpsRx; // receive-side model is computed by the harness from the senders
    const ages = this.oAge.map((a, p) => p === this.me ? null : (() => { const g = a.slice(Math.floor(a.length * .1)); return { mean: mean(g), p50: pc(g, .5), p95: pc(g, .95), max: pc(g, 1), n: g.length }; })());
    return { version: NET_VERSION, proto: PROTO, build: this.o.build || null, incompat: this.incompat || null, slot: this.me, player: this.player, isStar: this.isStar, topo: this.topo, peers: this.N, nodes: this.NT, hz: this.hz, delay: this.delay, maxRB: this.maxRB, bw: this.o.bw, hbMs: this.o.hbMs, overheadModel: this.o.overhead, impair: this.imp, secs: +secs.toFixed(1), frame: this.frame, confirmed: this.confirmed(), hashedFrames: this.trace.length,
      perPeer: { payloadBpsTx: sum((l) => l.payloadBpsTx), payloadBpsRx: sum(rxModel), modelWireBpsTx: sum((l) => l.modelWireBpsTx), modelAckBpsTx: sum((l) => l.modelAckBpsTx), measuredWireBpsTx: sum((l) => l.measured && l.measured.wireBpsTx), measuredWireBpsRx: sum((l) => l.measured && l.measured.wireBpsRx), pktRateTx: sum((l) => l.pktRateTx) },
      rollbacks: this.m.rollbacks, rollbacksPerSec: +(this.m.rollbacks / ((now - this.m.tStart) / 1000)).toFixed(2), rbDepthMean: this.m.rollbacks ? +(this.m.rbDepthSum / this.m.rollbacks).toFixed(2) : 0, rbDepthMax: this.m.rbDepthMax, resimMs: { mean: mean(this.m.resimMs), p95: pc(this.m.resimMs, .95), max: pc(this.m.resimMs, 1) },
      frameSimMs: { p50: pc(this.m.frameMs, .5), p95: pc(this.m.frameMs, .95), p99: pc(this.m.frameMs, .99), max: pc(this.m.frameMs, 1) }, tickMs: { p50: pc(this.m.tickMs, .5), p95: pc(this.m.tickMs, .95), p99: pc(this.m.tickMs, .99), max: pc(this.m.tickMs, 1), over41_667: this.m.tickMs.filter((x) => x > 41.667).length, n: this.m.tickMs.length },
      stalls: this.m.stalls, slips: this.m.slips, syncWaitFrames: this.m.syncWaits, predictedInputs: this.m.predicted, mispredicted: this.m.mispredict, lateInputs: this.m.lateInputs, hashChecks: this.m.hashChecks, desyncs: this.m.desyncs, desyncAt: this.m.desyncAt, inputAgeMs: ages,
      firstVia: this.m.firstVia, dupVia: this.m.dupVia, criticalFrames: this.m.critical, star: this.star, failovers: this.failovers, attached: [...this.attached.keys()],
      relay: { bundles: this.relay.bundles - M0.relay.bundles, bundleBps: +((this.relay.bundleBytes - M0.relay.bundleBytes) / secs).toFixed(1), meanEntries: this.relay.bundles ? +(this.relay.entries / this.relay.bundles).toFixed(2) : 0, forged: this.relay.forged },
      sig: { alg: this.sig.alg, on: this.sig.on, everyFrames: this.sig.every, ok: this.sig.ok, bad: this.sig.bad, sigBytesPerSecTx: +((this.sig.sigBytes - M0.sigBytes) / secs).toFixed(1), verifyMs: { mean: mean(this.sig.verifyMs), max: pc(this.sig.verifyMs, 1) }, verifyLagMs: this.sig.lag ? { mean: mean(this.sig.lag), max: pc(this.sig.lag, 1) } : null, verifiedTo: Array.from(this.sig.verified) },
      transport: this.rl ? this.rl.info() : null, cfg: this.cfg ? { seedHex: this.cfg.seedHex, seed: this.cfg.seed, commits: this.cfg.commits, nonces: this.cfg.nonces, teams: this.cfg.teams, coins: this.cfg.coins, chars: this.cfg.chars } : null, links }; }
}
