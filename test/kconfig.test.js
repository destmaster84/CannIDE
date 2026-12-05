const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const kc = require("../lib/kconfig.js");

const root = path.join(__dirname, "kc", "Kconfig");
const load = () => kc.parseKconfig(root, { readFile: (p) => fs.readFileSync(p, "utf8") });
const R = (m, u) => kc.resolve(m, u instanceof Map ? u : new Map(Object.entries(u || {})));

test("parse: simboli, source, help, menu", () => {
  const m = load();
  assert.equal(m.root.t, "Test config");
  assert.ok(m.symbols.has("SUBFEAT"));
  assert.equal(m.symbols.get("GPIO").help, "Abilita il supporto GPIO.\nSeconda riga.");
  assert.equal(m.warnings.length, 0);
  assert.equal(m.symbols.get("BUFSZ").ranges[0].hi, "4096");
});

test("espressioni", () => {
  const g = (n) => ({ A: "y", B: "n", C: "m", N: "42" }[n]);
  assert.equal(kc.evalExpr("A && !B", g), "y");
  assert.equal(kc.evalExpr("A && B", g), "n");
  assert.equal(kc.evalExpr("B || C", g), "m");
  assert.equal(kc.evalExpr("N > 10 && N = 42", g), "y");
  assert.equal(kc.evalExpr("UNKNOWN", g), "n");
});

test("default e dipendenze", () => {
  const m = load();
  let r = R(m, {});
  assert.equal(r.vals.get("GPIO_XLNX"), "n"); // GPIO e' n
  assert.equal(r.vals.get("MODULES"), "y");
  assert.equal(r.vals.get("BUFSZ"), "128");
  assert.equal(r.vals.get("NAME"), "cannide");
  r = R(m, { GPIO: "y" });
  assert.equal(r.vals.get("GPIO_XLNX"), "y");
  assert.equal(r.editable.get("GPIO_DEBUG"), true);
});

test("select forza il simbolo e dipendenza negata", () => {
  const m = load();
  const r = R(m, { LED: "y" });
  assert.equal(r.vals.get("GPIO"), "y");
  assert.equal(r.forced.get("GPIO"), "LED");
  assert.equal(r.editable.get("GPIO"), false);
  assert.equal(r.vals.get("SUBFEAT"), "n");
  assert.equal(r.editable.get("SUBFEAT"), false);
});

test("choice esclusiva", () => {
  const m = load();
  const u = new Map();
  kc.applySet(m, u, "SCHED_A", "y");
  kc.applySet(m, u, "SCHED_B", "y");
  const r = R(m, u);
  assert.equal(r.vals.get("SCHED_A"), "n");
  assert.equal(r.vals.get("SCHED_B"), "y");
});

test("serialize e parseConfig round trip", () => {
  const m = load();
  const u = new Map([["GPIO", "y"], ["BUFSZ", "256"], ["NAME", 'a"b']]);
  const old = "CONFIG_UNKNOWN_THING=y\n";
  const text = kc.serialize(m, R(m, u), old);
  assert.ok(text.includes("CONFIG_GPIO=y"));
  assert.ok(text.includes("CONFIG_BUFSZ=256"));
  assert.ok(text.includes('CONFIG_NAME="a\\"b"'));
  assert.ok(text.includes("CONFIG_UNKNOWN_THING=y"));
  assert.ok(!text.includes("SUBFEAT") || text.includes("# CONFIG_SUBFEAT is not set"));
  const back = kc.parseConfig(text);
  assert.equal(back.get("NAME"), 'a"b');
  assert.equal(back.get("GPIO"), "y");
});
