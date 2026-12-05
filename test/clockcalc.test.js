const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const cc = require("../lib/clockcalc");

test("clockcalc: F446 HSE 8 MHz -> 180 MHz (USB 48 MHz non esatto dal PLL principale)", () => {
  const r = cc.solve({ mcu: "STM32F446RE", source: "hse", hseHz: 8e6, targetHz: 180e6 });
  assert.strictEqual(r.sysclk, 180e6);
  assert.strictEqual(r.usbOk, false); // 360/Q non da' 48 MHz: serve PLLSAI
  assert.ok(r.od);
  assert.strictEqual(r.apb1, 45e6); assert.strictEqual(r.apb2, 90e6);
  assert.strictEqual(r.ws, 5);
  assert.strictEqual(r.vco / r.P, r.sysclk);
});
test("clockcalc: F407 HSE 8 MHz -> 168 MHz (M8 N336 P2 Q7)", () => {
  const r = cc.solve({ mcu: "STM32F407VG", source: "hse", hseHz: 8e6, targetHz: 168e6 });
  assert.strictEqual(r.P, 2); assert.strictEqual(r.vco, 336e6); assert.strictEqual(r.Q, 7);
  assert.strictEqual(r.sysclk, 168e6); assert.ok(r.usbOk); assert.strictEqual(r.od, false);
  assert.strictEqual(r.apb1, 42e6); assert.strictEqual(r.apb2, 84e6);
});
test("clockcalc: HSI e limiti", () => {
  const r = cc.solve({ mcu: "STM32F401RE", source: "hsi", targetHz: 84e6 });
  assert.strictEqual(r.sysclk, 84e6); assert.strictEqual(r.ws, 2);
  assert.ok(cc.solve({ mcu: "STM32F401RE", targetHz: 100e6 }).error);
  assert.ok(cc.solve({ mcu: "STM32G431RB", targetHz: 100e6 }).error);
});

