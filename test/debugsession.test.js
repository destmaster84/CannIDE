const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const { spawnSync, spawn } = require("child_process");
const { DebugController } = require("../lib/debugsession.js");

const have = (c) => spawnSync("which", [c]).status === 0;
function build() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dbg ctl-"));
  const src = path.join(d, "prog.c");
  fs.copyFileSync(path.join(__dirname, "fixtures/dbg/prog.c"), src);
  const exe = path.join(d, "prog");
  assert.equal(spawnSync("gcc", ["-g", "-O0", "-o", exe, src]).status, 0);
  return { d, src, exe };
}
const collect = (c) => { const ev = []; c.on("event", (e) => ev.push(e)); return ev; };
const waitFor = async (ev, type, ms = 8000, from = 0) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const i = ev.findIndex((e, k) => k >= from && e.type === type); if (i >= 0) return i; await new Promise((r) => setTimeout(r, 25)); } throw new Error("evento non ricevuto: " + type + " | " + JSON.stringify(ev.map((e) => e.type))); };

test("controller: sessione nativa completa", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, src, exe } = build();
  const c = new DebugController();
  const ev = collect(c);
  const r = await c.start({ type: "native", program: exe, cwd: d }, [{ file: src, line: 5 }], { cwd: d, env: process.env });
  assert.deepEqual(r, { ok: true });
  let i = await waitFor(ev, "stopped");
  assert.equal(ev[i].reason, "breakpoint-hit");
  assert.equal(ev[i].frame.func, "add");
  assert.equal(ev[i].frame.line, 5);
  assert.ok(ev[i].frame.file.endsWith("prog.c"));
  const frames = await c.frames();
  assert.deepEqual(frames.map((f) => f.func), ["add", "main"]);
  const loc = await c.locals();
  assert.ok(loc.some((v) => v.exp === "a" && v.value === "0"));
  await c.selectFrame(1);
  const w = await c.watches(["p", "total", "nonesiste"]);
  assert.equal(w[0].numchild, 2);
  assert.ok(w[2].error);
  const kids = await c.children(w[0].name);
  assert.deepEqual(kids.map((k) => k.exp), ["x", "y"]);
  await c.assign(w[1].name, "100");
  assert.equal((await c.evaluate("total")).value, "100");
  await c.selectFrame(0);
  await c.ctl("next");
  i = await waitFor(ev, "stopped", 8000, i + 1);
  assert.equal(ev[i].frame.line, 6);
  await c.setBreakpoint(src, 5, false);
  await c.ctl("continue");
  await waitFor(ev, "exited");
  await waitFor(ev, "ended");
  const ex = ev.find((e) => e.type === "exited");
  assert.equal(typeof ex.code, "number"); // il valore dipende dal totale modificato a mano nel test
  assert.ok(ev.filter((e) => e.type === "console" && e.stream === "program").map((e) => e.text).join("").includes("totale="));
});

test("controller: gdbserver e stop forzato", { skip: !(have("gdb") && have("gdbserver") && have("gcc")) }, async () => {
  const { d, src, exe } = build();
  const port = await new Promise((res) => { const sv = net.createServer(); sv.listen(0, () => { const p = sv.address().port; sv.close(() => res(p)); }); });
  const server = spawn("gdbserver", [`127.0.0.1:${port}`, exe], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 800));
  const c = new DebugController();
  const ev = collect(c);
  const r = await c.start({ type: "gdbserver", program: exe, target: `127.0.0.1:${port}` }, [{ file: src, line: 12 }], { cwd: d, env: process.env });
  assert.deepEqual(r, { ok: true });
  const i = await waitFor(ev, "stopped");
  assert.equal(ev[i].frame.line, 12);
  await c.stop();
  await waitFor(ev, "ended");
  server.kill();
  assert.equal(c.active, false);
});

test("controller: errori chiari (gdb e OpenOCD inesistenti)", async () => {
  const c = new DebugController();
  let r = await c.start({ type: "native", gdbPath: "gdb-che-non-esiste" }, [], { env: process.env });
  assert.match(r.error, /gdb/);
  r = await c.start({ type: "openocd", openocd: { path: "openocd-che-non-esiste", configs: ["a.cfg"] } }, [], { env: process.env });
  assert.match(r.error, /OpenOCD non trovato/);
  assert.equal(c.active, false);
});

test("controller: breakpoint con percorso errato e programma inesistente non bloccano", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, exe } = build();
  const c = new DebugController();
  const ev = collect(c);
  let r = await c.start({ type: "native", program: path.join(d, "non-esiste") }, [], { cwd: d, env: process.env });
  assert.match(r.error, /non esiste/);
  r = await c.start({ type: "native", program: exe, cwd: d }, [{ file: "D:\\Altra\\Cartella\\prog.c", line: 5 }, { file: "/nessun/file.c", line: 1 }], { cwd: d, env: process.env });
  assert.deepEqual(r, { ok: true });
  const i = await waitFor(ev, "stopped");
  assert.equal(ev[i].frame.line, 5);
  const st = ev.find((e) => e.type === "bpstate");
  assert.deepEqual(st.list.map((x) => x.verified), [true, false]);
  await c.stop();
  await waitFor(ev, "ended");
});

test("controller: eseguibile senza simboli -> NO_SYMBOLS, con -g ok, 'avvia comunque' funziona", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, src } = build();
  const nog = path.join(d, "prog-nog");
  assert.equal(spawnSync("gcc", ["-O2", "-o", nog, src]).status, 0); // niente -g
  const c = new DebugController();
  const ev = collect(c);
  let r = await c.start({ type: "native", program: nog, cwd: d }, [{ file: src, line: 5 }], { cwd: d, env: process.env });
  assert.equal(r.code, "NO_SYMBOLS");
  assert.equal(r.detail.format, "elf");
  assert.equal(r.detail.pdb, null);
  assert.equal(c.active, false);
  r = await c.start({ type: "native", program: nog, cwd: d, ignoreNoSymbols: true }, [], { cwd: d, env: process.env });
  assert.deepEqual(r, { ok: true });
  await waitFor(ev, "exited");
  await waitFor(ev, "ended");
});
