"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const svd = require("../lib/svd");

const XML = `<?xml version="1.0"?><device><name>TEST</name><size>32</size><access>read-write</access><peripherals>
<peripheral><name>GPIOA</name><description>GPIO A</description><baseAddress>0x40020000</baseAddress><registers>
 <register><name>MODER</name><addressOffset>0x0</addressOffset><resetValue>0xA8000000</resetValue><fields>
  <field><name>MODE5</name><bitOffset>10</bitOffset><bitWidth>2</bitWidth><enumeratedValues><enumeratedValue><name>Output</name><description>uscita</description><value>1</value></enumeratedValue></enumeratedValues></field>
 </fields></register>
 <register><name>ODR</name><addressOffset>0x14</addressOffset></register>
 <register><dim>2</dim><dimIncrement>4</dimIncrement><name>AFR[%s]</name><addressOffset>0x20</addressOffset></register>
 <cluster><name>C</name><addressOffset>0x100</addressOffset><register><name>X</name><addressOffset>0x4</addressOffset></register></cluster>
</registers></peripheral>
<peripheral derivedFrom="GPIOA"><name>GPIOB</name><baseAddress>0x40020400</baseAddress></peripheral>
<peripheral><name>UART</name><baseAddress>0x40011000</baseAddress><registers>
 <register><name>DR</name><addressOffset>0x4</addressOffset><access>read-only</access><readAction>clear</readAction></register>
 <register><name>CR</name><addressOffset>0x0</addressOffset><access>write-only</access></register></registers></peripheral>
</peripherals></device>`;

test("periferiche, derivedFrom, array e cluster", () => {
  const d = svd.parse(XML);
  assert.deepEqual(d.peripherals.map((p) => p.name), ["UART", "GPIOA", "GPIOB"]);
  const b = d.peripherals.find((p) => p.name === "GPIOB");
  assert.equal(b.base, 0x40020400); assert.equal(b.registers.length, d.peripherals.find((p) => p.name === "GPIOA").registers.length);
  const a = d.peripherals.find((p) => p.name === "GPIOA");
  assert.deepEqual(a.registers.map((r) => [r.name, r.offset]), [["MODER", 0], ["ODR", 0x14], ["AFR0", 0x20], ["AFR1", 0x24], ["C_X", 0x104]]);
  assert.equal(a.registers[0].reset, 0xA8000000);
});
test("decodifica dei campi e valori simbolici", () => {
  const r = svd.parse(XML).peripherals.find((p) => p.name === "GPIOA").registers[0];
  const f = svd.decode(r, 0x400)[0];
  assert.equal(f.value, 1); assert.match(f.text, /^Output/);
});
test("scrittura di un campo senza toccare gli altri", () => {
  const r = svd.parse(XML).peripherals.find((p) => p.name === "GPIOA").registers[0];
  assert.equal(svd.withField(r, 0xA8000000, "MODE5", 1) >>> 0, 0xA8000400);
  assert.equal(svd.withField(r, 0xFFFFFFFF, "MODE5", 0) >>> 0, 0xFFFFF3FF);
});
test("registri che non vanno letti automaticamente", () => {
  const u = svd.parse(XML).peripherals.find((p) => p.name === "UART").registers;
  assert.equal(svd.canRead(u.find((r) => r.name === "DR")), false);
  assert.equal(svd.canRead(u.find((r) => r.name === "CR")), false);
  assert.equal(svd.canWrite(u.find((r) => r.name === "DR")), false);
});
test("scelta del file SVD per MCU", () => {
  const files = ["STM32F407.svd", "STM32F427.svd", "STM32F7x6.svd", "STM32L4x6.svd", "STM32G474.svd", "STM32G4x1.svd"];
  assert.equal(svd.bestSvd("STM32F407VG", files), "STM32F407.svd");
  assert.equal(svd.bestSvd("STM32F746ZG", files), "STM32F7x6.svd");
  assert.equal(svd.bestSvd("STM32L476RG", files), "STM32L4x6.svd");
  assert.equal(svd.bestSvd("STM32G474RE", files), "STM32G474.svd");
  assert.equal(svd.bestSvd("STM32H743ZI", files), null);
});
test("file non SVD: errore chiaro", () => { assert.throws(() => svd.parse("<a/>"), /SVD/); });
test("SVD reale (se presente): STM32F407 ha GPIOA, RCC, USART1", { skip: !fs.existsSync(process.env.SVD_SAMPLE || "/nonexistent") }, () => {
  const d = svd.parse(fs.readFileSync(process.env.SVD_SAMPLE, "utf8"));
  for (const n of ["GPIOA", "RCC", "USART1"]) assert.ok(d.peripherals.some((p) => p.name === n), n);
});
