"use strict";
const test = require("node:test");
const assert = require("node:assert");
const boards = require("../lib/boards");
const mcu = require("../lib/mcu");

test("ogni scheda punta a un MCU del catalogo", () => {
  const known = new Set(mcu.STM32.map((d) => d.mcu));
  for (const b of boards.BOARDS) assert.ok(known.has(b.mcu), `${b.board} -> ${b.mcu} manca dal catalogo`);
});
test("nomi di scheda unici", () => {
  const n = boards.BOARDS.map((b) => b.board);
  assert.equal(new Set(n).size, n.length);
});
test("ricerca per scheda, MCU e parole parziali", () => {
  const l = boards.entries(mcu.STM32);
  assert.equal(boards.search(l, "nucleo f446")[0].mcu, "STM32F446RE");
  assert.ok(boards.search(l, "g474").some((e) => e.kind === "mcu"));
  assert.ok(boards.search(l, "disco").every((e) => /disco/i.test(e.label)));
  assert.equal(boards.search(l, "zzzz").length, 0);
  assert.equal(boards.search(l, "").length, l.length);
});
