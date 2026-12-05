const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const net = require("net");
const path = require("path");
const { spawnSync } = require("child_process");
const enc = require("../lib/encoding");
const vf = require("../lib/valfmt");
const { OpenOcdTcl } = require("../lib/openocd");
const lw = require("../lib/livewatch");
const { DebugController } = require("../lib/debugsession");

const have = (c) => spawnSync("which", [c]).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- codifiche ----------
test("codifiche: rilevamento, decodifica e codifica (UTF-8, BOM, UTF-16, Windows-1252, cirillico, giapponese)", () => {
  const txt = "Città è già — ñ €\nsecondo";
  for (const id of ["utf8", "utf8bom", "utf16le", "utf16be", "windows-1252"]) {
    const t = id === "windows-1252" ? "Città è già ñ €" : txt;
    const b = enc.encode(t, id);
    const d = enc.detect(b);
    assert.equal(d.id, id === "windows-1252" ? "windows-1252" : id, "rilevata " + id);
    assert.equal(enc.decode(b, d.id), t, "round-trip " + id);
  }
  assert.equal(enc.detect(Buffer.from("solo ascii")).id, "utf8");
  assert.equal(enc.detect(Buffer.from([0x63, 0x61, 0x66, 0xe9])).id, "windows-1252"); // "café" in Latin-1: non e' UTF-8 valido
  // UTF-16 senza BOM
  const nb = Buffer.from("hello world, senza BOM", "utf16le");
  assert.equal(enc.detect(nb).id, "utf16le");
  assert.equal(enc.looksBinary(nb), false);
  assert.equal(enc.looksBinary(Buffer.from([1, 2, 0, 3, 4, 0, 5])), true);
  for (const [id, t] of [["windows-1251", "Привет, мир"], ["shift_jis", "日本語テキスト"], ["gbk", "中文文本"], ["euc-kr", "한국어"], ["iso-8859-15", "€uro"]]) assert.equal(enc.decode(enc.encode(t, id), id), t, id);
  assert.equal(enc.canRepresent("日本", "windows-1252"), false);
  assert.equal(enc.canRepresent("caffè", "windows-1252"), true);
  assert.throws(() => enc.decode(Buffer.from("x"), "nessuna"), /non supportata/);
  assert.ok(enc.ENCODINGS.every(([id]) => id === "utf8bom" || id === "utf16be" || id === "utf16le" || id === "utf8" || require("iconv-lite").encodingExists(id)), "tutti gli id proposti esistono");
});

// ---------- formati ----------
test("valfmt: esadecimale, decimale, binario, ottale, carattere, float, array, dump", () => {
  assert.equal(vf.formatScalar([0xfe, 0xff, 0xff, 0xff], "dec"), "-2");
  assert.equal(vf.formatScalar([0xfe, 0xff, 0xff, 0xff], "udec"), "4294967294");
  assert.equal(vf.formatScalar([0xfe, 0xff, 0xff, 0xff], "hex"), "0xfffffffe");
  assert.equal(vf.formatScalar([5], "bin"), "0b00000101");
  assert.equal(vf.formatScalar([8, 0], "oct"), "010");
  assert.equal(vf.formatScalar([65], "char"), "65  'A'");
  assert.equal(vf.formatScalar([0, 0, 0xc0, 0x3f], "float"), "1.5");
  assert.equal(vf.formatScalar([0, 0, 0, 0, 0, 0, 0xf8, 0x3f], "float"), "1.5");
  assert.equal(vf.formatScalar([0xcd, 0xcc, 0xcc, 0x3d], "float"), "0.100000001");
  assert.equal(vf.formatScalar([0x80, 0x7f], "dec"), "32640");
  assert.equal(vf.formatScalar([1], "natural", { kind: "bool" }), "true");
  assert.equal(vf.formatScalar([0x10, 0x20, 0, 0, 0, 0, 0, 0], "natural", { kind: "ptr" }), "0x0000000000002010");
  assert.equal(vf.formatScalar([0xff], "natural", { kind: "int" }), "-1");
  assert.equal(vf.formatScalar([0xff], "natural", { kind: "uint" }), "255");
  assert.equal(vf.formatArray([72, 105, 0, 0], 1, "natural", { kind: "char" }), "\"Hi\"");
  assert.equal(vf.formatArray([1, 0, 2, 0, 3, 0], 2, "hex", { kind: "uint" }), "{0x0001, 0x0002, 0x0003}");
  assert.equal(vf.formatArray([1, 0, 0xfe, 0xff], 2, "dec", { kind: "int" }), "{1, -2}");
  assert.match(vf.formatArray(new Array(600).fill(1), 1, "udec", { kind: "uint" }, 4), /, … \(600 elementi\)/);
  assert.match(vf.hexDump([72, 101, 108, 108, 111], 0x20000000n), /^0x20000000  48 65 6c 6c 6f +Hello$/);
  assert.equal(vf.GDB_LETTER.bin, "t");
});