function build(p, opt) {
  const { header } = cc.generate(p, opt);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clk-"));
  fs.writeFileSync(path.join(dir, "board_clock.h"), header);
  fs.writeFileSync(path.join(dir, "t.c"), `
#include <stdio.h>
#include <stdint.h>
static uint32_t mem[0x100000];
static uint32_t *slot(uint32_t a) { return &mem[(a - 0x40000000u) / 4]; }
#define BOARD_REG(a) (*slot((uint32_t)(a)))
#include "board_clock.h"
int main(void) {
  /* periferiche simulate che rispondono subito: HSERDY, PLLRDY, SWS=PLL, ODRDY, ODSWRDY */
  *slot(0x40023800u) = (1u<<17)|(1u<<25); *slot(0x40023808u) = 0x8u; *slot(0x40007004u) = (1u<<16)|(1u<<17);
  int ok = board_clock_init();
  printf("%d %08X %08X %08X %08X %08X\\n", ok, (unsigned)*slot(0x40023800u), (unsigned)*slot(0x40023804u), (unsigned)*slot(0x40023808u), (unsigned)*slot(0x40023C00u), (unsigned)*slot(0x40007000u));
  return 0;
}`);
  const bin = path.join(dir, "t");
  const r = spawnSync("gcc", ["-Wall", "-Werror", "-o", bin, path.join(dir, "t.c")], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  return spawnSync(bin, { encoding: "utf8" }).stdout.trim().split(" ");
}
test("clockcalc: codice F446 180 MHz su registri simulati", () => {
  const p = cc.solve({ mcu: "STM32F446RE", source: "hse", hseHz: 8e6, targetHz: 180e6 });
  const [ok, cr, pll, cfgr, acr, pwr] = build(p, { bypass: true });
  assert.strictEqual(ok, "1");
  assert.ok(parseInt(cr, 16) & (1 << 18), "HSEBYP");
  const v = parseInt(pll, 16);
  assert.strictEqual(v & 0x3F, p.M); assert.strictEqual((v >> 6) & 0x1FF, p.N); assert.strictEqual((((v >> 16) & 3) + 1) * 2, p.P); assert.ok(v & (1 << 22)); assert.strictEqual(v >>> 24, p.Q);
  assert.strictEqual(parseInt(acr, 16) & 0xF, 5);
  assert.strictEqual((parseInt(cfgr, 16) >> 10) & 7, 5); // APB1 /4
  assert.strictEqual((parseInt(cfgr, 16) >> 13) & 7, 4); // APB2 /2
  assert.ok(parseInt(pwr, 16) & (1 << 16) && parseInt(pwr, 16) & (1 << 17), "overdrive");
});
test("clockcalc: HSI senza HSE", () => {
  const p = cc.solve({ mcu: "STM32F401RE", source: "hsi", targetHz: 84e6 });
  const [ok, , pll] = build(p, {});
  assert.strictEqual(ok, "1"); assert.strictEqual(parseInt(pll, 16) & (1 << 22), 0);
});
test("clockcalc: embed/extract", () => { const c = { target: 84 }; assert.deepStrictEqual(cc.extract(cc.embed(cc.generate(cc.solve({ mcu: "STM32F401RE", targetHz: 84e6 })).header, c)), c); });

test("clockcalc: F103 HSE 8 MHz -> 72 MHz (x9, USB /1,5) su registri simulati", () => {
  const p = cc.solve({ mcu: "STM32F103C8", source: "hse", hseHz: 8e6, targetHz: 72e6 });
  assert.deepStrictEqual([p.mul, p.pre, p.apb1Div, p.ws, p.usbDiv], [9, 1, 2, 2, 1.5]);
  const { header } = cc.generate(p);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clk1-"));
  fs.writeFileSync(path.join(dir, "board_clock.h"), header);
  fs.writeFileSync(path.join(dir, "t.c"), `#include <stdio.h>
#include <stdint.h>
static uint32_t mem[0x100000];
static uint32_t *slot(uint32_t a) { return &mem[(a - 0x40000000u) / 4]; }
#define BOARD_REG(a) (*slot((uint32_t)(a)))
#include "board_clock.h"
int main(void) { *slot(0x40021000u) = (1u<<17)|(1u<<25); *slot(0x40021004u) = 0x8u;
  int ok = board_clock_init(); printf("%d %08X %08X %08X\\n", ok, (unsigned)*slot(0x40021000u), (unsigned)*slot(0x40021004u), (unsigned)*slot(0x40022000u)); return 0; }`);
  const bin = path.join(dir, "t");
  const r = spawnSync("gcc", ["-Wall", "-Werror", "-o", bin, path.join(dir, "t.c")], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  const [ok, cr, cfgr, acr] = spawnSync(bin, { encoding: "utf8" }).stdout.trim().split(" ");
  assert.strictEqual(ok, "1");
  const v = parseInt(cfgr, 16);
  assert.strictEqual((v >> 18) & 0xF, 9 - 2); // PLLMUL
  assert.ok(v & (1 << 16), "PLLSRC = HSE"); assert.strictEqual(v & (1 << 17), 0);
  assert.strictEqual((v >> 8) & 7, 4); // APB1 /2
  assert.strictEqual(v & (1 << 22), 0, "USBPRE = 0: /1,5");
  assert.ok(parseInt(cr, 16) & (1 << 24));
  assert.strictEqual(parseInt(acr, 16) & 7, 2);
});
test("clockcalc: F103 HSI e limiti", () => {
  const r = cc.solve({ mcu: "STM32F103C8", source: "hsi", targetHz: 64e6 });
  assert.strictEqual(r.sysclk, 64e6); assert.strictEqual(r.mul, 16);
  assert.ok(cc.solve({ mcu: "STM32F103C8", targetHz: 80e6 }).error);
  assert.ok(cc.solve({ mcu: "STM32F101C8", targetHz: 72e6 }).error);
});
