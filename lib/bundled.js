// LLVM/clang incluso nel pacchetto: percorso della cartella (resources/llvm nell'app installata, vendor/llvm in sviluppo).
"use strict";
const fs = require("fs");
const path = require("path");

/** Radice di LLVM incluso, oppure "" se il pacchetto non lo contiene. */
function llvmRoot({ resourcesPath = process.resourcesPath, appDir = path.join(__dirname, ".."), exists = fs.existsSync, platform = process.platform } = {}) {
  const exe = platform === "win32" ? "clangd.exe" : "clangd";
  for (const r of [resourcesPath && path.join(resourcesPath, "llvm"), path.join(appDir, "vendor", "llvm")]) {
    if (r && exists(path.join(r, "bin", exe))) return r;
  }
  return "";
}
const binDir = (o) => { const r = llvmRoot(o); return r ? path.join(r, "bin") : ""; };
/** Percorso assoluto di uno strumento incluso (es. "clangd"), oppure "". */
function tool(name, o = {}) {
  const d = binDir(o); if (!d) return "";
  const p = path.join(d, name + ((o.platform || process.platform) === "win32" ? ".exe" : ""));
  return (o.exists || fs.existsSync)(p) ? p : "";
}
module.exports = { llvmRoot, binDir, tool };