// ---------- client OpenOCD ----------
test("OpenOCD TCL: protocollo 0x1a, read_memory a blocchi, errori e chiusura", async () => {
  const mem = Buffer.alloc(10000); for (let i = 0; i < mem.length; i++) mem[i] = (i * 7) & 0xff;
  const cmds = [];
  const srv = net.createServer((s) => {
    let buf = "";
    s.on("data", (d) => {
      buf += d.toString("latin1");
      let i;
      while ((i = buf.indexOf("\x1a")) >= 0) {
        const c = buf.slice(0, i); buf = buf.slice(i + 1); cmds.push(c);
        const m = /^read_memory (0x[0-9a-f]+) 8 (\d+)$/.exec(c);
        if (m) { const a = Number(m[1]) - 0x20000000, n = Number(m[2]); s.write([...mem.subarray(a, a + n)].map((x) => "0x" + x.toString(16).padStart(2, "0")).join(" ") + "\x1a"); }
        else if (c === "version") s.write("Open On-Chip Debugger 0.12\x1a");
        else s.write("invalid command\x1a");
      }
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const t = new OpenOcdTcl({ port: srv.address().port });
  await t.connect();
  assert.match(await t.cmd("version"), /Open On-Chip/);
  const b = await t.readBytes("0x20000004", 5000); // > 4096: due richieste
  assert.equal(b.length, 5000);
  assert.deepEqual([...b.subarray(0, 4)], [...mem.subarray(4, 8)]);
  assert.deepEqual([...b.subarray(4999)], [mem[5003]]);
  assert.equal(cmds.filter((c) => c.startsWith("read_memory")).length, 2);
  await assert.rejects(() => t.readBytes("0x20000000", 0).then(() => t.cmd("boh")).then((r) => { if (/invalid/.test(r)) throw new Error("rifiutato"); }), /rifiutato/);
  const reader = new lw.OpenOcdReader(t);
  assert.equal((await reader.read("0x20000010", 3)).length, 3);
  srv.close(); t.close();
  await assert.rejects(() => new OpenOcdTcl({ port: 1, timeoutMs: 500 }).connect());
});

// ---------- layout e decodifica (senza gdb) ----------
test("livewatch: classificazione dei tipi e decodifica di struct/array da un buffer", () => {
  assert.deepEqual(lw.classifyType("volatile unsigned int", 4), { kind: "uint", signed: false });
  assert.deepEqual(lw.classifyType("short", 2), { kind: "int", signed: true });
  assert.equal(lw.classifyType("const char *", 8).kind, "ptr");
  assert.equal(lw.classifyType("double", 8).kind, "float");
  assert.equal(lw.classifyType("unsigned char", 1).kind, "char");
  assert.equal(lw.classifyType("unsigned char", 1).signed, false);
  assert.equal(lw.classifyType("_Bool", 1).kind, "bool");
  assert.equal(lw.classifyType("enum {A, B}", 4).kind, "enum");
  const layout = { expr: "cfg", type: "struct {…}", size: 8, addr: "0x1000", kind: "struct", fields: [
    { name: "x", layout: { expr: "(cfg).x", type: "int16_t", size: 2, addr: "0x1000", kind: "scalar", enc: { kind: "int", signed: true } } },
    { name: "flag", layout: { expr: "(cfg).flag", type: "uint8_t", size: 1, addr: "0x1002", kind: "scalar", enc: { kind: "uint", signed: false } } },
    { name: "gain", layout: { expr: "(cfg).gain", type: "float", size: 4, addr: "0x1004", kind: "scalar", enc: { kind: "float", signed: true } } }] };
  const buf = Buffer.from([0xf9, 0xff, 1, 0, 0, 0, 0xc0, 0x3f]);
  const n = lw.decodeLayout(layout, buf, "natural");
  assert.equal(n.text, "{x = -7, flag = 1, gain = 1.5}");
  assert.equal(n.children.length, 3);
  assert.equal(lw.decodeLayout(layout, buf, "hex").text, "{x = 0xfff9, flag = 0x01, gain = 0x3fc00000}");
  const arr = { expr: "a", type: "short [4]", size: 8, addr: "0x2000", kind: "array", count: 4, elemSize: 2, elemType: "short", enc: { kind: "int", signed: true } };
  const an = lw.decodeLayout(arr, Buffer.from([1, 0, 0xfe, 0xff, 3, 0, 0, 0x80]), "natural");
  assert.equal(an.text, "{1, -2, 3, -32768}");
  assert.equal(an.children[1].text, "-2");
  assert.equal(lw.decodeLayout({ kind: "unresolved", expr: "z", error: "boh" }, Buffer.alloc(0)).error, true);
  assert.match(lw.decodeLayout(arr, Buffer.alloc(2)).text, /incompleta/);
});

// ---------- integrazione con gdb reale ----------
const FIX = path.join(__dirname, "fixtures/live");
function buildLive() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "live-"));
  const src = path.join(d, "live.c");
  fs.copyFileSync(path.join(FIX, "live.c"), src);
  const exe = path.join(d, "live");
  const r = spawnSync("gcc", ["-g", "-O0", "-o", exe, src]);
  assert.equal(r.status, 0, String(r.stderr));
  return { d, src, exe };
}
const collect = (c) => { const ev = []; c.on("event", (e) => ev.push(e)); return ev; };
const waitFor = async (ev, type, from = 0, ms = 15000) => { const t0 = Date.now(); for (;;) { const i = ev.findIndex((e, k) => k >= from && e.type === type); if (i >= 0) return i; if (Date.now() - t0 > ms) throw new Error("timeout in attesa di " + type); await sleep(20); } };

test("debug: formati hex/dec/bin/char su variabili, array, strutture e puntatori (gdb reale)", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, src, exe } = buildLive();
  const c = new DebugController();
  const ev = collect(c);
  const r = await c.start({ type: "native", program: exe, cwd: d }, [{ file: src, line: 28 }], { cwd: d, env: process.env });
  assert.deepEqual(r, { ok: true });
  await waitFor(ev, "stopped");
  let w = await c.watches([{ expr: "samples", fmt: "hex" }, { expr: "cfg", fmt: "dec" }, { expr: "name", fmt: "ascii" }, { expr: "raw", fmt: "bin" }, { expr: "counter", fmt: "natural" }, { expr: "ptr", fmt: "hex" }, { expr: "*ptr@4", fmt: "hex" }, { expr: "temperature", fmt: "float" }]);
  const by = Object.fromEntries(w.map((x) => [x.exp, x]));
  assert.match(by.samples.value, /^\{0x1, 0xfffe, 0x3, /);
  assert.match(by.cfg.value, /x = -7, flag = 1/);
  assert.match(by.name.value, /^"CannIDE/);
  assert.match(by.raw.value, /^\{11011110, 10101101, 10111110, 11101111\}$/);
  assert.equal(by.counter.value, "1");
  assert.match(by.ptr.value, /^0x[0-9a-f]+$/);
  assert.equal(by["*ptr@4"].value, "{0xde, 0xad, 0xbe, 0xef}");
  assert.equal(by.temperature.value, "20.75");
  // figli di una struttura con formato esadecimale
  const kids = await c.children(by.cfg.name, "hex");
  assert.deepEqual(kids.map((k) => [k.exp, k.value]), [["x", "0xfff9"], ["flag", "0x1"], ["gain", "0x3fc00000"]]);
  const kids2 = await c.children(by.cfg.name, "hex", { x: "dec" });
  assert.deepEqual(kids2.map((k) => [k.exp, k.value]), [["x", "-7"], ["flag", "0x1"], ["gain", "0x3fc00000"]]);
  // locali con formato
  const loc = await c.locals("hex");
  assert.ok(loc.some((l) => l.exp === "local" && l.value === "0x3"));
  // formato diverso per singola variabile e per singolo campo
  const loc2 = await c.locals("hex", { local: "bin" });
  assert.equal(loc2.find((l) => l.exp === "local").value, "11");
  await c.stop(); await waitFor(ev, "ended");
});

test("live watch: i valori cambiano mentre il programma gira (procmem), con struct/array/formati", { skip: !(have("gdb") && have("gcc") && process.platform === "linux") }, async () => {
  const { d, src, exe } = buildLive();
  const c = new DebugController();
  const ev = collect(c);
  const r = await c.start({ type: "native", program: exe, cwd: d }, [{ file: src, line: 28 }], { cwd: d, env: process.env });
  assert.deepEqual(r, { ok: true });
  await waitFor(ev, "stopped");
  await sleep(300); // lascia al controller il tempo di aprire /proc/pid/mem
  await c.liveOp({ op: "add", expr: "counter" });
  await c.liveOp({ op: "add", expr: "samples", fmt: "dec" });
  await c.liveOp({ op: "add", expr: "cfg" });
  await c.liveOp({ op: "add", expr: "name", fmt: "ascii" });
  await c.liveOp({ op: "add", expr: "temperature" });
  let snap = c.live.snapshot();
  assert.equal(snap.mode, "gdb");
  const get = (s, e) => s.items.find((i) => i.expr === e).node;
  assert.equal(get(snap, "counter").text, "1");
  assert.equal(get(snap, "cfg").text, "{x = -7, flag = 1 '\\001', gain = 1.5}");
  assert.match(get(snap, "name").text, /^"CannIDE"/);
  // via: il programma gira e il live watch segue la memoria senza fermarlo (il breakpoint e' dentro il ciclo: va tolto)
  await c.setBreakpoint(src, 28, false);
  const cont = await c.ctl("continue");
  assert.deepEqual(cont, { ok: true });
  const from = ev.length;
  await sleep(400);
  const i1 = await waitFor(ev, "live", from);
  const snap1 = ev.filter((e) => e.type === "live").pop();
  assert.equal(snap1.mode, "procmem");
  const v1 = Number(get(snap1, "counter").text);
  await sleep(500);
  const snap2 = ev.filter((e) => e.type === "live").pop();
  const v2 = Number(get(snap2, "counter").text);
  assert.ok(v2 > v1, `il contatore cresce (${v1} -> ${v2})`);
  assert.ok(Number(get(snap2, "temperature").text) > 20.75, "double che cresce");
  assert.match(get(snap2, "samples").text, /^\{\d+, -2, 3, -4, 5, -6, 7, -8\}$/);
  assert.equal(c.state, "running");
  assert.ok(!ev.slice(from).some((e) => e.type === "stopped"), "nessuna fermata visibile all'utente");
  // cambio formato a runtime
  c.liveOp({ op: "format", id: snap2.items[0].id, fmt: "hex" });
  await sleep(500);
  const snap3 = ev.filter((e) => e.type === "live").pop();
  assert.match(get(snap3, "counter").text, /^0x[0-9a-f]{8}$/);
  // aggiunta di un'espressione mentre gira: risoluzione con breve pausa, poi si riprende da soli
  await c.liveOp({ op: "add", expr: "raw", fmt: "hex" });
  await sleep(500);
  assert.equal(c.state, "running");
  const snap4 = ev.filter((e) => e.type === "live").pop();
  assert.equal(get(snap4, "raw").text, "{0xde, 0xad, 0xbe, 0xef}");
  assert.ok(Number(get(snap4, "counter").text) >= 0, "ancora vivo");
  await c.stop(); await waitFor(ev, "ended");
});

test("live watch: ripiego con pausa (halt) quando non c'e' un lettore diretto", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, src, exe } = buildLive();
  const c = new DebugController();
  const ev = collect(c);
  await c.start({ type: "native", program: exe, cwd: d }, [{ file: src, line: 28 }], { cwd: d, env: process.env });
  await waitFor(ev, "stopped");
  if (c.reader) { c.reader.close(); c.reader = null; }
  c._refreshReader = async () => {}; // forza l'assenza di lettore diretto
  await c.liveOp({ op: "add", expr: "counter" });
  await c.setBreakpoint(src, 28, false);
  await c.ctl("continue");
  await sleep(300);
  // senza abilitare il campionamento con pausa il valore non e' disponibile
  assert.match(c.live.snapshot().items[0].node.text, /campionamento con pausa/);
  c.liveOp({ op: "halt", on: true });
  c.liveOp({ op: "interval", ms: 100 });
  await sleep(300);
  const a = Number(c.live.snapshot().items[0].node.text);
  await sleep(600);
  const b = Number(c.live.snapshot().items[0].node.text);
  assert.ok(b > a, `campionamento con pausa: ${a} -> ${b}`);
  assert.equal(c.live.snapshot().mode, "halt");
  assert.ok(!ev.some((e) => e.type === "stopped" && e.reason && e.reason !== "breakpoint-hit"), "nessuna fermata visibile");
  await c.stop(); await waitFor(ev, "ended");
});

