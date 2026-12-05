const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), path = require("path");
const mp = require("../lib/mapparse");
const map = fs.readFileSync(path.join(__dirname, "fixtures", "app.map"), "utf8");

test("mapparse: regioni e uso", () => {
  const r = mp.parse(map);
  assert.deepStrictEqual(r.regions.map((x) => x.name), ["FLASH", "RAM"]);
  assert.strictEqual(r.regions[0].used, 684);
  assert.strictEqual(r.regions[1].used, 0);
});
test("mapparse: sezioni e oggetti escludono debug", () => {
  const r = mp.parse(map);
  assert.deepStrictEqual(r.sections.map((s) => s.name), [".isr_vector", ".text"]);
  assert.deepStrictEqual(r.objects.map((o) => [o.name, o.size]), [["startup.c", 608], ["main.c", 76]]);
});
test("mapparse: compare", () => {
  const a = mp.parse(map), b = JSON.parse(JSON.stringify(a));
  b.regions[0].used += 100; b.objects[1].size += 100;
  const c = mp.compare(a, b);
  assert.strictEqual(c.regions[0].delta, 100);
  assert.strictEqual(c.objects[0].name, "main.c");
});
test("mapparse: who", () => {
  assert.deepStrictEqual(mp.who("/x/libc_nano.a(lib_a-printf.o)"), { name: "libc_nano.a", member: "printf.o" });
});
