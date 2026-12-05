const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { inspectExecutable } = require("../lib/exeinfo.js");

const have = (c) => spawnSync("which", [c]).status === 0;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "exe-"));

test("PE sintetico con riferimento .pdb (Visual Studio)", () => {
  const d = tmp();
  const pe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(300), Buffer.from("RSDS"), Buffer.alloc(16, 7), Buffer.from([1, 0, 0, 0]), Buffer.from("C:\\Users\\giuse\\app\\build\\Debug\\app.pdb\0"), Buffer.alloc(100)]);
  const f = path.join(d, "app.exe"); fs.writeFileSync(f, pe);
  const r = inspectExecutable(f);
  assert.equal(r.format, "pe");
  assert.equal(r.pdb, "C:\\Users\\giuse\\app\\build\\Debug\\app.pdb");
  fs.writeFileSync(f, Buffer.concat([Buffer.from("MZ"), Buffer.from("RSDS qualcosa che non e' un percorso"), Buffer.alloc(50)]));
  assert.equal(inspectExecutable(f).pdb, null);
  assert.equal(inspectExecutable(path.join(d, "non-esiste")).format, "unknown");
});

test("ELF reale e PE MinGW reale non hanno riferimenti .pdb", { skip: !have("gcc") }, () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "a.c"), "int main(void){return 0;}\n");
  assert.equal(spawnSync("gcc", ["-g", "-o", path.join(d, "a"), path.join(d, "a.c")]).status, 0);
  assert.deepEqual([inspectExecutable(path.join(d, "a")).format, inspectExecutable(path.join(d, "a")).pdb], ["elf", null]);
  if (have("x86_64-w64-mingw32-gcc")) {
    assert.equal(spawnSync("x86_64-w64-mingw32-gcc", ["-g", "-o", path.join(d, "a.exe"), path.join(d, "a.c")]).status, 0);
    const r = inspectExecutable(path.join(d, "a.exe"));
    assert.deepEqual([r.format, r.pdb], ["pe", null]);
  }
});