test("debug: run-to-cursor, breakpoint condizionato/disabilitato, disassemblato, passo istruzione", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, src, exe } = buildLive();
  const c = new DebugController();
  const ev = collect(c);
  await c.start({ type: "native", program: exe, cwd: d, stopAtMain: true }, [], { cwd: d, env: process.env });
  let i = await waitFor(ev, "stopped");
  assert.equal(ev[i].frame.func, "main");
  // run to cursor sulla riga 28
  await c.runTo(src, 28);
  i = await waitFor(ev, "stopped", i + 1);
  assert.equal(ev[i].frame.line, 28);
  // breakpoint con condizione sul contatore
  const bp = await c.setBreakpoint(src, 17, true);
  assert.equal(bp.verified, true);
  await c.updateBreakpoint(src, 17, { cond: "a == 6" });
  const before = ev.length;
  await c.ctl("continue");
  i = await waitFor(ev, "stopped", before);
  assert.equal(ev[i].frame.line, 17);
  assert.equal(await c.evaluate("a").then((x) => x.value), "6");
  // disabilita e riabilita
  await c.updateBreakpoint(src, 17, { enabled: false });
  const dis = await c.disassembly();
  assert.ok(dis.insns.length > 4 && dis.insns.some((x) => /add|mov/.test(x.inst)), "disassemblato");
  assert.ok(dis.current >= 0, "contiene il pc");
  await c.stepInstruction(false);
  const j = await waitFor(ev, "stopped", i + 1);
  assert.ok(ev[j].frame.line >= 17);
  await c.stop(); await waitFor(ev, "ended");
});

