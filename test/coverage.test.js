const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const cov = require("../lib/coverage");

test("coverage: merge e riepilogo", () => {
  const docs = [{ current_working_directory: "/p/b", files: [{ file: "../src/a.c", lines: [{ line_number: 1, count: 2 }, { line_number: 2, count: 0 }] }, { file: "/usr/include/x.h", lines: [{ line_number: 1, count: 1 }] }] },
    { current_working_directory: "/p/b", files: [{ file: "../src/a.c", lines: [{ line_number: 2, count: 3 }, { line_number: 3, count: 0 }] }] }];
  const s = cov.summarize(cov.merge(docs, "/p"));
  assert.strictEqual(s.files.length, 1);
  assert.deepStrictEqual(s.files[0].lines, { 1: 2, 2: 3, 3: 0 });
  assert.strictEqual(s.files[0].covered, 2); assert.strictEqual(s.files[0].pct, 66.7);
});
test("coverage: gcc e gcov reali", { skip: spawnSync("gcov", ["--version"]).status !== 0 }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cov-"));
  fs.mkdirSync(path.join(d, "src"));
  fs.writeFileSync(path.join(d, "src", "m.c"), "int f(int x) {\n  if (x > 0) {\n    return 1;\n  }\n  return 0;\n}\nint main(void) {\n  return f(1) - 1;\n}\n");
  const b = path.join(d, "build"); fs.mkdirSync(b);
  assert.strictEqual(spawnSync("gcc", ["--coverage", "-O0", "-o", path.join(b, "m"), path.join(d, "src", "m.c")], { cwd: b }).status, 0);
  assert.throws(() => cov.collect({ buildDir: b, root: d }), /Nessun dato/);
  assert.strictEqual(spawnSync(path.join(b, "m")).status, 0);
  const s = cov.collect({ buildDir: b, root: d });
  const f = s.files.find((x) => x.file.endsWith("m.c"));
  assert.ok(f, JSON.stringify(s.files.map((x) => x.file)));
  assert.strictEqual(f.lines[3] > 0, true, "riga return 1 eseguita");
  assert.strictEqual(f.lines[5], 0, "riga return 0 mai eseguita");
  assert.ok(f.pct > 60 && f.pct < 100);
  cov.clean(b); assert.throws(() => cov.collect({ buildDir: b, root: d }), /Nessun dato/);
});
