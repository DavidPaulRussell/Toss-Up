// TOSS UP v1.0.0-MVP: v2.44 native244 (Emscripten wasm) running its unmodified --resident protocol in a Worker.
// stdin is fed synchronously from a SharedArrayBuffer (Atomics.wait), stdout is parsed into RESULT frames.
let ctrl, data, M;
const inbuf = []; let delivered = false;
function input() {
  if (inbuf.length === 0) {
    if (delivered) { delivered = false; return undefined; }       // end the current read() with what we gave it
    while (Atomics.load(ctrl, 0) === 0) Atomics.wait(ctrl, 0, 0);  // block until the page posts a command
    const n = Atomics.load(ctrl, 1);
    for (let i = 0; i < n; i++) inbuf.push(data[i]);
    Atomics.store(ctrl, 0, 0); Atomics.notify(ctrl, 0);
  }
  delivered = true; return inbuf.shift();
}
let out = [], want = null;
function onByte(b) {
  if (b === null) return;
  out.push(b);
  for (;;) {
    if (!want) {
      const nl = out.indexOf(10); if (nl < 0) return;
      const line = new TextDecoder().decode(new Uint8Array(out.slice(0, nl))); out = out.slice(nl + 1);
      if (line.startsWith("READY")) { postMessage({ type: "ready", line }); continue; }
      const m = /^RESULT (-?\d+) (\d+) (\d+)$/.exec(line);
      if (!m) { postMessage({ type: "noise", line }); continue; }
      want = { rc: +m[1], o: +m[2], e: +m[3] };
    }
    if (out.length < want.o + want.e) return;
    const o = new Uint8Array(out.slice(0, want.o)), e = new TextDecoder().decode(new Uint8Array(out.slice(want.o, want.o + want.e)));
    out = out.slice(want.o + want.e);
    postMessage({ type: "result", rc: want.rc, out: o, err: e }, [o.buffer]); want = null;
  }
}
onmessage = async (ev) => {
  const msg = ev.data;
  if (msg.type !== "init") return;
  ctrl = new Int32Array(msg.sab, 0, 2); data = new Uint8Array(msg.sab, 8);
  const { default: create } = await import("./native244.mjs");
  M = await create({
    preRun: [(m) => { m.FS.init(input, onByte, (b) => {}); m.FS.mkdir("/m"); for (const [n, bytes] of msg.files) m.FS.writeFile("/m/" + n, bytes); }],
    noInitialRun: true, print: () => {}, printErr: () => {},
  });
  postMessage({ type: "loaded" });
  try { M.callMain(["--resident", "/m/fabric.pnrg", "/m/archive.key", "/m/fabric.cert", "/m/fabric.pub"]); }
  catch (e) { postMessage({ type: "exit", detail: String(e && (e.status ?? e)) }); }
};
