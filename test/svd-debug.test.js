"use strict";
// Lettura e scrittura reale dei registri (decodificati da un SVD) attraverso gdb e QEMU.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const { spawnSync, spawn } = require("child_process");
const fw = require("../lib/firmware");
const svd = require("../lib/svd");
const { DebugController } = require("../lib/debugsession");

const hasTool = (t) => spawnSync("sh", ["-c", `command -v ${t}`]).status === 0;
const ok = ["arm-none-eabi-gcc", "cmake", "ninja", "qemu-system-arm", "gdb-multiarch"].every(hasTool);
async function waitPort(port, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await new Promise((r) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); r(true); }); s.on("error", () => r(false)); })) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("QEMU non risponde");
}
const SVD = `<device><name>M4</name><size>32</size><peripherals><peripheral><name>SCB</name><baseAddress>0xE000ED00</baseAddress><registers>
 <register><name>CPUID</name><addressOffset>0x0</addressOffset><access>read-only</access><fields><field><name>PARTNO</name><bitOffset>4</bitOffset><bitWidth>12</bitWidth></field></fields></register>
 <register><name>VTOR</name><addressOffset>0x8</addressOffset><fields><field><name>TBLOFF</name><bitOffset>7</bitOffset><bitWidth>25</bitWidth></field></fields></register></registers></peripheral>
 <peripheral><name>RAMREG</name><baseAddress>0x20010000</baseAddress><registers><register><name>R</name><addressOffset>0x0</addressOffset><fields><field><name>F</name><bitOffset>8</bitOffset><bitWidth>4</bitWidth></field></fields></register></registers></peripheral></peripherals></device>`;
const le = (contents) => { let v = 0n; const b = contents.match(/../g).map((x) => parseInt(x, 16)); for (let i = b.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v; };

test("registri SVD letti e scritti su QEMU (SCB: CPUID, VTOR)", { skip: !ok && "servono toolchain ARM, cmake, ninja, qemu, gdb-multiarch", timeout: 120000 }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "svd-"));
  let q; const c = new DebugController();
  try {
    const p = fw.generateProject({ name: "app", target: "cortex-m", mcu: "STM32F207ZG", core: "cortex-m3", flashKB: 1024, ramKB: 128 });
    for (const [k, v] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); }
    fs.writeFileSync(path.join(d, "src/main.c"), "volatile unsigned counter;\nint main(void)\n{\n  for (;;) { counter++; }\n}\n");
    const sh = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: d, encoding: "utf8" }); assert.strictEqual(r.status, 0, cmd + "\n" + r.stdout + r.stderr); };
    sh("cmake", ["-S", ".", "-B", "build", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", "-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain.cmake"]);
    sh("cmake", ["--build", "build"]);
    const port = 38000 + Math.floor(Math.random() * 1500);
    q = spawn("qemu-system-arm", ["-M", "netduinoplus2", "-kernel", path.join(d, "build/app.elf"), "-S", "-gdb", "tcp::" + port, "-display", "none", "-serial", "none", "-monitor", "none"], { stdio: "ignore" });
    await waitPort(port);
    const ev = []; c.on("event", (e) => ev.push(e));
    const r = await c.start({ type: "gdbserver", program: path.join(d, "build/app.elf"), target: "127.0.0.1:" + port, gdbPath: "gdb-multiarch", remoteKind: "remote", postConnect: "break main", ignoreNoSymbols: true }, [], { cwd: d, env: process.env });
    assert.deepStrictEqual(r, { ok: true }, JSON.stringify(r));
    await c.ctl("continue");
    for (let t0 = Date.now(); Date.now() - t0 < 15000 && !ev.some((e) => e.type === "stopped"); ) await new Promise((x) => setTimeout(x, 100));
    assert.ok(ev.some((e) => e.type === "stopped"), "fermo in main");

    const dev = svd.parse(SVD), scb = dev.peripherals.find((x) => x.name === "SCB");
    const reg = (n) => scb.registers.find((x) => x.name === n);
    const addr = (n) => "0x" + (scb.base + reg(n).offset).toString(16);
    // lettura a blocco dell'intera periferica (CPUID..VTOR), come fa il pannello
    const blk = await c.memory("0x" + scb.base.toString(16), 12);
    const cpuid = le(blk.contents.slice(0, 8));
    const f = svd.decode(reg("CPUID"), Number(cpuid)).find((x) => x.name === "PARTNO");
    assert.strictEqual(f.value, 0xC24, "Cortex-M4 atteso, CPUID=0x" + cpuid.toString(16));
    // scrittura di un campo con lettura-modifica-scrittura e rilettura (su RAM: gdb non scrive nei registri di sistema di QEMU)
    const ram = dev.peripherals.find((x) => x.name === "RAMREG"), rr = ram.registers[0], ra = "0x" + ram.base.toString(16);
    await c.writeMemory(ra, "ffffffff");
    const cur = Number(le((await c.memory(ra, 4)).contents));
    const nv = svd.withField(rr, cur, "F", 0x5);
    await c.writeMemory(ra, Buffer.from([nv & 255, (nv >>> 8) & 255, (nv >>> 16) & 255, (nv >>> 24) & 255]).toString("hex"));
    const after = Number(le((await c.memory(ra, 4)).contents)) >>> 0;
    assert.strictEqual(after, 0xFFFFF5FF, "dopo la scrittura: 0x" + after.toString(16));
    assert.strictEqual(svd.decode(rr, after)[0].value, 5);
    // indirizzo inesistente: errore, non blocco
    await assert.rejects(() => c.memory("0xA0000000", 4));
  } finally { try { await c.stop(); } catch (e) { /* chiuso */ } if (q) q.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});
