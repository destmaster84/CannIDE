"use strict";
// Debug interattivo con MDB (Microchip Debugger): MDB non parla GDB/MI, è un interprete di comandi su stdin/stdout.
// I test usano un finto MDB (uno script Node) che risponde come il vero MDB, così il percorso è verificabile
// anche senza un dispositivo PIC collegato.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mdb = require("../lib/mdb");
const probes = require("../lib/probes");
const { DebugController } = require("../lib/debugsession");

const FAKE = `const rl = require("readline").createInterface({ input: process.stdin });
const out = (s) => process.stdout.write(s + "\\n>");
out("Microchip Debugger (finto) pronto");
rl.on("line", (l) => {
  const c = l.trim();
  if (/^device /i.test(c)) return out("Device " + c.split(/\\s+/)[1] + " ready");
  if (/^hwtool /i.test(c)) return out("Tool " + c.split(/\\s+/)[1] + " connected");
  if (/^program /i.test(c)) return out("Programming... done");
  if (/^break /i.test(c)) return out("Breakpoint set");
  if (/^run$/i.test(c)) { out("Running..."); setTimeout(() => out("Breakpoint 1 hit at main"), 100); return; }
  if (/^halt$/i.test(c)) return out("Stopped.");
  if (/^step/i.test(c)) return out("Stopped.");
  if (/^print /i.test(c)) return out(c.slice(6) + " = 42");
  if (/^quit$/i.test(c)) { out("bye"); process.exit(0); }
  out("Unknown command: " + c);
});
`;
const fake = () => { const f = path.join(os.tmpdir(), "fake-mdb-" + process.pid + ".js"); fs.writeFileSync(f, FAKE); return f; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("buildConfig MDB: valida dispositivo, strumento e file da programmare", () => {
  const c = mdb.buildConfig({ device: "PIC18F47Q10", tool: "PK4", hex: "C:\\p\\a.hex" }, { platform: "win32" });
  assert.strictEqual(c.type, "mdb");
  assert.strictEqual(c.mdb.device, "PIC18F47Q10");
  assert.strictEqual(c.mdb.tool, "PK4");
  assert.strictEqual(c.mdb.path, "mdb.bat");
  assert.strictEqual(mdb.buildConfig({ device: "PIC18F47Q10" }, { platform: "linux" }).mdb.path, "mdb");
  assert.throws(() => mdb.buildConfig({ device: "PIC 18" }), /dispositivo non valido/);
  assert.throws(() => mdb.buildConfig({ device: "PIC18F47Q10", tool: "XX9" }), /strumento non valido/);
  assert.throws(() => mdb.buildConfig({ device: "PIC18F47Q10", hex: "a.bin" }), /\.hex o \.elf/);
  assert.throws(() => mdb.buildConfig({ device: "PIC18F47Q10", device2: "x", path: "a\nb" }), /caratteri non ammessi/);
});

test("probe MDB nel catalogo dei probe, con i suoi campi", () => {
  const p = probes.byId("mdb");
  assert.ok(p, "probe mdb presente");
  assert.strictEqual(p.group, "Microchip MDB");
  assert.ok(p.fields.some((f) => f.key === "device"));
  assert.ok(p.fields.some((f) => f.key === "tool"));
  const cfg = probes.buildConfig("mdb", { device: "PIC16F877A", tool: "sim" }, { platform: "win32" });
  assert.strictEqual(cfg.type, "mdb");
  assert.strictEqual(cfg.mdb.tool, "sim");
});

test("sessione MDB: comandi, stato e output", async () => {
  const s = new mdb.MdbSession({ path: process.execPath, args: [fake()] }).start();
  try {
    await s.settle({ settleMs: 300, timeoutMs: 10000 });
    assert.match(await s.capture("device PIC18F47Q10"), /Device PIC18F47Q10 ready/);
    assert.match(await s.capture("print contatore"), /contatore = 42/);
    const stopped = new Promise((r) => s.once("stopped", r));
    await s.send("run");
    await stopped;
    assert.strictEqual(s.state, "stopped");
  } finally { s.stop(); }
});

test("DebugController con MDB: avvio, breakpoint, pausa, passo, valutazione, stop", async () => {
  const d = new DebugController();
  const ev = [];
  d.on("event", (e) => ev.push(e.type));
  const r = await d.start({ type: "mdb", mdb: { path: process.execPath, args: [fake()], device: "PIC18F47Q10", tool: "PK4", hex: "C:/p/a.hex", stopAtMain: true } }, [{ file: "C:/p/main.c", line: 12 }], { cwd: process.cwd(), env: process.env });
  try {
    assert.deepStrictEqual(r, { ok: true });
    await wait(400);
    assert.strictEqual(d.state, "stopped"); // breakpoint su main
    assert.ok(ev.includes("started"));
    assert.ok(ev.includes("bpstate"));
    assert.match((await d.evaluate("contatore")).value, /contatore = 42/);
    assert.deepStrictEqual(await d.ctl("pause"), { ok: true });
    assert.deepStrictEqual(await d.ctl("step"), { ok: true });
    assert.deepStrictEqual(await d.ctl("next"), { ok: true });
    assert.deepStrictEqual(await d.locals(), []);
    assert.deepStrictEqual(await d.frames(), []);
    assert.throws(() => d.registers(), /non sono disponibili con MDB/);
    assert.deepStrictEqual(await d.setBreakpoint("C:/p/main.c", 20, true), { ok: true, verified: true });
    assert.deepStrictEqual(await d.setBreakpoint("C:/p/main.c", 20, false), { ok: true });
  } finally { await d.stop(); }
  assert.strictEqual(d.active, false);
  assert.strictEqual(d.mdb, null);
  assert.ok(ev.includes("ended"));
});
