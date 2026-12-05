const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const ct = require("../lib/ctest");

test("ctest: selector e parse JUnit", () => {
  assert.strictEqual(ct.selector(["a.b", "c"]), "^(a\\.b|c)$");
  const r = ct.parseJunit('<testsuite><testcase name="a&amp;b" time="0.5" status="run"><system-out>ok\n</system-out></testcase><testcase name="x" time="1" status="fail"><failure message="Failed"/><system-out>\nboom\n</system-out></testcase><testcase name="s" status="notrun"><skipped/></testcase></testsuite>');
  assert.deepStrictEqual(r.map((x) => [x.name, x.status]), [["a&b", "pass"], ["x", "fail"], ["s", "skip"]]);
  assert.strictEqual(r[1].output, "boom\n");
});
test("ctest: progetto reale (elenco ed esecuzione)", { skip: spawnSync("ctest", ["--version"]).status !== 0 }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ct-"));
  fs.writeFileSync(path.join(d, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20)\nproject(t C)\nenable_testing()\nadd_executable(ok ok.c)\nadd_executable(bad bad.c)\nadd_test(NAME alpha COMMAND ok)\nadd_test(NAME beta COMMAND bad)\n");
  fs.writeFileSync(path.join(d, "ok.c"), "int main(){return 0;}\n");
  fs.writeFileSync(path.join(d, "bad.c"), '#include <stdio.h>\nint main(){puts("boom");return 3;}\n');
  const b = path.join(d, "b");
  assert.strictEqual(spawnSync("cmake", ["-S", d, "-B", b, "-G", "Unix Makefiles"]).status, 0);
  assert.strictEqual(spawnSync("cmake", ["--build", b]).status, 0);
  const l = ct.parseList(spawnSync("ctest", ["--test-dir", b, "--show-only=json-v1"], { encoding: "utf8" }).stdout);
  assert.deepStrictEqual(l.map((t) => [t.name, t.line]), [["alpha", 6], ["beta", 7]]);
  assert.ok(l[0].file.endsWith("CMakeLists.txt"));
  const j = path.join(d, "j.xml");
  spawnSync("ctest", ["--test-dir", b, "-R", ct.selector(["beta"]), "--output-junit", j, "--output-on-failure"]);
  const r = ct.parseJunit(fs.readFileSync(j, "utf8"));
  assert.deepStrictEqual(r.map((x) => [x.name, x.status]), [["beta", "fail"]]);
  assert.match(r[0].output, /boom/);
});
