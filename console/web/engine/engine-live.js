// Page-side client for engine-worker.js: request/response over the resident protocol, HMAC-authenticated live STEPs.
const hex = (b) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const enc = new TextEncoder();
export class EngineLive {
  constructor(base = "engine/") { this.base = base; this.queue = []; this.busy = null; this.seq = 0; this.open = false; }
  async start(extraFiles = []) {
    const bytes = async (u) => new Uint8Array(await (await fetch(this.base + u)).arrayBuffer());
    const files = await Promise.all(["fabric.pnrg", "archive.key", "fabric.cert", "fabric.pub"].map(async n => [n, await bytes("model/" + n)]));
    for (const [name, url] of extraFiles) files.push([name, await bytes(url)]);
    this.keyBytes = crypto.getRandomValues(new Uint8Array(32)); files.push(["live.key", this.keyBytes]);
    this.hmacKey = await crypto.subtle.importKey("raw", this.keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    this.sab = new SharedArrayBuffer(8 + 16384); this.ctrl = new Int32Array(this.sab, 0, 2); this.data = new Uint8Array(this.sab, 8);
    this.w = new Worker(new URL("./engine-worker.js", import.meta.url), { type: "module" });
    const ready = new Promise((res, rej) => { this.w.onmessage = (ev) => this.onMsg(ev.data, res); this.w.onerror = (e) => rej(e.message || e); });
    this.w.postMessage({ type: "init", sab: this.sab, files });
    this.readyLine = await ready; return this.readyLine;
  }
  onMsg(m, ready) {
    if (m.type === "ready") ready(m.line);
    else if (m.type === "result" && this.busy) { const b = this.busy; this.busy = null; b.resolve({ rc: m.rc, out: m.out, err: m.err, ms: performance.now() - b.t }); this.pump(); }
    else if (m.type === "exit") { this.exited = m.detail; }
  }
  cmd(line) { return new Promise((resolve) => { this.queue.push({ line, resolve }); this.pump(); }); }
  pump() {
    if (this.busy || !this.queue.length) return;
    const b = this.queue.shift(); this.busy = b; b.t = performance.now();
    const bytes = enc.encode(b.line + "\n"); this.data.set(bytes); Atomics.store(this.ctrl, 1, bytes.length); Atomics.store(this.ctrl, 0, 1); Atomics.notify(this.ctrl, 0);
  }
  async load(id, zlib, zsig) { return this.cmd("LOAD " + id + " zlib " + JSON.stringify("/m/" + zlib) + " " + JSON.stringify("/m/" + zsig)); }
  async openLive(id) {
    const r = await this.cmd("OPENLIVE " + id + " " + JSON.stringify("/m/live.key"));
    if (r.rc !== 0) throw new Error("OPENLIVE " + r.err);
    const [nonce, binding, seq] = new TextDecoder().decode(r.out).trim().split(" ");
    Object.assign(this, { nonce, binding, liveId: id, seq: +seq, open: true }); return r;
  }
  async step(payload) {
    const body = "QUALIA/live-event/v1\n" + this.nonce + "\n" + this.binding + "\n" + this.liveId + "\n" + this.seq + "\n" + payload;
    const mac = hex(await crypto.subtle.sign("HMAC", this.hmacKey, enc.encode(body)));
    const r = await this.cmd("STEP " + this.liveId + " " + this.seq + " " + mac + " " + JSON.stringify(payload));
    if (r.rc === 0) this.seq++;
    return r;
  }
  async close() { if (this.open) { await this.cmd("CLOSELIVE " + this.liveId); this.open = false; } }
}
export async function sha256hex(u8) { return hex(await crypto.subtle.digest("SHA-256", u8)); }
