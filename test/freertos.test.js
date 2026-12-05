"use strict";
// Lettura dei task FreeRTOS reale (kernel ufficiale, 3 task) su QEMU + gdb. Salta se non c'e' il kernel o gli strumenti.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path"), net = require("net");
const { spawnSync, spawn } = require("child_process");
const fw = require("../lib/firmware");
const rt = require("../lib/freertos");
const { DebugController } = require("../lib/debugsession");

const hasTool = (t) => spawnSync("sh", ["-c", `command -v ${t}`]).status === 0;
const KERNEL = process.env.FREERTOS_KERNEL || "/tmp/frk";
const ok = ["arm-none-eabi-gcc", "cmake", "ninja", "qemu-system-arm", "gdb-multiarch"].every(hasTool) && fs.existsSync(path.join(KERNEL, "tasks.c"));
async function waitPort(port, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await new Promise((r) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); r(true); }); s.on("error", () => r(false)); })) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("QEMU non risponde");
}
const CFG = `#define configUSE_PREEMPTION 1
#define configUSE_IDLE_HOOK 0
#define configUSE_TICK_HOOK 0
#define configCHECK_FOR_STACK_OVERFLOW 0
#define configUSE_TRACE_FACILITY 0
#define configCPU_CLOCK_HZ 16000000UL
#define configTICK_RATE_HZ 1000
#define configMAX_PRIORITIES 5
#define configMINIMAL_STACK_SIZE 128
#define configTOTAL_HEAP_SIZE 16384
#define configMAX_TASK_NAME_LEN 12
#define configUSE_16_BIT_TICKS 0
#define configUSE_MUTEXES 1
#define configUSE_TIMERS 0
#define configSUPPORT_DYNAMIC_ALLOCATION 1
#define configKERNEL_INTERRUPT_PRIORITY 255
#define configMAX_SYSCALL_INTERRUPT_PRIORITY 191
#define configPRIO_BITS 4
#define INCLUDE_vTaskDelay 1
#define INCLUDE_vTaskSuspend 1
#define INCLUDE_uxTaskGetStackHighWaterMark 1
#define vPortSVCHandler SVC_Handler
#define xPortPendSVHandler PendSV_Handler
#define xPortSysTickHandler SysTick_Handler
`;
const MAIN = `#include "FreeRTOS.h"
#include "task.h"
volatile unsigned blink, sensor;
static void vBlink(void *p) { (void)p; for (;;) { blink++; vTaskDelay(50); } }
static void vSensor(void *p) { volatile char buf[200]; (void)p; for (unsigned i = 0;; i++) { buf[i % 200] = (char)i; sensor++; vTaskDelay(20); } }
static void vWaiter(void *p) { (void)p; vTaskSuspend(NULL); for (;;) { } }
int main(void) { xTaskCreate(vBlink, "Blink", 128, NULL, 2, NULL); xTaskCreate(vSensor, "Sensor", 256, NULL, 1, NULL); xTaskCreate(vWaiter, "Waiter", 128, NULL, 3, NULL); vTaskStartScheduler(); for (;;) { } }
`;
const le = (hex) => hex.match(/../g).map((x) => parseInt(x, 16));

