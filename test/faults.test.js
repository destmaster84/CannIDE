"use strict";
// Analizzatore di fault Cortex-M: decodifica pura + prova reale su QEMU (bus fault -> HardFault) tramite DebugController.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, spawn } = require("child_process");
const F = require("../lib/faults");
const fw = require("../lib/firmware");
const { DebugController } = require("../lib/debugsession");

test("decodeCfsr: bit di MemManage, BusFault e UsageFault", () => {
  assert.deepStrictEqual(F.decodeCfsr(0x00008200).map((x) => x.name), ["PRECISERR", "BFARVALID"]);
  assert.deepStrictEqual(F.decodeCfsr(0x02000000).map((x) => x.name), ["DIVBYZERO"]);
  assert.deepStrictEqual(F.decodeCfsr(0x00020082).map((x) => x.name), ["DACCVIOL", "MMARVALID", "INVSTATE"]);
  assert.deepStrictEqual(F.decodeCfsr(0), []);
  assert.deepStrictEqual(F.decodeHfsr(0x40000000).map((x) => x.name), ["FORCED"]);
  assert.deepStrictEqual(F.decodeHfsr(0x40000002).map((x) => x.name), ["VECTTBL", "FORCED"]);
});

test("analyze: indirizzo dal registro giusto (MMFAR/BFAR) e nota sugli errori imprecisi", () => {
  const a = F.analyze({ cfsr: 0x8200, hfsr: 0x40000000, mmfar: 0x11111111, bfar: 0xA0000000 });
  assert.deepStrictEqual(a.faultAddr, { kind: "BFAR", value: 0xA0000000 });
  assert.match(a.summary, /Errore di bus preciso.*0xa0000000/);
  const m = F.analyze({ cfsr: 0x82, hfsr: 0, mmfar: 0x20001000, bfar: 0 });
  assert.deepStrictEqual(m.faultAddr, { kind: "MMFAR", value: 0x20001000 });
  const imp = F.analyze({ cfsr: 0x400, hfsr: 0x40000000, bfar: 0, frame: { pc: 0x08000100, lr: 1, xpsr: 2 } });
  assert.ok(imp.imprecise);
  assert.match(F.format(imp, { func: "main", file: "src/main.c", line: 9 }), /IMPRECISO[\s\S]*|PC salvato.*main src\/main.c:9/);
  assert.match(F.analyze({ cfsr: 0, hfsr: 0 }).summary, /Nessun bit di fault/);
});

test("EXC_RETURN: stack MSP/PSP e frame", () => {
  assert.strictEqual(F.usesPsp(0xFFFFFFFD), true);
  assert.strictEqual(F.usesPsp(0xFFFFFFF9), false);
  assert.strictEqual(F.usesPsp(0xFFFFFFF1), false);
  assert.strictEqual(F.usesPsp(0x08000101), null);
  const bytes = []; [1, 2, 3, 4, 5, 0x08000123, 0x08000456, 0x01000000].forEach((w) => { for (let i = 0; i < 4; i++) bytes.push((w >>> (8 * i)) & 255); });
  const f = F.parseFrame(bytes);
  assert.deepStrictEqual([f.r0, f.r12, f.lr, f.pc, f.xpsr], [1, 5, 0x08000123, 0x08000456, 0x01000000]);
  assert.strictEqual(F.parseFrame("00"), null);
  assert.strictEqual(F.parseFrame(Buffer.from(bytes).toString("hex")).pc, 0x08000456);
});

test("parseInfoLine / parseInfoSymbol / isFaultFunction", () => {
  assert.deepStrictEqual(F.parseInfoLine('Line 9 of "src/main.c" starts at address 0x8000190 <main+4> and ends at 0x8000198 <main+12>.'), { file: "src/main.c", line: 9 });
  assert.strictEqual(F.parseInfoLine('No line number information available for address 0x0'), null);
  assert.strictEqual(F.parseInfoSymbol("main + 4 in section .text\n"), "main");
  assert.strictEqual(F.parseInfoSymbol("USART2_IRQHandler in section .text"), "USART2_IRQHandler");
  for (const n of ["HardFault_Handler", "Default_Handler", "BusFault_Handler", "MemManage"]) assert.ok(F.isFaultFunction(n), n);
  assert.ok(!F.isFaultFunction("main"));
});


