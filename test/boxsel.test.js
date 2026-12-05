const test = require("node:test");
const assert = require("node:assert");
test("boxsel", async () => {
  const b = await import("../src/renderer/boxsel.mjs");
  assert.equal(b.colOf("\tab", 1, 4), 4);
  assert.equal(b.colOf("ab", 5, 4), 5);
  assert.equal(b.offsetOf("\tab", 4, 4), 1);
  assert.equal(b.offsetOf("abc", 10, 4), 3);
  const lines = ["int a;", "x", "long_name = 1;"];
  const r = b.boxRanges(lines, { line: 0, col: 4 }, { line: 2, col: 2 });
  assert.deepEqual(r, [{ line: 0, from: 2, to: 4 }, { line: 1, from: 1, to: 1 }, { line: 2, from: 2, to: 4 }]);
  assert.deepEqual(b.moveHead(lines, { line: 0, col: 3 }, "down"), { line: 1, col: 3 });
  assert.deepEqual(b.moveHead(lines, { line: 0, col: 3 }, "end"), { line: 0, col: 6 });
  assert.deepEqual(b.moveHead(lines, { line: 0, col: 0 }, "wordRight"), { line: 0, col: 3 });
  assert.deepEqual(b.moveHead(lines, { line: 0, col: 0 }, "up"), { line: 0, col: 0 });
});
