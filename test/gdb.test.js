const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const { spawnSync, spawn } = require("child_process");
const mi = require("../lib/gdbmi.js");
const { GdbSession } = require("../lib/gdb.js");

test("MI: risultati, tuple, liste, stringhe con escape e UTF-8", () => {
  let r = mi.parseLine('12^done,bkpt={number="1",type="breakpoint",file="a b/main.c",line="7"}');
  assert.deepEqual([r.type, r.token, r.cls, r.data.bkpt.number, r.data.bkpt.file], ["result", 12, "done", "1", "a b/main.c"]);
  r = mi.parseLine('*stopped,reason="breakpoint-hit",frame={addr="0x1",func="main",args=[{name="a",value="1"},{name="b",value="2"}],line="5"},thread-id="1"');
  assert.equal(r.type, "exec"); assert.equal(r.cls, "stopped");
  assert.deepEqual(r.data.frame.args, [{ name: "a", value: "1" }, { name: "b", value: "2" }]);
  r = mi.parseLine('^done,stack=[frame={level="0",func="f"},frame={level="1",func="main"}]');
  assert.deepEqual(r.data.stack.map((f) => f.level), ["0", "1"]);
  r = mi.parseLine('~"riga \\"uno\\"\\n\\303\\250 ok\\n"');
  assert.deepEqual([r.type, r.text], ["console", 'riga "uno"\nè ok\n']);
  assert.equal(mi.parseLine("(gdb)").type, "prompt");
  assert.equal(mi.parseLine("output del programma"), null);
  assert.equal(mi.parseLine('^done,list=[]').data.list.length, 0);
  assert.equal(mi.parseLine('^done,x={}').data.x && Object.keys(mi.parseLine('^done,x={}').data.x).length, 0);
  assert.equal(mi.parseLine('^error,msg="No symbol \\"zz\\" in current context."').data.msg, 'No symbol "zz" in current context.');
  assert.equal(mi.quote('a "b" \\c'), '"a \\"b\\" \\\\c"');
  assert.equal(mi.parseLine('^done,bkpt={broken').type, "error");
});

const have = (c) => spawnSync("which", [c]).status === 0;
function build() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dbg dir-")); // spazio nel percorso, di proposito
  const src = path.join(d, "prog.c");
  fs.copyFileSync(path.join(__dirname, "fixtures/dbg/prog.c"), src);
  const exe = path.join(d, "prog");
  const r = spawnSync("gcc", ["-g", "-O0", "-o", exe, src]);
  assert.equal(r.status, 0, String(r.stderr));
  return { d, src, exe };
}
const once = (s, ev) => new Promise((res) => s.once(ev, res));

test("sessione gdb reale: breakpoint, stack, variabili, step, finish, uscita", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, src, exe } = build();
  const s = new GdbSession({ cwd: d });
  const out = [];
  s.on("program-output", (t) => out.push(t));
  try {
    await s.init();
    await s.loadFile(exe);
    const bp = await s.insertBreak(src, 5);
    assert.equal(bp.line, "5");
    let st = once(s, "stopped");
    await s.run();
    let ev = await st;
    assert.equal(ev.reason, "breakpoint-hit");
    assert.equal(ev.frame.func, "add");
    const frames = await s.frames();
    assert.deepEqual(frames.map((f) => f.func), ["add", "main"]);
    assert.ok(frames[0].fullname.endsWith("prog.c"));
    // variabili con espansione
    const names = await s.localNames();
    assert.ok(names.includes("s"));
    const a = await s.createVar("a");
    assert.equal(a.value, "0");
    await s.selectFrame(1);
    const p = await s.createVar("p");
    assert.equal(p.numchild, 2);
    const kids = await s.varChildren(p.name);
    assert.deepEqual(kids.map((k) => [k.exp, k.value]), [["x", "3"], ["y", "4"]]);
    assert.equal(await s.evaluate("p.x + p.y"), "7");
    await s.selectFrame(0);
    // passo-passo
    st = once(s, "stopped"); await s.next(); ev = await st;
    assert.equal(ev.frame.line, "6");
    assert.equal(await s.evaluate("s"), "3");
    st = once(s, "stopped"); await s.finish(); ev = await st;
    assert.equal(ev.frame.func, "main");
    // registri e memoria
    const regs = await s.registers();
    assert.ok(regs.some((r) => r.name === "rip" || r.name === "pc"));
    const mem = await s.readMemory("$sp", 8);
    assert.equal(mem.contents.length, 16);
    // elimina breakpoint e prosegui fino alla fine
    await s.deleteBreak(bp.number);
    const ex = once(s, "exited");
    await s.cont();
    const e = await ex;
    assert.equal(e.code, 12); // 3 + 4 + 5
    assert.ok(out.join("").includes("totale=12"));
  } finally { await s.quit(); }
});

test("gdb: errore su espressione e su gdb inesistente", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, exe } = build();
  const s = new GdbSession({ cwd: d });
  try {
    await s.init(); await s.loadFile(exe);
    await assert.rejects(s.evaluate("simbolo_inesistente"), /No symbol/);
  } finally { await s.quit(); }
  const bad = new GdbSession({ gdbPath: "gdb-inesistente-xyz" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(bad.alive, false);
  await assert.rejects(bad.cmd("-gdb-version"), /non attivo|non trovato/);
});

test("gdb remoto via gdbserver", { skip: !(have("gdb") && have("gdbserver") && have("gcc")) }, async () => {
  const { d, src, exe } = build();
  const port = await new Promise((res) => { const sv = net.createServer(); sv.listen(0, () => { const p = sv.address().port; sv.close(() => res(p)); }); });
  const server = spawn("gdbserver", [`127.0.0.1:${port}`, exe], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 800));
  const s = new GdbSession({ cwd: d });
  try {
    await s.init(); await s.loadFile(exe);
    await s.insertBreak(src, 5);
    const r = await s.connect(`127.0.0.1:${port}`, "remote");
    assert.equal(r.cls, "connected");
    const st = once(s, "stopped");
    await s.cont();
    const ev = await st;
    assert.equal(ev.reason, "breakpoint-hit");
    assert.equal(ev.frame.func, "add");
  } finally { await s.quit(); server.kill(); }
});

test("breakpoint: percorso diverso/Windows ripiega sul nome del file", { skip: !(have("gdb") && have("gcc")) }, async () => {
  const { d, exe } = build();
  const s = new GdbSession({ cwd: d });
  try {
    await s.init(); await s.loadFile(exe);
    const bp = await s.insertBreak("C:\\Percorso\\Inesistente\\prog.c", 5); // percorso con barre rovesciate e cartelle che non esistono
    assert.equal(bp.pending, undefined);
    assert.equal(bp.line, "5");
    const st = once(s, "stopped");
    await s.run();
    assert.equal((await st).frame.func, "add");
    // file sconosciuto: resta in sospeso senza errore
    const p2 = await s.insertBreak("/x/y/altro.c", 3);
    assert.ok(p2.pending);
  } finally { await s.quit(); }
});
