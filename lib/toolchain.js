// Toolchain da file di script (come l'"Environment file" di CLion): cattura dell'ambiente, diff, rilevamento compilatori.
"use strict";
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

const PATHLIKE = new Set(["PATH", "LD_LIBRARY_PATH", "LIBRARY_PATH", "PKG_CONFIG_PATH", "CMAKE_PREFIX_PATH", "PYTHONPATH", "MANPATH", "INFOPATH", "CPATH", "C_INCLUDE_PATH", "CPLUS_INCLUDE_PATH", "XDG_DATA_DIRS"]);
const VOLATILE = new Set(["_", "SHLVL", "PWD", "OLDPWD", "BASH_EXECUTION_STRING", "BASH_ARGV0", "COLUMNS", "LINES", "TERM_PROGRAM", "PS1"]);
const KNOWN_PREFIXES = ["arm-none-eabi-", "aarch64-none-elf-", "aarch64-none-linux-gnu-", "arm-none-linux-gnueabihf-", "aarch64-linux-gnu-", "arm-linux-gnueabihf-", "armr5-none-eabi-", "aarch64-xilinx-elf-", "arm-xilinx-eabi-", "riscv64-unknown-elf-", "riscv32-unknown-elf-", "xtensa-esp32-elf-"];

function validateScriptPath(p, platform = process.platform) {
  if (typeof p !== "string" || !p.trim()) return "percorso vuoto";
  if (/[\0\r\n]/.test(p)) return "caratteri non validi nel percorso";
  if (platform === "win32") {
    if (/["&%^|<>]/.test(p)) return "caratteri non supportati nel percorso (Windows)";
    if (!/\.(bat|cmd)$/i.test(p)) return "su Windows lo script di ambiente deve essere un file .bat o .cmd";
  }
  return null;
}

function classifyScript(file) {
  const b = path.basename(file || "").toLowerCase();
  if (/^environment-setup-/.test(b)) return "SDK Yocto";
  if (/^settings\d*\.(sh|bat|csh)$/.test(b)) return "AMD Vitis/Vivado";
  if (/^zephyr-env\.(sh|cmd)$/.test(b)) return "Zephyr";
  if (/^export\.(sh|bat)$/.test(b)) return "ESP-IDF / Pico SDK";
  return "Script personalizzato";
}

const validName = (n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n);

function parseEnvZero(buf) {
  const m = new Map();
  for (const e of buf.toString("utf8").split("\0")) {
    const i = e.indexOf("=");
    if (i <= 0) continue;
    const k = e.slice(0, i);
    if (validName(k)) m.set(k, e.slice(i + 1));
  }
  return m;
}

function parseEnvSet(text) {
  const m = new Map();
  for (const l of text.split(/\r?\n/)) {
    const i = l.indexOf("=");
    if (i <= 0) continue;
    m.set(l.slice(0, i), l.slice(i + 1));
  }
  return m;
}

const isPathLike = (k, platform) => PATHLIKE.has(platform === "win32" ? k.toUpperCase() : k);

/** Differenza fra ambiente base e ambiente dopo lo script. {set:{}, prepend:{VAR:[dirs]}} */
function diffEnv(base, after, platform = process.platform) {
  const sep = platform === "win32" ? ";" : ":";
  const out = { set: {}, prepend: {} };
  for (const [k, v] of after) {
    if (VOLATILE.has(k) || base.get(k) === v) continue;
    if (isPathLike(k, platform)) {
      const have = new Set((base.get(k) || "").split(sep).filter(Boolean));
      const adds = v.split(sep).filter((x) => x && !have.has(x));
      if (adds.length) out.prepend[k] = adds;
    } else out.set[k] = v;
  }
  return out;
}

function applyDiff(baseObj, diff, platform = process.platform) {
  const sep = platform === "win32" ? ";" : ":";
  const env = { ...baseObj };
  Object.assign(env, diff.set);
  for (const [k, adds] of Object.entries(diff.prepend)) env[k] = adds.join(sep) + (env[k] ? sep + env[k] : "");
  return env;
}

/** Esegue lo script in una shell e ritorna la Map dell'ambiente risultante. */
function captureEnv(script, { platform = process.platform, baseEnv = process.env, cwd, timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const bad = validateScriptPath(script, platform);
    if (bad) return reject(new Error(bad));
    if (!fs.existsSync(script)) return reject(new Error("script non trovato: " + script));
    let proc;
    if (platform === "win32") proc = spawn("cmd.exe", ["/d", "/s", "/c", `call "${script}" >nul 2>&1 && set`], { env: baseEnv, cwd, windowsVerbatimArguments: true });
    else proc = spawn("bash", ["-c", 'source "$1" >/dev/null 2>&1 && env -0', "bash", script], { env: baseEnv, cwd });
    const chunks = [], errs = [];
    const timer = setTimeout(() => { proc.kill("SIGKILL"); reject(new Error("timeout nell'esecuzione dello script")); }, timeoutMs);
    proc.stdout.on("data", (d) => chunks.push(d));
    proc.stderr.on("data", (d) => errs.push(d));
    proc.on("error", (e) => { clearTimeout(timer); reject(e); });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || !chunks.length) return reject(new Error("lo script e' terminato con errore (codice " + code + ")" + (errs.length ? ": " + Buffer.concat(errs).toString().slice(0, 300) : "")));
      const buf = Buffer.concat(chunks);
      resolve(platform === "win32" ? parseEnvSet(buf.toString("utf8")) : parseEnvZero(buf));
    });
  });
}