test("FreeRTOS: elenco task su QEMU (nomi, stati, priorita', stack)", { skip: !ok && "servono toolchain ARM, cmake, ninja, qemu, gdb-multiarch e il kernel FreeRTOS (FREERTOS_KERNEL)", timeout: 180000 }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "rtos-"));
  let q; const c = new DebugController();
  try {
    const p = fw.generateProject({ name: "app", target: "cortex-m", mcu: "STM32F207ZG", core: "cortex-m3", flashKB: 1024, ramKB: 128 });
    for (const [k, v] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); }
    fs.mkdirSync(path.join(d, "rtos"));
    for (const f of ["tasks.c", "list.c", "queue.c"]) fs.copyFileSync(path.join(KERNEL, f), path.join(d, "rtos", f));
    for (const f of fs.readdirSync(path.join(KERNEL, "include"))) fs.copyFileSync(path.join(KERNEL, "include", f), path.join(d, "rtos", f));
    fs.copyFileSync(path.join(KERNEL, "portable/GCC/ARM_CM3/port.c"), path.join(d, "rtos/port.c"));
    fs.copyFileSync(path.join(KERNEL, "portable/GCC/ARM_CM3/portmacro.h"), path.join(d, "rtos/portmacro.h"));
    fs.copyFileSync(path.join(KERNEL, "portable/MemMang/heap_4.c"), path.join(d, "rtos/heap_4.c"));
    fs.writeFileSync(path.join(d, "rtos/FreeRTOSConfig.h"), "#ifndef FRC_H\n#define FRC_H\n" + CFG + "#endif\n");
    fs.writeFileSync(path.join(d, "src/main.c"), MAIN);
    const cm = path.join(d, "CMakeLists.txt");
    fs.writeFileSync(cm, fs.readFileSync(cm, "utf8").replace("add_executable(${PROJECT_NAME}.elf src/main.c src/startup.c)", "add_executable(${PROJECT_NAME}.elf src/main.c src/startup.c rtos/tasks.c rtos/list.c rtos/queue.c rtos/port.c rtos/heap_4.c)\ntarget_include_directories(${PROJECT_NAME}.elf PRIVATE rtos)"));
    const sh = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: d, encoding: "utf8" }); assert.strictEqual(r.status, 0, cmd + "\n" + r.stdout + r.stderr); };
    sh("cmake", ["-S", ".", "-B", "build", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", "-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain.cmake"]);
    sh("cmake", ["--build", "build"]);
    const port = 38000 + Math.floor(Math.random() * 1500);
    q = spawn("qemu-system-arm", ["-M", "netduinoplus2", "-kernel", path.join(d, "build/app.elf"), "-S", "-gdb", "tcp::" + port, "-display", "none", "-serial", "none", "-monitor", "none"], { stdio: "ignore" });
    await waitPort(port);
    const ev = []; c.on("event", (e) => ev.push(e));
    const r = await c.start({ type: "gdbserver", program: path.join(d, "build/app.elf"), target: "127.0.0.1:" + port, gdbPath: "gdb-multiarch", remoteKind: "remote", postConnect: "tbreak vTaskDelay", ignoreNoSymbols: true }, [], { cwd: d, env: process.env });
    assert.deepStrictEqual(r, { ok: true }, JSON.stringify(r));
    await c.ctl("continue");
    for (let t0 = Date.now(); Date.now() - t0 < 20000 && !ev.some((e) => e.type === "stopped"); ) await new Promise((x) => setTimeout(x, 100));
    assert.ok(ev.some((e) => e.type === "stopped"), "fermo in vTaskDelay");
    await new Promise((x) => setTimeout(x, 300));
    const snap = await rt.snapshot(async (e) => (await c.evaluate(e)).value, async (a, n) => le((await c.memory("0x" + a.toString(16), n)).contents));
    const by = Object.fromEntries(snap.tasks.map((t) => [t.name, t]));
    assert.ok(by.Blink && by.Sensor && by.Waiter && by.IDLE, JSON.stringify(snap.tasks.map((t) => t.name)));
    assert.strictEqual(by.Blink.priority, 2); assert.strictEqual(by.Sensor.priority, 1); assert.strictEqual(by.Waiter.priority, 3);
    assert.strictEqual(by.Waiter.state, "Suspended");
    assert.strictEqual(by.IDLE.priority, 0);
    assert.ok(["Running", "Blocked", "Ready"].includes(by.Blink.state) && ["Running", "Blocked", "Ready"].includes(by.Sensor.state));
    assert.ok(["Blocked", "Ready", "Running"].includes(by.IDLE.state));
    assert.strictEqual(snap.tasks.filter((t) => t.state === "Running").length, 1);
    assert.ok(by.Sensor.minFree > 0 && by.Sensor.minFree < 256 * 4, "stack Sensor consumato in parte: " + by.Sensor.minFree);
    assert.ok(Number.isInteger(snap.ticks) && snap.ticks >= 0);
  } finally { try { await c.stop(); } catch (e) { /* ignorato */ } if (q) q.kill(); }
});
