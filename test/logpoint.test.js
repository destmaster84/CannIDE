"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const { spawnSync, spawn } = require("child_process");
const fw = require("../lib/firmware");
const { toPrintf } = require("../lib/logpoint");
const { DebugController } = require("../lib/debugsession");

test("logpoint: segnaposto -> formato printf", () => {
  assert.deepStrictEqual(toPrintf("i={i} st={st:x}"), { fmt: "i=%ld st=0x%lx\\n", args: ["(long)(i)", "(long)(st)"] });
  assert.deepStrictEqual(toPrintf('100% "ok"'), { fmt: '100%% \\"ok\\"\\n', args: [] });
  assert.deepStrictEqual(toPrintf("{a + b}").args, ["(long)(a + b)"]);
});

const hasTool = (t) => spawnSync("sh", ["-c", `command -v ${t}`]).status === 0;
const ok = ["arm-none-eabi-gcc", "cmake", "ninja", "qemu-system-arm", "gdb-multiarch"].every(hasTool);
async function waitPort(port, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await new Promise((r) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); r(true); }); s.on("error", () => r(false)); })) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("QEMU non risponde");
}
const until = async (fn, ms = 15000) => { for (let t0 = Date.now(); Date.now() - t0 < ms; ) { if (fn()) return true; await new Promise((x) => setTimeout(x, 100)); } return false; };

test("logpoint e watchpoint su QEMU", { skip: !ok && "servono toolchain ARM, cmake, ninja, qemu, gdb-multiarch", timeout: 150000 }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "lp-"));
  let q; const c = new DebugController();
  try {
    const p = fw.generateProject({ name: "app", target: "cortex-m", mcu: "STM32F207ZG", core: "cortex-m3", flashKB: 1024, ramKB: 128 });
    for (const [k, v] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); }
    fs.writeFileSync(path.join(d, "src/main.c"), "volatile unsigned counter;\nvolatile unsigned other;\nint main(void)\n{\n  for (;;) {\n    counter = counter + 1;\n    other = counter * 2;\n    for (volatile int i = 0; i < 20000; i++) { }\n  }\n}\n");
    const sh = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: d, encoding: "utf8" }); assert.strictEqual(r.status, 0, cmd + "\n" + r.stdout + r.stderr); };
    sh("cmake", ["-S", ".", "-B", "build", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", "-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain.cmake"]);
    sh("cmake", ["--build", "build"]);
    const port = 38000 + Math.floor(Math.random() * 1500);
    q = spawn("qemu-system-arm", ["-M", "netduinoplus2", "-kernel", path.join(d, "build/app.elf"), "-S", "-gdb", "tcp::" + port, "-display", "none", "-serial", "none", "-monitor", "none"], { stdio: "ignore" });
    await waitPort(port);
    const ev = []; c.on("event", (e) => ev.push(e));
    const src = path.join(d, "src/main.c");
    const r = await c.start({ type: "gdbserver", program: path.join(d, "build/app.elf"), target: "127.0.0.1:" + port, gdbPath: "gdb-multiarch", remoteKind: "remote", postConnect: "break main", ignoreNoSymbols: true }, [], { cwd: d, env: process.env });
    assert.deepStrictEqual(r, { ok: true }, JSON.stringify(r));
    assert.ok(await until(() => ev.some((e) => e.type === "stopped")), "fermo in main");
    // logpoint alla riga 7: stampa counter e other senza fermarsi
    const lp = await c.setBreakpoint(src, 7, true, "", "counter={counter} other={other:x}");
    assert.ok(lp.ok && lp.verified !== false, JSON.stringify(lp));
    await c.gdb.deleteBreak(1); // il breakpoint su main cadrebbe a ogni giro del ciclo
    ev.length = 0;
    await c.ctl("continue");
    const text = () => ev.filter((e) => e.type === "console").map((e) => e.text).join("");
    assert.ok(await until(() => /counter=3 other=0x4/.test(text()), 20000), "log atteso, console: " + text().slice(-400));
    assert.ok(!ev.some((e) => e.type === "stopped"), "il logpoint non deve fermare il programma");
    await c.ctl("pause");
    assert.ok(await until(() => ev.some((e) => e.type === "stopped")), "pausa");
    // watchpoint sulla variabile counter
    const w = await c.setWatch("counter", "w");
    assert.ok(w.ok, JSON.stringify(w));
    ev.length = 0;
    await c.ctl("continue");
    assert.ok(await until(() => ev.some((e) => e.type === "stopped"), 20000), "il watchpoint deve fermare");
    const st = ev.find((e) => e.type === "stopped");
    assert.match(JSON.stringify(st), /watchpoint/);
    await c.clearWatch(w.number);
  } finally { try { await c.stop(); } catch (e) { /* chiuso */ } if (q) q.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});
