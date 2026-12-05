"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const R = path.join(__dirname, "..", "src", "renderer");
const read = (f) => fs.readFileSync(path.join(R, f), "utf8");

test("startDebug: il percorso dal banco AMD non rimbalza su zynq.debug", () => {
  const d = read("debug.js");
  assert.match(d, /startDebug\(\{ reconfigure = false, fromWorkbench = false \} = \{\}\)/, "manca l'opzione fromWorkbench");
  assert.match(d, /isAmdProject\(\) && !reconfigure && !fromWorkbench/, "il routing AMD non esclude fromWorkbench");
});

test("banco AMD: il pulsante Debug avvia startDebug senza passare da debug.start", () => {
  const z = read("zynq.js");
  assert.match(z, /await startDebug\(\{ fromWorkbench: true \}\)/, "act('debug') deve chiamare startDebug({ fromWorkbench: true })");
  assert.ok(!/st\.close\(\); await runCommand\("debug\.start"\)/.test(z), "act('debug') richiama ancora debug.start: ciclo infinito di finestre");
});

test("banco AMD: una sola finestra alla volta", () => {
  const z = read("zynq.js");
  assert.match(z, /let wbOpen = false/, "manca il flag wbOpen");
  assert.match(z, /if \(wbOpen\) return;/, "amdDebug non blocca la seconda apertura");
  assert.match(z, /onClose: \(\) => \{ wbOpen = false; \}/, "la chiusura con Esc/backdrop non azzera wbOpen");
});
