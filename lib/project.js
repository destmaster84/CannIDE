// Descrittore di progetto (.cannide/project.json): tipo di progetto, toolchain scelta, profili di opzioni per toolchain.
// Funzioni pure: il file system e' iniettabile per i test.
"use strict";
const fs = require("fs");
const path = require("path");

const FILE = path.join(".cannide", "project.json");
const SETTINGS_FILE = path.join(".cannide", "settings.json");
const VERSION = 1;

const KINDS = {
  cmake: "CMake", mplabx: "MPLAB X", vitis: "Vitis", cubeide: "STM32CubeIDE", yocto: "Yocto", make: "Make", unknown: "Sconosciuto",
};

// famiglia di toolchain -> etichetta, prefisso dei compilatori, estensione dell'eseguibile
const FAMILIES = {
  host: { label: "Host (gcc/clang di sistema)", prefix: "", exe: "" },
  "arm-none-eabi": { label: "Arm Cortex-M (arm-none-eabi)", prefix: "arm-none-eabi-", exe: ".elf" },
  "aarch64-none-elf": { label: "ZynqMP Cortex-A53 (aarch64-none-elf)", prefix: "aarch64-none-elf-", exe: ".elf" },
  "armr5-none-eabi": { label: "ZynqMP Cortex-R5 (armr5-none-eabi)", prefix: "armr5-none-eabi-", exe: ".elf" },
  microblaze: { label: "MicroBlaze (mb-)", prefix: "mb-", exe: ".elf" },
  xc8: { label: "Microchip XC8", prefix: "xc8-", exe: ".hex" },
  xc16: { label: "Microchip XC16", prefix: "xc16-", exe: ".elf" },
  xc32: { label: "Microchip XC32", prefix: "xc32-", exe: ".elf" },
  "xc-dsc": { label: "Microchip XC-DSC", prefix: "xc-dsc-", exe: ".elf" },
  yocto: { label: "Yocto (SDK / bitbake)", prefix: "", exe: "" },
};

