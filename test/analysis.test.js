const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const a = require("../lib/analysis.js");
const fx = (n) => fs.readFileSync(path.join(__dirname, "fixtures", n), "utf8");

test("cppcheck", () => {
  const r = a.parseCppcheck(fx("cppcheck.txt"));
  assert.equal(r.length, 3);
  assert.deepEqual([r[0].file, r[0].line, r[0].col, r[0].severity, r[0].id], ["bug.c", 7, 4, "error", "arrayIndexOutOfBounds"]);
  assert.ok(r[2].message.includes("Uninitialized variable"));
});

test("valgrind xml reale", () => {
  const r = a.parseValgrindXml(fx("valgrind.xml"));
  assert.equal(r.length, 3);
  assert.equal(r[0].kind, "InvalidWrite");
  assert.equal(r[0].what, "Invalid write of size 1");
  assert.equal(r[0].frames[0].fn, "main");
  assert.equal(r[0].frames[0].line, 7);
  assert.ok(r[0].frames[0].file.endsWith("bug.c"));
  assert.ok(r[0].aux[0].includes("0 bytes after a block of size 8"));
  assert.ok(r.some((e) => e.kind === "UninitCondition"));
  assert.ok(r.some((e) => /Leak/.test(e.kind)));
});

test("sanitizer: asan, ubsan, tsan reali", () => {
  const asan = a.parseSanitizer(fx("asan.txt"));
  assert.equal(asan[0].tool, "AddressSanitizer");
  assert.equal(asan[0].message, "heap-buffer-overflow");
  assert.deepEqual([asan[0].frames[0].fn, asan[0].frames[0].file, asan[0].frames[0].line], ["main", "/tmp/an/bug.c", 7]);
  assert.ok(!asan[0].frames.some((f) => f.fn === "_start"));
  const ub = a.parseSanitizer(fx("ub.txt"));
  assert.equal(ub.length, 1);
  assert.deepEqual([ub[0].frames[0].file, ub[0].frames[0].line, ub[0].frames[0].col], ["bug.c", 9, 22]);
  assert.ok(ub[0].message.startsWith("signed integer overflow"));
  const ts = a.parseSanitizer(fx("tsan.txt"));
  assert.equal(ts[0].tool, "ThreadSanitizer");
  assert.equal(ts[0].message, "data race");
  assert.ok(ts[0].frames.some((f) => f.fn === "w" && f.line === 3));
});

test("firstUserFrame", () => {
  const frames = [{ file: "../../../src/libsanitizer/x.cpp", line: 1 }, { file: "/proj/src/a.c", line: 5 }];
  assert.equal(a.firstUserFrame(frames, "/proj").line, 5);
  assert.equal(a.firstUserFrame([{ file: "/usr/lib/x.c", line: 2 }], "/proj"), null);
});

test("ctest json, clangd, args", () => {
  assert.deepEqual(a.parseCtestJson('{"tests":[{"name":"t1"},{"name":"t2"}]}'), ["t1", "t2"]);
  assert.deepEqual(a.parseCtestJson("non json"), []);
  assert.ok(a.clangdFile({ dbDir: "build/x" }).includes("CompilationDatabase: build/x"));
  const merged = a.mergeClangdArgs(["--background-index", "--query-driver=/old/*", "-j=4"], "/new/*");
  assert.deepEqual(merged, ["--background-index", "-j=4", "--query-driver=/new/*"]);
  assert.ok(a.mergeClangdArgs([], "/n/*").includes("--clang-tidy"));
  assert.equal(a.validArgs(["--addon=misra", "--suppress=unusedFunction"]), true);
  assert.equal(a.validArgs(["--x; rm -rf /"]), false);
});
