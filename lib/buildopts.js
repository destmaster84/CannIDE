// Opzioni di compilazione, link e debug del progetto, tradotte in argomenti per CMake (-D...).
"use strict";

const BUILD_TYPES = ["", "Debug", "Release", "RelWithDebInfo", "MinSizeRel"];
const OPT_LEVELS = ["", "-O0", "-Og", "-O1", "-O2", "-O3", "-Os", "-Oz"];
const DEBUG_LEVELS = ["", "-g0", "-g1", "-g", "-g3", "-ggdb"];
const C_STDS = ["", "99", "11", "17", "23"];
const CXX_STDS = ["", "11", "14", "17", "20", "23"];
const WARNINGS = [["-Wall", "-Wall"], ["-Wextra", "-Wextra"], ["-Wpedantic", "-Wpedantic"], ["-Wshadow", "-Wshadow"], ["-Wconversion", "-Wconversion"], ["-Wformat=2", "-Wformat=2"], ["-Werror", "-Werror (avvisi come errori)"]];
const SANITIZERS = ["address", "undefined", "thread", "leak"];

const DEFAULTS = { buildType: "", opt: "", debug: "", cStd: "", cxxStd: "", warnings: [], cflags: "", cxxflags: "", defines: [], includes: [], ldflags: "", libs: [], linkerScript: "", mapFile: false, gcSections: false, lto: false, sanitizers: [], extraCmake: [] };

