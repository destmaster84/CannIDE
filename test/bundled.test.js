const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const b = require("../lib/bundled");

test("bundled: cerca prima resources/llvm poi vendor/llvm", () => {
  const have = new Set([path.join("/app/res", "llvm", "bin", "clangd"), path.join("/app/src", "vendor", "llvm", "bin", "clangd")]);
  const exists = (p) => have.has(p);
  assert.strictEqual(b.llvmRoot({ resourcesPath: "/app/res", appDir: "/app/src", exists, platform: "linux" }), path.join("/app/res", "llvm"));
  have.delete(path.join("/app/res", "llvm", "bin", "clangd"));
  assert.strictEqual(b.llvmRoot({ resourcesPath: "/app/res", appDir: "/app/src", exists, platform: "linux" }), path.join("/app/src", "vendor", "llvm"));
});
test("bundled: assente -> stringa vuota; estensione .exe su Windows", () => {
  assert.strictEqual(b.llvmRoot({ resourcesPath: "/x", appDir: "/y", exists: () => false }), "");
  assert.strictEqual(b.tool("clangd", { resourcesPath: "/x", appDir: "/y", exists: () => false }), "");
  const win = path.join("/r", "llvm", "bin", "clangd.exe");
  assert.strictEqual(b.tool("clangd", { resourcesPath: "/r", appDir: "/y", exists: (p) => p === win || p.endsWith("bin" + path.sep + "clangd.exe"), platform: "win32" }), win);
});