test("decodeLayout: valore numerico per i grafici (int, float, array, struct)", () => {
  const { decodeLayout } = require("../lib/livewatch");
  const sc = (type, kind, signed, size) => ({ kind: "scalar", expr: "x", type, size, addr: "0x10", enc: { kind, signed } });
  const f = Buffer.alloc(4); f.writeFloatLE(1.5);
  assert.equal(decodeLayout(sc("float", "float", true, 4), f).num, 1.5);
  const i = Buffer.alloc(4); i.writeInt32LE(-7);
  assert.equal(decodeLayout(sc("int", "int", true, 4), i).num, -7);
  const u = Buffer.from([0xff, 0xff]);
  assert.equal(decodeLayout(sc("unsigned short", "uint", false, 2), u).num, 65535);
  assert.equal(decodeLayout(sc("short", "int", true, 2), u).num, -1);
  const arr = { kind: "array", expr: "a", type: "int16_t [3]", size: 6, addr: "0x10", count: 3, elemSize: 2, elemType: "int16_t", enc: { kind: "int", signed: true } };
  const n = decodeLayout(arr, Buffer.from([1, 0, 0xfe, 0xff, 3, 0]));
  assert.deepEqual(n.children.map((c) => c.num), [1, -2, 3]);
  const nan = Buffer.alloc(4); nan.writeFloatLE(NaN);
  assert.equal(decodeLayout(sc("float", "float", true, 4), nan).num, null);
});