function firstToken(cmd) {
  const m = /^\s*("([^"]+)"|'([^']+)'|(\S+))/.exec(cmd || "");
  return m ? m[2] || m[3] || m[4] : "";
}

/** Separatore di elenco percorsi dedotto dal contenuto: un PATH Windows contiene ";" o inizia con un'unità. */
function pathListSep(pathVar, platform) {
  const s = String(pathVar || "");
  if (s.includes(";")) return ";";
  if (/^[A-Za-z]:[\\/]/.test(s)) return ";";
  return platform === "win32" ? ";" : ":";
}

/** Unisce due parti usando il separatore dello stile del percorso di partenza (non quello dell'host). */
function joinEntry(dir, name) {
  const d = String(dir);
  const sep = /^[A-Za-z]:/.test(d) || d.includes("\\") ? "\\" : "/";
  return d.replace(/[\\/]+$/, "") + sep + name;
}

/** Unisce più parti con il separatore della piattaforma indicata (non quella dell'host). */
function pjoin(platform, ...parts) {
  const sep = platform === "win32" ? "\\" : "/";
  const out = [];
  for (const p of parts) {
    if (p === undefined || p === null || p === "") continue;
    const s = String(p);
    out.push(out.length ? s.replace(/^[\\/]+/, "").replace(/[\\/]+$/, "") : s.replace(/[\\/]+$/, ""));
  }
  return out.join(sep);
}

function findInPath(name, pathVar, platform, exists) {
  if (!name) return null;
  if (path.isAbsolute(name)) return exists(name) ? name : null;
  const sep = pathListSep(pathVar, platform);
  for (const d of (pathVar || "").split(sep).filter(Boolean)) {
    for (const ext of platform === "win32" ? [".exe", ".cmd", ""] : [""]) {
      const p = joinEntry(d, name + ext);
      if (exists(p)) return p;
    }
  }
  return null;
}

/** Determina compilatori, gdb e prefisso. profile: {prefix, cCompiler, cxxCompiler, gdb, cmakeToolchainFile}. env: oggetto ambiente completo. */
function resolveToolchain(profile, env, { exists = fs.existsSync, readdir = (d) => fs.readdirSync(d), platform = process.platform } = {}) {
  const P = env.PATH || env.Path || "";
  const find = (n) => findInPath(n, P, platform, exists);
  const r = { prefix: "", cc: null, cxx: null, gdb: null, size: null, sysroot: env.SDKTARGETSYSROOT || env.OECORE_TARGET_SYSROOT || null, cmakeToolchainFile: profile.cmakeToolchainFile || env.OE_CMAKE_TOOLCHAIN_FILE || null, source: "" };
  const ccFromEnv = firstToken(env.CC);
  if (profile.cCompiler) {
    r.cc = find(profile.cCompiler); r.source = "profilo";
    if (!r.cc) { r.error = `compilatore C non trovato: ${profile.cCompiler}`; return r; } // scelta esplicita: nessun ripiego silenzioso
  }
  else if (ccFromEnv) { r.cc = find(ccFromEnv); r.source = "variabile CC"; }
  if (!r.cc) {
    const prefixes = [profile.prefix, env.CROSS_COMPILE].filter(Boolean);
    for (const pre of prefixes) { const c = find(pre + "gcc"); if (c) { r.cc = c; r.source = "prefisso " + pre; break; } }
  }
  if (!r.cc) {
    outer: for (const d of P.split(platform === "win32" ? ";" : ":").filter(Boolean)) {
      let names = [];
      try { names = readdir(d); } catch (e) { continue; }
      for (const pre of KNOWN_PREFIXES) if (names.includes(pre + "gcc") || names.includes(pre + "gcc.exe")) { r.cc = path.join(d, pre + "gcc" + (names.includes(pre + "gcc.exe") ? ".exe" : "")); r.source = "rilevato nel PATH"; break outer; }
    }
  }
  if (!r.cc) { const h = find("gcc") || find("clang"); if (h) { r.cc = h; r.source = "compilatore di sistema"; } }
  if (!r.cc) return r;
  const base = path.basename(r.cc).replace(/\.exe$/, "");
  const m = /^(.*-)?(gcc|clang)(-\d+)?$/.exec(base);
  r.prefix = (m && m[1]) || profile.prefix || "";
  const dir = path.dirname(r.cc);
  const ext = r.cc.endsWith(".exe") ? ".exe" : "";
  const near = (n) => { const p = path.join(dir, n + ext); return exists(p) ? p : find(n); };
  r.cxx = profile.cxxCompiler ? find(profile.cxxCompiler) : firstToken(env.CXX) && find(firstToken(env.CXX)) || near(r.prefix + (m && m[2] === "clang" ? "clang++" : "g++"));
  r.gdb = profile.gdb ? find(profile.gdb) : near(r.prefix + "gdb") || find("gdb-multiarch") || find("gdb");
  r.size = near(r.prefix + "size");
  return r;
}

function queryDriver(resolved) {
  const dirs = new Set();
  for (const c of [resolved.cc, resolved.cxx]) if (c) dirs.add(path.dirname(c));
  return [...dirs].map((d) => path.join(d, "*").split(path.sep).join("/")).join(",");
}

module.exports = { validateScriptPath, classifyScript, parseEnvZero, parseEnvSet, diffEnv, applyDiff, captureEnv, resolveToolchain, queryDriver, findInPath, pathListSep, joinEntry, pjoin, PATHLIKE, KNOWN_PREFIXES };