const noCtl = (s) => !/[\r\n\0]/.test(String(s));
const word = (s) => /^[A-Za-z_][A-Za-z0-9_]*(=[^\s"'\\]*)?$/.test(s);

function normalize(o = {}) {
  const x = { ...DEFAULTS, ...o };
  x.warnings = [...new Set((x.warnings || []).filter((w) => WARNINGS.some((k) => k[0] === w)))];
  x.defines = (x.defines || []).map((d) => String(d).trim().replace(/^-D/, "")).filter(Boolean);
  x.includes = (x.includes || []).map((d) => String(d).trim().replace(/^-I/, "")).filter(Boolean);
  x.libs = (x.libs || []).map((d) => String(d).trim().replace(/^-l/, "")).filter(Boolean);
  x.sanitizers = (x.sanitizers || []).filter((s) => SANITIZERS.includes(s));
  x.extraCmake = (x.extraCmake || []).map((s) => String(s).trim()).filter(Boolean);
  return x;
}

function validate(o) {
  const x = normalize(o);
  const errs = [];
  if (!BUILD_TYPES.includes(x.buildType)) errs.push("tipo di build non valido");
  if (!OPT_LEVELS.includes(x.opt)) errs.push("livello di ottimizzazione non valido");
  if (!DEBUG_LEVELS.includes(x.debug)) errs.push("livello di debug non valido");
  if (!C_STDS.includes(x.cStd)) errs.push("standard C non valido");
  if (!CXX_STDS.includes(x.cxxStd)) errs.push("standard C++ non valido");
  for (const d of x.defines) if (!word(d)) errs.push(`definizione non valida: ${d}`);
  for (const f of [x.cflags, x.cxxflags, x.ldflags, x.linkerScript, ...x.includes, ...x.libs, ...x.extraCmake]) if (!noCtl(f)) errs.push("caratteri di controllo non ammessi");
  for (const l of x.libs) if (!/^[\w.+\-/\\:]+$/.test(l)) errs.push(`libreria non valida: ${l}`);
  for (const e of x.extraCmake) if (!/^-D[A-Za-z_][\w:]*(:\w+)?=.*$/.test(e) && !/^--?[A-Za-z][\w-]*(=.*)?$/.test(e)) errs.push(`argomento CMake non valido: ${e}`);
  if (x.sanitizers.includes("thread") && x.sanitizers.some((s) => s === "address" || s === "leak")) errs.push("ThreadSanitizer non si combina con Address/Leak sanitizer");
  return errs;
}

/** Flag del compilatore comuni a C e C++. */
function commonFlags(x) {
  const f = [];
  if (x.opt) f.push(x.opt);
  if (x.debug) f.push(x.debug);
  f.push(...x.warnings);
  if (x.gcSections) f.push("-ffunction-sections", "-fdata-sections");
  if (x.lto) f.push("-flto");
  if (x.sanitizers.length) f.push(`-fsanitize=${x.sanitizers.join(",")}`, "-fno-omit-frame-pointer");
  for (const d of x.defines) f.push(`-D${d}`);
  for (const i of x.includes) f.push(`-I${i}`);
  return f;
}
function linkFlags(x) {
  const f = [];
  if (x.gcSections) f.push("-Wl,--gc-sections");
  if (x.lto) f.push("-flto");
  if (x.mapFile) f.push("-Wl,-Map=output.map");
  if (x.sanitizers.length) f.push(`-fsanitize=${x.sanitizers.join(",")}`);
  if (x.linkerScript) f.push(`-T${x.linkerScript.replace(/\\/g, "/")}`);
  if (x.ldflags) f.push(x.ldflags.trim());
  for (const l of x.libs) f.push(/[\\/]/.test(l) || /\.(a|so|lib)$/.test(l) ? l : `-l${l}`);
  return f;
}

/** Argomenti `-D...` da aggiungere al comando `cmake` di configurazione. Vuoto se non c'e' nulla da impostare. */
function cmakeArgs(o) {
  const errs = validate(o);
  if (errs.length) throw new Error(errs[0]);
  const x = normalize(o);
  const args = [];
  if (x.buildType) args.push(`-DCMAKE_BUILD_TYPE=${x.buildType}`);
  const common = commonFlags(x);
  const c = [...common, x.cflags.trim()].filter(Boolean).join(" ");
  const cxx = [...common, x.cxxflags.trim()].filter(Boolean).join(" ");
  if (c) args.push(`-DCMAKE_C_FLAGS=${c}`);
  if (cxx) args.push(`-DCMAKE_CXX_FLAGS=${cxx}`);
  const ld = linkFlags(x).join(" ");
  if (ld) args.push(`-DCMAKE_EXE_LINKER_FLAGS=${ld}`);
  if (x.cStd) args.push(`-DCMAKE_C_STANDARD=${x.cStd}`, "-DCMAKE_C_STANDARD_REQUIRED=ON");
  if (x.cxxStd) args.push(`-DCMAKE_CXX_STANDARD=${x.cxxStd}`, "-DCMAKE_CXX_STANDARD_REQUIRED=ON");
  if (x.lto) args.push("-DCMAKE_INTERPROCEDURAL_OPTIMIZATION=ON");
  args.push("-DCMAKE_EXPORT_COMPILE_COMMANDS=ON");
  args.push(...x.extraCmake);
  return args;
}

/** True se le opzioni sono tutte ai valori predefiniti (niente da applicare). */
const isDefault = (o) => JSON.stringify(normalize(o)) === JSON.stringify(normalize({}));

function describe(o) {
  const x = normalize(o);
  const p = [];
  if (x.buildType) p.push(x.buildType);
  if (x.opt) p.push(x.opt);
  if (x.cStd) p.push("C" + x.cStd);
  if (x.cxxStd) p.push("C++" + x.cxxStd);
  if (x.warnings.length) p.push(x.warnings.join(" "));
  if (x.sanitizers.length) p.push("sanitizer: " + x.sanitizers.join("+"));
  if (x.lto) p.push("LTO");
  if (x.defines.length) p.push(x.defines.length + " -D");
  return p.join(" · ") || "predefinite del progetto";
}

module.exports = { DEFAULTS, BUILD_TYPES, OPT_LEVELS, DEBUG_LEVELS, C_STDS, CXX_STDS, WARNINGS, SANITIZERS, normalize, validate, cmakeArgs, isDefault, describe };
