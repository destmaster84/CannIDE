const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path"), { spawnSync } = require("child_process");
const probes = require("../lib/probes");
const { DebugController } = require("../lib/debugsession");

test("probe: ogni voce del catalogo produce una configurazione valida", () => {
  for (const p of probes.PROBES) {
    const c = probes.buildConfig(p.id, {}, { platform: "linux" });
    assert.ok(["openocd", "server", "gdbserver", "mdb"].includes(c.type), p.id);
    assert.equal(c.probe.id, p.id);
  }
  assert.ok(probes.PROBES.length >= 11);
});
test("probe: OpenOCD con ST-Link, J-Link (SWD) e Digilent HS3 (JTAG)", () => {
  let c = probes.buildConfig("stlink", { target: "target/stm32f4x.cfg", speed: "1800", serial: "066DFF" });
  assert.deepEqual(c.openocd.configs, ["interface/stlink.cfg", "cmd:adapter speed 1800", "cmd:adapter serial 066DFF", "target/stm32f4x.cfg"]);
  c = probes.buildConfig("jlink-ocd", { target: "target/nrf52.cfg", transport: "swd" });
  assert.deepEqual(c.openocd.configs.slice(0, 2), ["interface/jlink.cfg", "cmd:transport select swd"]);
  c = probes.buildConfig("digilent-hs3", { target: "target/zynq_7000.cfg" });
  assert.deepEqual(c.openocd.configs, ["interface/ftdi/digilent_jtag_hs3.cfg", "cmd:transport select jtag", "target/zynq_7000.cfg"]);
  assert.equal(c.openocd.load, true);
  c = probes.buildConfig("digilent-hs3", { target: "", extra: "target/a.cfg\ncmd: adapter speed 10000" });
  assert.deepEqual(c.openocd.configs.slice(-2), ["target/a.cfg", "cmd:adapter speed 10000"]);
});
test("probe: server del produttore e remoto Ethernet", () => {
  let c = probes.buildConfig("jlink-gdbserver", { device: "STM32F407VG", serial: "123456" }, { platform: "win32" });
  assert.equal(c.type, "server"); assert.equal(c.server.path, "JLinkGDBServerCL.exe");
  assert.deepEqual(c.server.args.slice(0, 6), ["-device", "STM32F407VG", "-if", "SWD", "-speed", "4000"]);
  assert.ok(c.server.args.includes("USB=123456"));
  c = probes.buildConfig("pyocd", { target: "stm32f407vg", speed: "2000" });
  assert.deepEqual(c.server.args, ["gdbserver", "-t", "stm32f407vg", "-p", "3333", "-f", "2000k"]);
  c = probes.buildConfig("stutil", {}); assert.deepEqual(c.server.args, ["-p", "4242"]);
  c = probes.buildConfig("eth-gdbserver", { host: "192.168.1.50:2345", post: "monitor reset halt\n# no" });
  assert.equal(c.type, "gdbserver"); assert.equal(c.target, "192.168.1.50:2345"); assert.equal(c.postConnect, "monitor reset halt");
  c = probes.buildConfig("bmp", { device: "/dev/ttyACM0" }); assert.match(c.postConnect, /swdp_scan\nattach 1/);
});
test("probe: valori pericolosi rifiutati", () => {
  assert.throws(() => probes.buildConfig("stlink", { target: "a.cfg; exec rm" }), /non ammessi/);
  assert.throws(() => probes.buildConfig("stlink", { target: "a.cfg\nb" }), /non ammessi/);
  assert.throws(() => probes.buildConfig("stlink", { extra: "cmd: shell [exec x]" }), /non ammesso/);
  assert.throws(() => probes.buildConfig("eth-gdbserver", { host: "host senza porta" }), /non valido/);
  assert.throws(() => probes.buildConfig("jlink-gdbserver", { device: "" }), /obbligatorio/);
  assert.throws(() => probes.buildConfig("nope"), /sconosciuto/);
});

const hasTools = !spawnSync("gdb", ["--version"]).error && !spawnSync("gdbserver", ["--version"]).error && !spawnSync("gcc", ["--version"]).error;
test("probe: sessione reale con server gdb avviato dall'IDE (gdbserver) e comandi dopo la connessione", { skip: !hasTools }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  fs.writeFileSync(path.join(d, "t.c"), "#include <unistd.h>\nint v = 7;\nint main(void){ for(;;){ v++; usleep(20000);} }\n");
  assert.equal(spawnSync("gcc", ["-g", "-O0", "-o", path.join(d, "t"), path.join(d, "t.c")]).status, 0);
  const dbg = new DebugController(); const ev = [];
  dbg.on("event", (e) => ev.push(e));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const cfg = { type: "server", program: path.join(d, "t"), ignoreNoSymbols: true, postConnect: "set var v = 100",
    server: { path: "gdbserver", args: ["--once", "--multi", "127.0.0.1:" + port], port, remoteKind: "extended-remote", reset: false, load: false } };
  const r = await dbg.start(cfg, [], { env: process.env, cwd: d });
  try {
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(ev.some((e) => e.type === "started"));
  } finally { await dbg.stop(); }
});

test("probe: _startServer riconosce il messaggio di pronto, l'assenza dell'eseguibile e l'uscita anticipata", async () => {
  const d = new DebugController();
  const node = process.execPath;
  await d._startServer({ server: { path: node, args: ["-e", "console.log('Waiting for GDB connection...'); setInterval(()=>{},1000)"] } }, process.env, process.cwd());
  const t0 = Date.now(); d.openocd.kill(); assert.ok(Date.now() - t0 < 2000);
  await assert.rejects(d._startServer({ server: { path: "/nonexistent/server-xyz", args: [] } }, process.env, process.cwd()), /non trovato/);
  await assert.rejects(d._startServer({ server: { path: node, args: ["-e", "console.error('boom'); process.exit(3)"] } }, process.env, process.cwd()), /terminato \(codice 3\)[\s\S]*boom/);
});

test("probe: sessione completa con server esterno (stub RSP), comandi di reset e postConnect", { skip: spawnSync("gcc", ["--version"]).status !== 0 ? "gcc non disponibile" : false }, async () => {
  const d0 = fs.mkdtempSync(path.join(os.tmpdir(), "probe2-"));
  fs.writeFileSync(path.join(d0, "t.c"), "int v = 7;\nint main(void){ return v; }\n");
  assert.equal(spawnSync("gcc", ["-g", "-O0", "-o", path.join(d0, "t"), path.join(d0, "t.c")]).status, 0);
  const dbg = new DebugController(); const ev = [];
  dbg.on("event", (e) => ev.push(e));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const cfg = { type: "server", program: path.join(d0, "t"), ignoreNoSymbols: true, postConnect: "monitor hello-after",
    server: { path: process.execPath, args: [path.join(__dirname, "fixtures", "rspstub.js"), String(port)], port, remoteKind: "extended-remote", reset: true, resetCmds: ["monitor reset-cmd"], load: false } };
  const r = await dbg.start(cfg, [], { env: process.env, cwd: d0 });
  try {
    const out = ev.filter((e) => e.type === "console").map((e) => e.text).join("");
    assert.ok(r.ok, JSON.stringify(r) + out);
    assert.match(out, /monitor:reset-cmd/); assert.match(out, /monitor:hello-after/);
    assert.ok(out.indexOf("reset-cmd") < out.indexOf("hello-after"), "ordine dei comandi");
  } finally { await dbg.stop(); }
});
