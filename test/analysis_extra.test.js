const test = require("node:test");
const assert = require("node:assert");
const a = require("../lib/analysis.js");

test("parseCompilerOutput: gcc e msvc", () => {
  const r = a.parseCompilerOutput(
    "../src/main.c:7:5: error: 'x' undeclared (first use in this function)\n" +
    "In file included from a.c:1:\n../src/a.h:3:1: warning: unused variable 'y' [-Wunused]\n" +
    "../src/a.h:4:2: note: declared here\n" +
    "  7 |     x = 1;\n" +
    "C:\\p\\main.c(12,3): error C2065: 'z': identificatore non dichiarato\n" +
    "ninja: build stopped\n");
  assert.equal(r.length, 4);
  assert.deepEqual([r[0].file, r[0].line, r[0].col, r[0].severity], ["../src/main.c", 7, 5, "error"]);
  assert.equal(r[1].severity, "warning");
  assert.equal(r[2].severity, "info");
  assert.deepEqual([r[3].file, r[3].line, r[3].col, r[3].severity], ["C:\\p\\main.c", 12, 3, "error"]);
});

const { spawnSync } = require("child_process");
test("la configurazione .clangd generata non produce avvisi in clangd reale", { skip: spawnSync("which", ["clangd"]).status !== 0 }, () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "clangd-cfg-"));
  fs.writeFileSync(path.join(d, "a.c"), "int main(void){return 0;}\n");
  fs.writeFileSync(path.join(d, "compile_commands.json"), JSON.stringify([{ directory: d, command: "cc -c a.c", file: path.join(d, "a.c") }]));
  fs.mkdirSync(path.join(d, "build/debug"), { recursive: true });
  fs.copyFileSync(path.join(d, "compile_commands.json"), path.join(d, "build/debug/compile_commands.json"));
  fs.writeFileSync(path.join(d, ".clangd"), a.clangdFile({ dbDir: "build/debug" }));
  const r = spawnSync("clangd", ["--check=" + path.join(d, "a.c")], { encoding: "utf8", timeout: 60000 });
  const bad = (r.stderr + r.stdout).split("\n").filter((l) => /config (warning|error)/i.test(l));
  assert.deepEqual(bad, []);
});
