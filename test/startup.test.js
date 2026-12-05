"use strict";
// B3: startup completo per STM32 (tabella vettori ufficiale ST, alias deboli, init_array, newlib-nano) e template blink.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, spawn } = require("child_process");
const f = require("../lib/firmware");
const mcu = require("../lib/mcu");
const st = require("../lib/startup");

test("tutti gli MCU del catalogo hanno una tabella di vettori e uno startup valido", () => {
  for (const m of mcu.STM32) {
    const t = st.irqTable(m.mcu);
    assert.ok(t && t.length >= 20, m.mcu + ": tabella assente");
    const i = mcu.stm32Info(m.mcu);
    const p = f.generateProject({ name: "p", target: "cortex-m", mcu: m.mcu, core: i.core, flashKB: i.flashKB, ramKB: i.ramKB, ramOrigin: i.ramOrigin });
    assert.deepStrictEqual(p.warnings, [], m.mcu);
    const c = p.files["src/startup.c"];
    assert.match(c, new RegExp(`vectors\\[${16 + t.length}\\]`), m.mcu);
    for (const n of t.filter(Boolean)) assert.ok(c.includes(`void ${n}_IRQHandler(void)`), `${m.mcu}: manca ${n}`);
  }
});

test("F407: USART2 allo slot 38 (nomi ST) e blink su PD12", () => {
  const t = st.irqTable("STM32F407VG");
  assert.strictEqual(t[38], "USART2");
  assert.strictEqual(t[4], "FLASH");
  assert.match(f.generateProject({ name: "b", target: "cortex-m", mcu: "STM32F407VG", core: "cortex-m4" }).files["src/main.c"], /LED_PORT 'D'[\s\S]*LED_PIN  12/);
});

test("blink: tutte le famiglie del catalogo; F1 con CRL/CRH, LED di default PC13", () => {
  for (const m of mcu.STM32) assert.match(f.generateProject({ name: "b", target: "cortex-m", mcu: m.mcu, core: mcu.stm32Info(m.mcu).core }).files["src/main.c"], /GPIOA_BASE/, m.mcu);
  const c8 = f.generateProject({ name: "b", target: "cortex-m", mcu: "STM32F103C8", core: "cortex-m3" }).files["src/main.c"];
  assert.match(c8, /LED_PORT 'C'[\s\S]*LED_PIN  13/);
  assert.match(c8, /GPIOA_BASE 0x40010800UL[\s\S]*0x0CUL[\s\S]*GPIO_CR\(p\)/);
  assert.doesNotMatch(c8, /MODER/);
});

test("MCU ignoto: tabella generica + avviso; M0 senza VTOR, M3 con STKALIGN", () => {
  const p = f.generateProject({ name: "x", target: "cortex-m", mcu: "STM32XYZ", core: "cortex-m0" });
  assert.strictEqual(p.warnings.length, 1);
  assert.doesNotMatch(p.files["src/startup.c"], /0xE000ED08/);
  assert.doesNotMatch(p.files["src/main.c"], /GPIO/);
  assert.match(f.generateProject({ name: "x", target: "cortex-m", core: "cortex-m3" }).files["src/startup.c"], /0xE000ED14UL \|= \(1UL << 9\)/);
  assert.match(f.generateProject({ name: "x", target: "cortex-m", core: "cortex-m4" }).files["src/startup.c"], /0xE000ED08UL = \(uint32_t\)vectors/);
});

test("nomi IRQ dai dati: solo identificatori", () => {
  for (const m of mcu.STM32) for (const n of st.irqTable(m.mcu)) if (n) assert.match(n, /^[A-Za-z][A-Za-z0-9_]*$/);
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
const hasTool = (cmd) => spawnSync(cmd, ["--version"], { encoding: "utf8" }).status === 0;
const ok = ["arm-none-eabi-gcc", "arm-none-eabi-g++", "cmake", "ninja", "qemu-system-arm", "gdb-multiarch"].every(hasTool);
test("B3: costruttori C++, libc, VTOR e IRQ reale su QEMU", { skip: !ok && "servono toolchain ARM, cmake, ninja, qemu, gdb-multiarch", timeout: 120000 }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "b3-"));
  let q;
  try {
    const p = f.generateProject({ name: "app", target: "cortex-m", mcu: "STM32F207ZG", core: "cortex-m3", flashKB: 1024, ramKB: 128 });
    for (const [k, v] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); }
    fs.writeFileSync(path.join(d, "CMakeLists.txt"), p.files["CMakeLists.txt"].replace("src/main.c src/startup.c", "src/main.c src/startup.c src/obj.cpp"));
    fs.writeFileSync(path.join(d, "src/obj.cpp"), `struct Base { virtual int v() { return 7; } virtual ~Base() {} };
struct D : Base { int x; D() : x(42) {} int v() override { return x; } };
D g_obj;                       // costruttore globale: deve girare prima di main
extern "C" int cpp_value(void) { Base &b = g_obj; return b.v(); }   // chiamata virtuale
`);
    fs.writeFileSync(path.join(d, "src/main.c"), `#include <stdio.h>
#include <string.h>
int cpp_value(void);
volatile unsigned hits, ready;
char text[32]; int initialized = 5; int zeroed;
void USART2_IRQHandler(void) { hits++; }
int main(void) {
  snprintf(text, sizeof text, "v=%d", cpp_value());
  ready = (initialized == 5 && zeroed == 0);
  *(volatile unsigned *)0xE000E104 = 1u << 6;   /* ISER1: abilita IRQ 38 (USART2) */
  *(volatile unsigned *)0xE000E204 = 1u << 6;   /* ISPR1: la mette in pending */
  __asm volatile ("dsb\\n\\tisb");
  for (;;) { }
}
`);
    const sh = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: d, encoding: "utf8" }); assert.strictEqual(r.status, 0, cmd + "\n" + r.stdout + r.stderr); return r.stdout; };
    sh("cmake", ["-S", ".", "-B", "build", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", "-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain.cmake"]);
    const build = sh("cmake", ["--build", "build"]);
    assert.doesNotMatch(build, /warning/i, build);
    const port = String(36000 + Math.floor(Math.random() * 2000));
    q = spawn("qemu-system-arm", ["-M", "netduinoplus2", "-kernel", path.join(d, "build/app.elf"), "-S", "-gdb", "tcp::" + port, "-display", "none", "-serial", "none", "-monitor", "none"], { stdio: "ignore" });
    await waitPort(port);
    // Il firmware pende USART2 (IRQ 38): il gestore deve essere quello della tabella generata (slot 16+38) e girare una volta.
    const g = spawnSync("gdb-multiarch", ["-batch", "-q", path.join(d, "build/app.elf"), "-ex", "target remote :" + port,
      "-ex", "break main", "-ex", "continue", "-ex", "delete",
      "-ex", "tbreak main.c:13", "-ex", "continue", // dopo snprintf, ready e IRQ pendente
      "-ex", 'printf "STATE text=%s ready=%u vtor_ok=%d hits=%u\\n", text, ready, (*(unsigned*)0xE000ED08 == (unsigned)&vectors), hits'
    ], { encoding: "utf8", timeout: 60000 });
    const out = g.stdout + g.stderr;
    assert.match(out, /STATE text=v=42 ready=1 vtor_ok=1 hits=1\b/, out);
  } finally { if (q) q.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});
