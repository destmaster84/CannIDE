#!/usr/bin/env node
// Scarica LLVM/clang ufficiale (release GitHub di llvm-project) e ne estrae in vendor/llvm solo cio' che serve a CannIDE:
// clang, clangd, clang-tidy, clang-format, lld, llvm-ar/objcopy/size e gli header interni del compilatore.
// Uso: node scripts/fetch-llvm.js [--platform linux|win32] [--version 20.1.8] [--keep-archive]
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");
const { spawnSync } = require("child_process");

const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const VERSION = arg("version", "20.1.8");
const PLATFORM = arg("platform", process.platform);
const ROOT = path.join(__dirname, "..");
const CACHE = path.join(ROOT, ".cache");
const OUT = path.join(ROOT, "vendor", "llvm");

const ASSET = {
  linux: { file: `LLVM-${VERSION}-Linux-X64.tar.xz`, top: `LLVM-${VERSION}-Linux-X64` },
  win32: { file: `clang+llvm-${VERSION}-x86_64-pc-windows-msvc.tar.xz`, top: `clang+llvm-${VERSION}-x86_64-pc-windows-msvc` },
}[PLATFORM];
if (!ASSET) { console.error("Piattaforma non supportata: " + PLATFORM + " (linux, win32)"); process.exit(2); }
const EXT = PLATFORM === "win32" ? ".exe" : "";
// Eseguibili reali da estrarre. Gli alias (clang++, ld.lld, llvm-ranlib, ...) si ricreano dopo: gli archivi Linux li hanno come link simbolici.
const REAL = ["clang", "clangd", "clang-tidy", "clang-format", "lld", "llvm-ar", "llvm-objcopy", "llvm-size"];
const WIN_ALIAS = { "clang++": "clang", "ld.lld": "lld", "lld-link": "lld", "llvm-ranlib": "llvm-ar", "llvm-strip": "llvm-objcopy" };
const LINUX_WRAP = { "clang++": 'exec "$d/clang" --driver-mode=g++ "$@"', "clang-cpp": 'exec "$d/clang" --driver-mode=cpp "$@"', "ld.lld": 'exec "$d/lld" -flavor gnu "$@"', "llvm-ranlib": 'exec "$d/llvm-ar" "$@"', "llvm-strip": 'exec "$d/llvm-objcopy" --strip-all "$@"' };

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const go = (u, hops) => https.get(u, { headers: { "User-Agent": "cannide-build" } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 8) { res.resume(); return go(res.headers.location, hops + 1); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} per ${u}`)); }
      const total = Number(res.headers["content-length"] || 0); let got = 0, last = 0;
      const tmp = dest + ".part"; const f = fs.createWriteStream(tmp);
      res.on("data", (d) => { got += d.length; if (got - last > 100e6) { last = got; process.stdout.write(`  ${Math.round(got / 1e6)} / ${Math.round(total / 1e6)} MB\n`); } });
      res.pipe(f);
      f.on("finish", () => f.close(() => { if (total && got !== total) return reject(new Error("download incompleto")); fs.renameSync(tmp, dest); resolve(); }));
      res.on("error", reject); f.on("error", reject);
    }).on("error", reject);
    go(url, 0);
  });
}

async function main() {
  if (fs.existsSync(path.join(OUT, "VERSION")) && fs.readFileSync(path.join(OUT, "VERSION"), "utf8").trim() === `${VERSION} ${PLATFORM}`) { console.log(`LLVM ${VERSION} (${PLATFORM}) gia' presente in vendor/llvm`); return; }
  fs.mkdirSync(CACHE, { recursive: true });
  const archive = path.join(CACHE, ASSET.file);
  if (!fs.existsSync(archive)) {
    const url = `https://github.com/llvm/llvm-project/releases/download/llvmorg-${VERSION}/${ASSET.file}`;
    console.log("Scarico " + url); await download(url, archive);
  } else console.log("Uso l'archivio in cache: " + archive);

  const tmp = path.join(CACHE, "extract-" + PLATFORM);
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  const members = [...REAL.map((n) => `${ASSET.top}/bin/${n}${PLATFORM === "linux" && n === "clang" ? "-" + VERSION.split(".")[0] : EXT}`), `${ASSET.top}/lib/clang/*/include/*`];
  if (PLATFORM === "win32") members[0] = `${ASSET.top}/bin/clang.exe`;
  const gnu = /GNU tar/.test(spawnSync("tar", ["--version"], { encoding: "utf8" }).stdout || "");
  console.log("Estraggo (qualche minuto: l'archivio e' compresso con xz)...");
  const r = spawnSync("tar", ["-xJf", archive, "-C", tmp, ...(gnu ? ["--wildcards"] : []), ...members], { stdio: "inherit", maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error("estrazione fallita (serve tar con supporto xz)");

  fs.rmSync(OUT, { recursive: true, force: true });
  const bin = path.join(OUT, "bin"); fs.mkdirSync(bin, { recursive: true });
  const src = path.join(tmp, ASSET.top);
  for (const n of REAL) {
    const from = path.join(src, "bin", n === "clang" && PLATFORM === "linux" ? "clang-" + VERSION.split(".")[0] : n + EXT);
    if (!fs.existsSync(from)) throw new Error("manca nell'archivio: " + path.relative(tmp, from));
    fs.copyFileSync(from, path.join(bin, n + EXT)); if (PLATFORM !== "win32") fs.chmodSync(path.join(bin, n), 0o755);
  }
  if (PLATFORM === "win32") for (const [alias, real] of Object.entries(WIN_ALIAS)) fs.copyFileSync(path.join(bin, real + EXT), path.join(bin, alias + EXT));
  else for (const [alias, body] of Object.entries(LINUX_WRAP)) { const p = path.join(bin, alias); fs.writeFileSync(p, `#!/bin/sh\nd=$(dirname "$(readlink -f "$0")")\n${body}\n`); fs.chmodSync(p, 0o755); }
  const lib = path.join(src, "lib", "clang");
  if (fs.existsSync(lib)) fs.cpSync(lib, path.join(OUT, "lib", "clang"), { recursive: true });
  fs.writeFileSync(path.join(OUT, "NOTICE.txt"), `LLVM ${VERSION} - Apache License 2.0 con LLVM Exceptions. Sorgenti e licenza: https://github.com/llvm/llvm-project/blob/llvmorg-${VERSION}/llvm/LICENSE.TXT\n`);
  fs.writeFileSync(path.join(OUT, "VERSION"), `${VERSION} ${PLATFORM}\n`);
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!process.argv.includes("--keep-archive")) { /* l'archivio resta in .cache per le build successive */ }
  const sz = (function du(d) { let t = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) t += e.isDirectory() ? du(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size; return t; })(OUT);
  console.log(`LLVM ${VERSION} pronto in vendor/llvm (${Math.round(sz / 1e6)} MB)`);
}
main().catch((e) => { console.error("Errore: " + e.message); process.exit(1); });
