const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const pc = require("../lib/pinconfig");

const PINS = [
  { port: "A", pin: 5, mode: "output", otype: "pp", pull: "none", speed: "low", initial: 1, label: "led" },
  { port: "A", pin: 9, mode: "af", af: 7, otype: "pp", pull: "up", speed: "high" },
  { port: "A", pin: 10, mode: "af", af: 7, pull: "up" },
  { port: "C", pin: 13, mode: "input", pull: "up", label: "btn" },
  { port: "B", pin: 0, mode: "analog" },
];
test("pinconfig: validazione", () => {
  assert.ok(pc.validate([{ port: "A", pin: 1, mode: "af" }], "F4").some((e) => /AF/.test(e)));
  assert.ok(pc.validate([{ port: "A", pin: 1, mode: "input" }, { port: "A", pin: 1, mode: "input" }], "F4").some((e) => /due volte/.test(e)));
  assert.ok(pc.validate([{ port: "A", pin: 1, mode: "input", label: "1x" }], "F4").length);
  assert.ok(pc.validate([], "ZZ").length);
});
test("pinconfig: embed/extract", () => {
  const { header } = pc.generate({ family: "F4", pins: PINS });
  assert.deepStrictEqual(pc.extract(pc.embed(header, PINS)), PINS);
});

// Compila l'header contro una memoria simulata e controlla i valori dei registri.
function run(family, pins, checks) {
  const g = pc.gpioOf(family);
  const { header } = pc.generate({ family, pins });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pins-"));
  fs.writeFileSync(path.join(dir, "board_pins.h"), header);
  fs.writeFileSync(path.join(dir, "t.c"), `
#include <stdio.h>
#include <stdint.h>
static uint32_t mem[0x40000];
static uint32_t *slot(uint32_t a) { return &mem[(a - 0x${(Math.min(g.base, g.rcc) & ~0xFFFF).toString(16)}u) / 4]; }
#define BOARD_REG(a) (*slot((uint32_t)(a)))
#include "board_pins.h"
int main(void) {
  for (uint32_t i = 0; i < 0x40000; i++) mem[i] = 0;
  board_pins_init();
${checks.map((c) => `  printf("%08X\\n", (unsigned)*slot(0x${c.toString(16)}u));`).join("\n")}
  return 0;
}`);
  const bin = path.join(dir, "t");
  const cc = spawnSync("gcc", ["-Wall", "-Werror", "-o", bin, path.join(dir, "t.c")], { encoding: "utf8" });
  assert.strictEqual(cc.status, 0, cc.stderr);
  return spawnSync(bin, { encoding: "utf8" }).stdout.trim().split("\n");
}
test("pinconfig: registri F4 su memoria simulata", () => {
  const A = 0x40020000, B = 0x40020400, C = 0x40020800;
  const out = run("F4", PINS, [A + 0x00, A + 0x04, A + 0x08, A + 0x0C, A + 0x24, A + 0x18, C + 0x00, C + 0x0C, B + 0x00, 0x40023830]);
  // MODER A: PA5 out(01<<10) PA9 AF(10<<18) PA10 AF(10<<20)
  assert.strictEqual(out[0], ((1 << 10) | (2 << 18) | (2 << 20)).toString(16).toUpperCase().padStart(8, "0"));
  assert.strictEqual(out[1], "00000000"); // push-pull
  assert.strictEqual(out[2], (2 << 18).toString(16).toUpperCase().padStart(8, "0")); // PA9 high; PA10 default low
  assert.strictEqual(out[3], ((1 << 18) | (1 << 20)).toString(16).toUpperCase().padStart(8, "0")); // pull-up
  assert.strictEqual(out[4], ((7 << 4) | (7 << 8)).toString(16).toUpperCase().padStart(8, "0")); // AFRH pin 9 e 10
  assert.strictEqual(out[5], (1 << 5).toString(16).toUpperCase().padStart(8, "0")); // BSRR: livello iniziale alto
  assert.strictEqual(out[6], "00000000"); // PC13 input
  assert.strictEqual(out[7], (1 << 26).toString(16).toUpperCase().padStart(8, "0")); // PC13 pull-up
  assert.strictEqual(out[8], "00000003"); // PB0 analogico
  assert.strictEqual(out[9], "00000007"); // clock A, B, C
});
test("pinconfig: registri F1 (CRL/CRH) su memoria simulata", () => {
  const A = 0x40010800;
  const pins = [{ port: "A", pin: 5, mode: "output", otype: "pp", speed: "low" }, { port: "A", pin: 9, mode: "af", otype: "pp", speed: "high" }, { port: "A", pin: 10, mode: "input", pull: "up" }];
  const out = run("F1", pins, [A + 0x00, A + 0x04, A + 0x0C, 0x40021018]);
  assert.strictEqual(out[0], (0x2 << 20).toString(16).toUpperCase().padStart(8, "0")); // PA5: MODE=10 CNF=00
  assert.strictEqual(out[1], ((0xB << 4) | (0x8 << 8)).toString(16).toUpperCase().padStart(8, "0")); // PA9 AF PP 50MHz=0xB, PA10 input pull=0x8
  assert.strictEqual(out[2], (1 << 10).toString(16).toUpperCase().padStart(8, "0")); // ODR pull-up PA10
  assert.strictEqual(out[3], "00000004");
});
