"use strict";
const test = require("node:test");
const assert = require("node:assert");

let M;
test.before(async () => { M = await import("../src/renderer/plotdata.mjs"); });

test("Series: push, valueAt (hold), window con punto precedente", () => {
  const s = new M.Series();
  s.push(0, 1); s.push(1000, 3); s.push(2000, 2);
  assert.equal(s.valueAt(-1), null); assert.equal(s.valueAt(500), 1); assert.equal(s.valueAt(1000), 3); assert.equal(s.valueAt(5000), 2);
  assert.deepEqual(s.window(1500, 2500), [[1000, 3], [2000, 2]]);
  assert.equal(s.push(3000, NaN), false);
});

test("Series: altopiano compattato, limite di punti e di durata", () => {
  const s = new M.Series(100, 10000);
  for (let i = 0; i < 50; i++) s.push(i * 100, 5);
  assert.ok(s.length <= 3, "i valori costanti non crescono: " + s.length);
  assert.equal(s.last().t, 4900);
  const q = new M.Series(10, 1e9);
  for (let i = 0; i < 100; i++) q.push(i, i);
  assert.equal(q.length, 10); assert.equal(q.v[0], 90);
  const d = new M.Series(1000, 1000);
  for (let i = 0; i < 100; i++) d.push(i * 100, i);
  assert.ok(d.t[0] >= 8000 && d.t[0] <= 9000, "scartati i vecchi: " + d.t[0]);
});

test("computeRange e niceTicks", () => {
  const a = new M.Series(); a.push(0, 10); a.push(1000, 20);
  const r = M.computeRange([a], 0, 1000, 0);
  assert.deepEqual(r, { min: 10, max: 20 });
  const flat = new M.Series(); flat.push(0, 5);
  const rf = M.computeRange([flat], 0, 1000); assert.ok(rf.min < 5 && rf.max > 5);
  assert.deepEqual(M.computeRange([], 0, 1), { min: 0, max: 1 });
  const t = M.niceTicks(0, 100, 5);
  assert.deepEqual(t.ticks, [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(M.niceTicks(-1, 1, 4).ticks, [-1, -0.5, 0, 0.5, 1]);
  assert.equal(M.fmtTick(0.5, 0.5), "0.5");
});

test("decimate: poche colonne mantengono i picchi", () => {
  const pts = []; for (let i = 0; i < 10000; i++) pts.push([i, i === 5000 ? 100 : 0]);
  const d = M.decimate(pts, 0, 9999, 100);
  assert.ok(d.length < 800, "ridotti: " + d.length);
  assert.ok(d.some((p) => p[1] === 100), "il picco resta");
  const few = [[0, 1], [1, 2]]; assert.equal(M.decimate(few, 0, 1, 100), few);
});

test("toCsv: istanti uniti con mantenimento", () => {
  const a = new M.Series(); a.push(0, 1); a.push(2000, 3);
  const b = new M.Series(); b.push(1000, 10);
  const csv = M.toCsv({ a, b }, { t0: 0 });
  assert.equal(csv, "t_s;a;b\n0.000;1;\n1.000;1;10\n2.000;3;10\n");
  assert.match(M.toCsv({ a }, { decimal: "," }), /^t_s;a\n0,000;1/);
});