// Attende che QEMU ascolti sulla porta gdb (sotto carico un'attesa fissa di 1 s non basta).
async function waitPort(port, ms = 15000) {
  const net = require("net"), t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const okc = await new Promise((r) => { const s = net.connect(port, "127.0.0.1"); s.once("connect", () => { s.destroy(); r(true); }); s.once("error", () => r(false)); });
    if (okc) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("QEMU non ascolta sulla porta " + port);
}
const hasTool = (c) => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0;
const ok = ["arm-none-eabi-gcc", "cmake", "ninja", "qemu-system-arm", "gdb-multiarch"].every(hasTool);
test("fault reale su QEMU: bus fault -> HardFault, riga colpevole e indirizzo", { skip: !ok && "servono toolchain ARM, cmake, ninja, qemu, gdb-multiarch", timeout: 120000 }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "flt-"));
  let q;
  const c = new DebugController();
  try {
    const p = fw.generateProject({ name: "app", target: "cortex-m", mcu: "STM32F207ZG", core: "cortex-m3", flashKB: 1024, ramKB: 128 });
    for (const [k, v] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); }
    fs.writeFileSync(path.join(d, "src/main.c"), "volatile unsigned counter;\nint main(void)\n{\n  counter = 1;\n  *(volatile unsigned *)0xA0000000UL = 0x1234; /* indirizzo inesistente */\n  for (;;) { counter++; }\n}\n");
    const sh = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: d, encoding: "utf8" }); assert.strictEqual(r.status, 0, cmd + "\n" + r.stdout + r.stderr); };
    sh("cmake", ["-S", ".", "-B", "build", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", "-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain.cmake"]);
    sh("cmake", ["--build", "build"]);
    const port = 38000 + Math.floor(Math.random() * 1500);
    q = spawn("qemu-system-arm", ["-M", "netduinoplus2", "-kernel", path.join(d, "build/app.elf"), "-S", "-gdb", "tcp::" + port, "-display", "none", "-serial", "none", "-monitor", "none"], { stdio: "ignore" });
    await waitPort(port);
    const ev = []; c.on("event", (e) => ev.push(e));
    const r = await c.start({ type: "gdbserver", program: path.join(d, "build/app.elf"), target: "127.0.0.1:" + port, gdbPath: "gdb-multiarch", remoteKind: "remote", postConnect: "break Default_Handler", ignoreNoSymbols: true }, [], { cwd: d, env: process.env });
    assert.deepStrictEqual(r, { ok: true }, JSON.stringify(r));
    await c.ctl("continue");
    const t0 = Date.now(); let stop = null;
    while (Date.now() - t0 < 15000 && !stop) { stop = ev.find((e) => e.type === "stopped" && e.frame && F.isFaultFunction(e.frame.func)); if (!stop) await new Promise((x) => setTimeout(x, 100)); }
    assert.ok(stop, "il programma deve fermarsi in Default_Handler: " + JSON.stringify(ev.map((e) => e.type)));
    const a = await c.faultAnalysis();
    assert.deepStrictEqual(a.faultAddr, { kind: "BFAR", value: 0xA0000000 }, a.text);
    assert.ok(a.items.some((x) => x.name === "PRECISERR") && a.items.some((x) => x.name === "FORCED"), a.text);
    assert.ok(a.loc && /main\.c$/.test(a.loc.file) && a.loc.line >= 5 && a.loc.line <= 6, "riga colpevole: " + JSON.stringify(a.loc) + "\n" + a.text);
    assert.match(a.text, /0xa0000000/);
    if (process.env.SHOW_FAULT) console.log(a.text, JSON.stringify(a.loc));
  } finally { try { await c.stop(); } catch (e) { /* gia' chiuso */ } if (q) q.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});