const readText = (p) => { try { return fs.readFileSync(p, "utf8"); } catch (e) { return null; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };

/** Percorso del descrittore dentro la radice del progetto. */
const fileOf = (root) => path.join(root, FILE);

/** Percorso delle impostazioni del progetto (.cannide/settings.json). */
const settingsFileOf = (root) => path.join(root, SETTINGS_FILE);

/**
 * Impostazioni legate al progetto (configurazione di debug, opzioni di compilazione, stato dei pannelli).
 * Stanno nella cartella del progetto, così cambiando progetto si rileggono quelle nuove e non si eredita nulla.
 */
function readSettings(root, { exists = fs.existsSync, read = readText } = {}) {
  if (!root) return {};
  const f = settingsFileOf(root);
  if (!exists(f)) return {};
  const t = read(f);
  if (!t) return {};
  try { const j = JSON.parse(t); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch (e) { return {}; }
}

/** Scrive le impostazioni del progetto (crea .cannide). Ritorna il percorso scritto. */
function writeSettings(root, data, { mkdir = (d) => fs.mkdirSync(d, { recursive: true }), write = (p, c) => fs.writeFileSync(p, c) } = {}) {
  const dir = path.join(root, ".cannide");
  mkdir(dir);
  const f = path.join(dir, "settings.json");
  write(f, JSON.stringify(data && typeof data === "object" ? data : {}, null, 2) + "\n");
  return f;
}

/** Legge .cannide/project.json; null se assente o illeggibile. */
function readProject(root, { exists = fs.existsSync, read = readText } = {}) {
  if (!root) return null;
  const f = fileOf(root);
  if (!exists(f)) return null;
  const t = read(f);
  if (!t) return null;
  try { const j = JSON.parse(t); return j && typeof j === "object" && !Array.isArray(j) ? j : null; } catch (e) { return null; }
}

/** Normalizza il descrittore: campi noti, tipi coerenti, nessun valore inventato. */
function normalizeProject(p = {}) {
  const kind = KINDS[p.kind] ? p.kind : "unknown";
  const family = FAMILIES[p.family] ? p.family : "";
  return {
    version: VERSION,
    kind,
    family,
    toolchain: typeof p.toolchain === "string" ? p.toolchain : "",
    device: typeof p.device === "string" ? p.device : "",
    compiler: typeof p.compiler === "string" ? p.compiler : "",
    programmer: typeof p.programmer === "string" ? p.programmer : "",
    build: p.build && typeof p.build === "object" ? p.build : {},
    debug: p.debug && typeof p.debug === "object" ? p.debug : {},
    program: p.program && typeof p.program === "object" ? p.program : {},
    notes: Array.isArray(p.notes) ? p.notes.filter((n) => typeof n === "string") : [],
  };
}

/** Scrive il descrittore (crea .cannide). Ritorna il percorso scritto. */
function writeProject(root, data, { mkdir = (d) => fs.mkdirSync(d, { recursive: true }), write = (p, c) => fs.writeFileSync(p, c) } = {}) {
  const dir = path.join(root, ".cannide");
  mkdir(dir);
  const f = path.join(dir, "project.json");
  write(f, JSON.stringify(normalizeProject(data), null, 2) + "\n");
  return f;
}

/** Riconosce il tipo di progetto guardando i file presenti nella cartella. */
function detectKind(root, { exists = fs.existsSync, read = readText } = {}) {
  if (!root) return "unknown";
  const has = (...p) => exists(path.join(root, ...p));
  if (has("nbproject", "configurations.xml")) return "mplabx";
  if (has("vitis-comp.json") || has(".cannide", "vitis.json")) return "vitis";
  if (has(".cproject") || has(".ioc")) return "cubeide";
  if (has("conf", "layer.conf") || has("build", "conf", "bblayers.conf") || has("bblayers.conf")) return "yocto";
  if (has("CMakeLists.txt")) return "cmake";
  if (has("Makefile") || has("makefile") || has("GNUmakefile")) return "make";
  void read;
  return "unknown";
}

/** Famiglia di toolchain attesa per un tipo di progetto (prima della scelta esplicita). */
function familyForKind(kind, { device = "", compiler = "", target = "" } = {}) {
  if (kind === "mplabx") return FAMILIES[compiler] ? compiler : /^PIC(24|33)|^dsPIC/i.test(device) ? "xc16" : /^PIC32/i.test(device) ? "xc32" : "xc8";
  if (kind === "cubeide") return "arm-none-eabi";
  if (kind === "vitis") return /r5/i.test(target) ? "armr5-none-eabi" : /microblaze/i.test(target) ? "microblaze" : "aarch64-none-elf";
  if (kind === "yocto") return "yocto";
  if (kind === "cmake" || kind === "make") return "host";
  return "";
}

/** Sceglie il profilo di toolchain da usare per il progetto: esplicito, poi per famiglia/prefix, poi ambiente di sistema. */
function pickToolchain(desc, profiles = []) {
  const list = Array.isArray(profiles) ? profiles : [];
  const byName = (n) => (n ? list.find((p) => p && p.name === n) : null);
  const explicit = byName(desc && desc.toolchain);
  if (explicit) return explicit.name;
  const fam = desc && desc.family;
  if (!fam || fam === "host") return "";
  const pref = (FAMILIES[fam] || {}).prefix || "";
  const match = list.find((p) => p && (p.family === fam || (pref && String(p.prefix || "").includes(pref)) || String(p.name || "").toLowerCase().includes(fam)));
  return match ? match.name : "";
}

// ======================= opzioni per toolchain =======================
const OPT = ["", "-O0", "-Og", "-O1", "-O2", "-O3", "-Os", "-Oz"];
const DBG = ["", "-g0", "-g1", "-g", "-g3"];
const WARN = ["-Wall", "-Wextra", "-Wpedantic", "-Wshadow", "-Wconversion", "-Werror"];
const FLOAT_ABI = ["", "soft", "softfp", "hard"];

const F = (key, label, type, extra = {}) => ({ key, label, type, ...extra });
const sel = (key, label, options, value = "") => F(key, label, "select", { options: options.map((v) => ({ value: v, label: v || "(nessuno)" })), value });
const chk = (key, label, value = false) => F(key, label, "check", { value });
const txt = (key, label, value = "", hint = "") => F(key, label, "text", { value, hint });

/** Campi delle opzioni validi per la famiglia di toolchain indicata. */
function optionSchema(family) {
  const common = [sel("opt", "Ottimizzazione", OPT), sel("debug", "Informazioni di debug", DBG), txt("defines", "Definizioni (-D, separate da spazio)", "", "USE_HAL_DRIVER STM32F407xx"), txt("includes", "Cartelle di include (-I, separate da spazio)", "", "Core/Inc Drivers/STM32F4xx_HAL_Driver/Inc"), txt("cflags", "Altri flag del compilatore", ""), txt("ldflags", "Flag del linker", "")];
  if (family === "xc8" || family === "xc16" || family === "xc32" || family === "xc-dsc") {
    return { family, label: (FAMILIES[family] || {}).label || family, groups: [
      { title: "Compilazione", fields: [sel("opt", "Ottimizzazione", ["", "-O0", "-O1", "-O2", "-O3", "-Os"]), F("warnings", "Avvisi", "multi", { options: WARN.map((w) => ({ value: w, label: w })), value: [] }), txt("defines", "Definizioni (-D)", "", "FCY=4000000"), txt("includes", "Cartelle di include (-I)", ""), txt("cflags", "Altri flag", "")] },
      { title: "Link", fields: [txt("linkerScript", "Linker script (-T)", "", "p16f877a.gld"), txt("ldflags", "Flag del linker", ""), chk("mapFile", "Genera la mappa (.map)")] },
    ] };
  }
  if (family === "arm-none-eabi" || family === "aarch64-none-elf" || family === "armr5-none-eabi" || family === "microblaze") {
    return { family, label: (FAMILIES[family] || {}).label || family, groups: [
      { title: "Compilazione", fields: [sel("opt", "Ottimizzazione", OPT), sel("debug", "Informazioni di debug", DBG), F("warnings", "Avvisi", "multi", { options: WARN.map((w) => ({ value: w, label: w })), value: [] }), txt("defines", "Definizioni (-D)", ""), txt("includes", "Cartelle di include (-I)", ""), txt("cflags", "Altri flag", "")] },
      { title: "Link", fields: [txt("linkerScript", "Linker script (-T)", "", "linker.ld"), chk("gcSections", "Rimuovi le sezioni inutilizzate (--gc-sections)"), chk("mapFile", "Genera la mappa (.map)"), txt("ldflags", "Flag del linker", "")] },
      ...(family === "arm-none-eabi" ? [{ title: "Arm", fields: [sel("floatAbi", "Float ABI", FLOAT_ABI), txt("fpu", "FPU (-mfpu)", "", "fpv4-sp-d16"), chk("thumb", "Thumb (-mthumb)", true)] }] : []),
    ] };
  }
  if (family === "yocto") {
    return { family, label: FAMILIES.yocto.label, groups: [{ title: "BitBake", fields: [txt("machine", "MACHINE", "", "qemuarm64"), txt("distro", "DISTRO", "", "poky"), txt("image", "Immagine", "", "core-image-minimal"), txt("extra", "Variabili aggiuntive (VAR=valore, una per riga)", "")] }] };
  }
  return { family: family || "host", label: (FAMILIES[family] || FAMILIES.host).label, groups: [
    { title: "Compilazione", fields: [sel("buildType", "Tipo di build", ["", "Debug", "Release", "RelWithDebInfo", "MinSizeRel"]), sel("opt", "Ottimizzazione", OPT), sel("debug", "Informazioni di debug", DBG), F("warnings", "Avvisi", "multi", { options: WARN.map((w) => ({ value: w, label: w })), value: [] }), txt("defines", "Definizioni (-D)", ""), txt("includes", "Cartelle di include (-I)", ""), txt("cflags", "Altri flag", "")] },
    { title: "Link", fields: [chk("gcSections", "Rimuovi le sezioni inutilizzate (--gc-sections)"), chk("lto", "Ottimizzazione al link (LTO)"), chk("mapFile", "Genera la mappa (.map)"), txt("ldflags", "Flag del linker", ""), txt("libs", "Librerie (-l, separate da spazio)", "")] },
  ] };
}

const list = (v) => String(v || "").split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
const clean = (s) => String(s || "").replace(/[\r\n\0]/g, " ").trim();

/** Flag di compilazione e link per le opzioni date, nella sintassi della famiglia. */
function flagsFor(family, o = {}) {
  const c = [], l = [];
  if (o.opt) c.push(o.opt);
  if (o.debug) c.push(o.debug);
  for (const w of Array.isArray(o.warnings) ? o.warnings : list(o.warnings)) if (WARN.includes(w)) c.push(w);
  if (o.thumb) c.push("-mthumb");
  if (o.floatAbi) c.push("-mfloat-abi=" + o.floatAbi);
  if (o.fpu) c.push("-mfpu=" + clean(o.fpu));
  for (const d of list(o.defines)) c.push("-D" + d.replace(/^-D/, ""));
  for (const i of list(o.includes)) c.push("-I" + i.replace(/^-I/, ""));
  if (o.gcSections) { c.push("-ffunction-sections", "-fdata-sections"); l.push("-Wl,--gc-sections"); }
  if (o.lto) { c.push("-flto"); l.push("-flto"); }
  if (o.mapFile) l.push("-Wl,-Map=output.map");
  if (o.linkerScript) l.push("-T" + clean(o.linkerScript).replace(/\\/g, "/"));
  for (const x of list(o.libs)) l.push(/[\\/]/.test(x) || /\.(a|so)$/.test(x) ? x : "-l" + x.replace(/^-l/, ""));
  if (o.cflags) c.push(clean(o.cflags));
  if (o.ldflags) l.push(clean(o.ldflags));
  void family;
  return { cflags: c.join(" "), ldflags: l.join(" ") };
}

/** Riepilogo leggibile delle opzioni. */
function describeOptions(o = {}) {
  const p = [];
  if (o.buildType) p.push(o.buildType);
  if (o.opt) p.push(o.opt);
  if (o.debug) p.push(o.debug);
  const w = Array.isArray(o.warnings) ? o.warnings : list(o.warnings);
  if (w.length) p.push(w.join(" "));
  if (o.gcSections) p.push("gc-sections");
  if (o.lto) p.push("LTO");
  return p.join(" · ") || "predefinite";
}

/** Confronto fra cartelle di progetto: case, separatori e barra finale non devono contare. */
function sameRoot(a, b) {
  return !!a && !!b && String(a).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === String(b).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * gdb da usare per un progetto. Ordine: quello scritto nella configurazione, quello della toolchain attiva se è la
 * stessa cartella, poi il gdb nativo della famiglia (AMD per Vitis/Zynq, ST per STM32). Serve a non ereditare il gdb
 * di un altro progetto e a non finire mai sul letterale "gdb".
 */
const AMD_FAMILIES = ["vitis", "zynq", "aarch64-none-elf", "armr5-none-eabi", "microblaze"];
function pickGdb({ config, root, tcRoot, tcGdb, family, amdGdb, stGdb } = {}) {
  if (config && config.gdbPath) return config.gdbPath;
  if (sameRoot(tcRoot, root) && tcGdb) return tcGdb;
  if (AMD_FAMILIES.includes(family) && amdGdb) return amdGdb;
  if (family === "arm-none-eabi" && stGdb) return stGdb;
  return "gdb";
}

module.exports = { FILE, SETTINGS_FILE, VERSION, KINDS, FAMILIES, fileOf, settingsFileOf, readProject, writeProject, readSettings, writeSettings, normalizeProject, detectKind, familyForKind, pickToolchain, optionSchema, flagsFor, describeOptions, sameRoot, pickGdb };
