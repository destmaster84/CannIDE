"use strict";
const test = require("node:test");
const assert = require("node:assert");
let M;
test.before(async () => { M = await import("../src/renderer/dockmodel.mjs"); });
const P = [{ id: "stack", home: "side" }, { id: "vars", home: "side" }, { id: "watch", home: "side" }, { id: "plot", home: "bottom" }];
const canon = P.map((p) => p.id);

test("defaultLayout e zoneOf", () => {
  const l = M.defaultLayout(P);
  assert.deepEqual(l.side, ["stack", "vars", "watch"]); assert.deepEqual(l.bottom, ["plot"]);
  assert.equal(M.zoneOf(l, "plot"), "bottom"); assert.equal(M.zoneOf(l, "x"), null);
});

test("move: verso destra, finestra mobile e ritorno al posto canonico", () => {
  let l = M.defaultLayout(P);
  l = M.move(l, "vars", "right", canon);
  assert.deepEqual(l.side, ["stack", "watch"]); assert.deepEqual(l.right, ["vars"]);
  l = M.move(l, "stack", "float", canon, { rect: { x: 10, y: 20, w: 100, h: 50 } });
  assert.deepEqual(l.float.stack, { x: 10, y: 20, w: 220, h: 120 }, "dimensioni minime");
  assert.equal(M.zoneOf(l, "stack"), "float");
  l = M.move(l, "vars", "side", canon); l = M.move(l, "stack", "side", canon);
  assert.deepEqual(l.side, ["stack", "vars", "watch"]); assert.deepEqual(l.right, []); assert.deepEqual(l.float, {});
  assert.throws(() => M.move(l, "stack", "mars", canon));
});

test("move: indice esplicito, immutabilita'", () => {
  const l0 = M.defaultLayout(P);
  const l1 = M.move(l0, "watch", "bottom", canon, { index: 0 });
  assert.deepEqual(l1.bottom, ["watch", "plot"]); assert.deepEqual(l0.side, ["stack", "vars", "watch"]);
});

test("sanitize: scarta sconosciuti/duplicati, aggiunge i nuovi pannelli", () => {
  const saved = { side: ["vars", "ghost", "vars"], right: ["stack"], float: { watch: { x: 5, y: 5, w: 300, h: 200 }, ghost2: {} }, rightWidth: 99999 };
  const l = M.sanitize(saved, P);
  assert.deepEqual(l.side, ["vars"]); assert.deepEqual(l.right, ["stack"]); assert.deepEqual(l.bottom, ["plot"]);
  assert.ok(l.float.watch && !l.float.ghost2); assert.equal(l.rightWidth, 900);
  assert.deepEqual(M.sanitize(null, P), { ...M.defaultLayout(P), floatZ: [] });
});

test("raise e setFloatRect", () => {
  let l = M.move(M.move(M.defaultLayout(P), "stack", "float", canon), "vars", "float", canon);
  assert.deepEqual(l.floatZ, ["stack", "vars"]);
  l = M.raise(l, "stack"); assert.deepEqual(l.floatZ, ["vars", "stack"]);
  l = M.setFloatRect(l, "stack", { x: 1, y: 2, w: 500, h: 400 }); assert.equal(l.float.stack.w, 500);
  assert.equal(M.setFloatRect(l, "nope", { x: 1, y: 1, w: 1, h: 1 }), l);
});
