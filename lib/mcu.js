// Microcontrollori STM32 e Microchip PIC: cataloghi dei dispositivi, creazione di progetti e importazione di progetti MPLAB X.
// Funzioni pure (nessun accesso a processi). Le informazioni su memorie e dispositivi sono riportate a mano: vanno verificate sul datasheet.
"use strict";
const fs = require("fs");
const path = require("path");
const { parseXml } = require("./cubeide");

// ======================= STM32 =======================
// mcu: nome, core (chiave di firmware.CORES), flash/RAM in KB (RAM principale), origine RAM se diversa da 0x20000000, file target OpenOCD, famiglia.
const S = (mcu, core, flashKB, ramKB, ocd, extra = {}) => ({ mcu, core, flashKB, ramKB, openocd: `target/${ocd}.cfg`, family: /^STM32([A-Z]+\d)/.exec(mcu)[1], ramOrigin: "0x20000000", ...extra });
const STM32 = [
  S("STM32C031C6", "cortex-m0plus", 32, 12, "stm32c0x"),
  S("STM32F030R8", "cortex-m0", 64, 8, "stm32f0x"), S("STM32F072RB", "cortex-m0", 128, 16, "stm32f0x"), S("STM32F091RC", "cortex-m0", 256, 32, "stm32f0x"),
  S("STM32F103C8", "cortex-m3", 64, 20, "stm32f1x"), S("STM32F103RB", "cortex-m3", 128, 20, "stm32f1x"), S("STM32F207ZG", "cortex-m3", 1024, 128, "stm32f2x"),
  S("STM32F303RE", "cortex-m4", 512, 64, "stm32f3x"), S("STM32F334R8", "cortex-m4", 64, 12, "stm32f3x"),
  S("STM32F401RE", "cortex-m4", 512, 96, "stm32f4x"), S("STM32F407VG", "cortex-m4", 1024, 128, "stm32f4x"), S("STM32F411RE", "cortex-m4", 512, 128, "stm32f4x"),
  S("STM32F429ZI", "cortex-m4", 2048, 192, "stm32f4x"), S("STM32F446RE", "cortex-m4", 512, 128, "stm32f4x"),
  S("STM32F746ZG", "cortex-m7-sp", 1024, 320, "stm32f7x"), S("STM32F767ZI", "cortex-m7", 2048, 512, "stm32f7x"),
  S("STM32G031K8", "cortex-m0plus", 64, 8, "stm32g0x"), S("STM32G071RB", "cortex-m0plus", 128, 36, "stm32g0x"),
  S("STM32G431RB", "cortex-m4", 128, 32, "stm32g4x"), S("STM32G474RE", "cortex-m4", 512, 128, "stm32g4x"),
  S("STM32H563ZI", "cortex-m33", 2048, 640, "stm32h5x"),
  S("STM32H743ZI", "cortex-m7", 2048, 512, "stm32h7x", { ramOrigin: "0x24000000" }), S("STM32H750VB", "cortex-m7", 128, 512, "stm32h7x", { ramOrigin: "0x24000000" }),
  S("STM32L011K4", "cortex-m0plus", 16, 2, "stm32l0"), S("STM32L053R8", "cortex-m0plus", 64, 8, "stm32l0"), S("STM32L152RE", "cortex-m3", 512, 80, "stm32l1"),
  S("STM32L432KC", "cortex-m4", 256, 64, "stm32l4x"), S("STM32L476RG", "cortex-m4", 1024, 128, "stm32l4x"), S("STM32L496ZG", "cortex-m4", 1024, 320, "stm32l4x"),
  S("STM32L552ZE", "cortex-m33", 512, 256, "stm32l5x"), S("STM32U575ZI", "cortex-m33", 2048, 786, "stm32u5x"),
  S("STM32WB55RG", "cortex-m4", 1024, 192, "stm32wbx"), S("STM32WL55JC", "cortex-m4", 256, 64, "stm32wlx"),
];
const FAMILY_DEFAULT = { C0: ["cortex-m0plus", "stm32c0x"], F0: ["cortex-m0", "stm32f0x"], F1: ["cortex-m3", "stm32f1x"], F2: ["cortex-m3", "stm32f2x"], F3: ["cortex-m4", "stm32f3x"], F4: ["cortex-m4", "stm32f4x"], F7: ["cortex-m7", "stm32f7x"],
  G0: ["cortex-m0plus", "stm32g0x"], G4: ["cortex-m4", "stm32g4x"], H5: ["cortex-m33", "stm32h5x"], H7: ["cortex-m7", "stm32h7x"], L0: ["cortex-m0plus", "stm32l0"], L1: ["cortex-m3", "stm32l1"], L4: ["cortex-m4", "stm32l4x"],
  L5: ["cortex-m33", "stm32l5x"], U5: ["cortex-m33", "stm32u5x"], WB: ["cortex-m4", "stm32wbx"], WL: ["cortex-m4", "stm32wlx"] };
/** Parametri di progetto per un nome di MCU (anche non presente nel catalogo: ripiega sul valore tipico della famiglia, senza memorie). */
function stm32Info(name) {
  const key = String(name || "").trim().toUpperCase();
  const exact = STM32.find((d) => d.mcu === key);
  if (exact) return { ...exact, known: true };
  const m = /^STM32([A-Z]+\d)/.exec(key);
  if (!m || !FAMILY_DEFAULT[m[1]]) return null;
  const [core, ocd] = FAMILY_DEFAULT[m[1]];
  return { mcu: key, core, flashKB: 0, ramKB: 0, openocd: `target/${ocd}.cfg`, family: m[1], ramOrigin: "0x20000000", known: false };
}

// ======================= PIC =======================
const PIC_COMPILERS = {
  xc8: { label: "XC8 (PIC10/12/16/18, AVR)", exes: ["xc8-cc"], mcpuFlag: "-mcpu=", hex: "native", bin2hex: null },
  xc16: { label: "XC16 (PIC24, dsPIC30/33)", exes: ["xc16-gcc"], mcpuFlag: "-mcpu=", hex: "bin2hex", bin2hex: "xc16-bin2hex" },
  xc32: { label: "XC32 (PIC32, SAM)", exes: ["xc32-gcc"], mcpuFlag: "-mprocessor=", hex: "bin2hex", bin2hex: "xc32-bin2hex" },
  "xc-dsc": { label: "XC-DSC (dsPIC33A)", exes: ["xc-dsc-gcc"], mcpuFlag: "-mcpu=", hex: "bin2hex", bin2hex: "xc-dsc-bin2hex" },
};
const PIC_DEVICES = [
  ["xc8", "PIC10F200"], ["xc8", "PIC12F675"], ["xc8", "PIC12F1822"], ["xc8", "PIC16F628A"], ["xc8", "PIC16F877A"], ["xc8", "PIC16F887"], ["xc8", "PIC16F1829"], ["xc8", "PIC16F1937"], ["xc8", "PIC16F18877"], ["xc8", "PIC16F15244"],
  ["xc8", "PIC18F2550"], ["xc8", "PIC18F4550"], ["xc8", "PIC18F4520"], ["xc8", "PIC18F25K22"], ["xc8", "PIC18F45K22"], ["xc8", "PIC18F26K83"], ["xc8", "PIC18F47Q10"],
  ["xc16", "PIC24F16KA102"], ["xc16", "PIC24FJ64GA002"], ["xc16", "PIC24FJ128GA010"], ["xc16", "PIC24HJ128GP202"], ["xc16", "dsPIC30F4013"], ["xc16", "dsPIC33FJ128MC802"], ["xc16", "dsPIC33EP512MU810"], ["xc16", "dsPIC33CK64MP105"],
  ["xc32", "PIC32MX150F128B"], ["xc32", "PIC32MX250F128B"], ["xc32", "PIC32MX795F512L"], ["xc32", "PIC32MZ2048EFH144"], ["xc32", "PIC32MM0064GPL036"], ["xc32", "PIC32CM1216MC00032"],
].map(([compiler, device]) => ({ compiler, device }));
// programmatori/debugger Microchip (codice per ipecmd -TP<codice>: da verificare con la propria versione di MPLAB IPE)
const PIC_TOOLS = [["PPK5", "PICkit 5"], ["PPK4", "PICkit 4"], ["PPK3", "PICkit 3"], ["PICD5", "MPLAB ICD 5"], ["PICD4", "MPLAB ICD 4"], ["PICD3", "MPLAB ICD 3"], ["PSNAP", "MPLAB Snap"], ["PICE4", "MPLAB ICE 4"]];

const mcpuName = (dev) => String(dev).trim().replace(/^(dsPIC|PIC)/i, "");
const micro = require("./microchip");
const NAME_RE = /^[A-Za-z][A-Za-z0-9_\-]*$/;
const DEV_RE = /^[A-Za-z0-9]{4,24}$/;
const q = (s) => `"${String(s).replace(/\\/g, "/").replace(/"/g, '\\"')}"`;

function picToolchain(compiler, device, { compilerPath, dfp } = {}) {
  const c = PIC_COMPILERS[compiler], exe = compilerPath ? q(compilerPath) : c.exes[0];
  return `# Toolchain Microchip ${compiler.toUpperCase()} generata da CannIDE (non verificata con il compilatore reale)
set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_SYSTEM_PROCESSOR ${compiler === "xc8" ? "pic" : compiler === "xc32" ? "mips" : "pic24"})
# Su Windows CMake pretende il percorso completo con estensione: senza .exe rifiuta il compilatore
# ("is not a full path to an existing compiler tool") anche se il file esiste.
set(_exe "")
if(WIN32)
  set(_exe ".exe")
endif()
# Ordine: XC_COMPILER (variabile d'ambiente o -D) -> percorso rilevato da CannIDE -> PATH -> cartelle di installazione Microchip
if(DEFINED ENV{XC_COMPILER})
  set(CMAKE_C_COMPILER "$ENV{XC_COMPILER}")
else()
  find_program(CANNIDE_XC NAMES ${c.exes[0]}${"${_exe}"}
    HINTS ${compilerPath ? q(String(compilerPath).replace(/\\/g, "/").replace(/\/[^/]*$/, "")) : '""'}
      "$ENV{ProgramFiles}/Microchip/xc8" "$ENV{ProgramFiles}/Microchip/xc16" "$ENV{ProgramFiles}/Microchip/xc32"
      "$ENV{ProgramFiles}/Microchip/MPLABX" /opt/microchip/xc8 /opt/microchip/xc16 /opt/microchip/xc32)
  if(CANNIDE_XC)
    set(CMAKE_C_COMPILER "\${CANNIDE_XC}")
  else()
    set(CMAKE_C_COMPILER ${exe})
  endif()
endif()
if(NOT EXISTS "\${CMAKE_C_COMPILER}" AND NOT CMAKE_C_COMPILER MATCHES "/")
  message(FATAL_ERROR "Compilatore ${c.exes[0]} non trovato.\\nInstalla ${c.label} oppure imposta la variabile d'ambiente XC_COMPILER al percorso completo del compilatore, poi riconfigura.")
endif()
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
set(CMAKE_C_FLAGS_INIT "${c.mcpuFlag}${mcpuName(device)}${dfp ? " " + dfp : ""}")
set(CMAKE_EXECUTABLE_SUFFIX_C "${c.hex === "native" ? ".hex" : ".elf"}")
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
`;
}

function picCmake(name, { compiler, device, sources, includes = [], defines = [], optimize = "", clock = 0 }) {
  const c = PIC_COMPILERS[compiler];
  const srcs = sources.length ? sources : ["src/main.c"];
  return `cmake_minimum_required(VERSION 3.20)
project(${name} C)

add_executable(${name}
${srcs.map((s) => "    " + q(s)).join("\n")}
)
${includes.length ? `target_include_directories(${name} PRIVATE\n${includes.map((s) => "    " + q(s)).join("\n")}\n)\n` : ""}${defines.length || clock ? `target_compile_definitions(${name} PRIVATE\n${[...(clock ? [`_XTAL_FREQ=${clock}`] : []), ...defines].map((s) => "    " + s).join("\n")}\n)\n` : ""}${optimize ? `target_compile_options(${name} PRIVATE ${optimize})\n` : ""}
${c.hex === "bin2hex" ? `# ${c.bin2hex} converte l'ELF in HEX (si trova accanto al compilatore)
get_filename_component(_cc_dir "\${CMAKE_C_COMPILER}" DIRECTORY)
find_program(BIN2HEX ${c.bin2hex} HINTS "\${_cc_dir}")
if(BIN2HEX)
  add_custom_command(TARGET ${name} POST_BUILD COMMAND "\${BIN2HEX}" "$<TARGET_FILE:${name}>" COMMENT "HEX: ${name}.hex")
endif()
` : "# XC8 produce direttamente il file .hex (estensione scelta nella toolchain)\n"}`;
}
const picPresets = (name) => JSON.stringify({ version: 3, configurePresets: [{ name: "debug", displayName: "Debug", generator: "Ninja", binaryDir: "${sourceDir}/build/debug", toolchainFile: "${sourceDir}/cmake/toolchain.cmake", cacheVariables: { CMAKE_BUILD_TYPE: "Debug" } }, { name: "release", displayName: "Release", generator: "Ninja", binaryDir: "${sourceDir}/build/release", toolchainFile: "${sourceDir}/cmake/toolchain.cmake", cacheVariables: { CMAKE_BUILD_TYPE: "Release" } }], buildPresets: [{ name: "debug", configurePreset: "debug" }, { name: "release", configurePreset: "release" }] }, null, 2) + "\n";

function picMain(compiler, device, clock) {
  const x8 = compiler === "xc8";
  const cfg = micro.configPragmas(device);
  return `${cfg ? `/*
 * Bit di configurazione TIPICI per ${device}: oscillatore interno, watchdog e LVP spenti, MCLR attivo.
 * Senza di essi il chip non parte (il programmatore scrive i valori di default dei fuse). Controllali sul datasheet o
 * rigenerali con MPLAB X: Window > Target Memory Views > Configuration Bits > "Generate Source Code to Output".
 */
${cfg.join("\n")}

` : `/*
 * Bit di configurazione (oscillatore, watchdog, ...): dipendono dal dispositivo (${device}) e CannIDE non ne conosce
 * un set tipico. Generali con MPLAB X: Window > Target Memory Views > Configuration Bits > "Generate Source Code to Output",
 * poi incolla qui i #pragma config risultanti e cancella la riga #warning.
 */
#warning "Bit di configurazione di ${device} non impostati: il chip potrebbe non avviarsi (vedi commento sopra)"

`}#include <xc.h>
${x8 ? `\n#define _XTAL_FREQ ${clock || 4000000}UL  /* frequenza di clock per __delay_ms() */\n` : ""}
int main(void)
{
    /* inizializza clock e periferiche */
    for (;;) {
        /* il tuo codice */
    }
    return 0;
}
`;
}

/** opts: {name, compiler, device, clock?, tool?}. Ritorna {files, program:{...}} oppure lancia Error. */
function generatePicProject(opts) {
  const { name, compiler, device } = opts;
  if (!NAME_RE.test(name || "")) throw new Error("nome progetto non valido");
  if (!PIC_COMPILERS[compiler]) throw new Error("compilatore sconosciuto (xc8, xc16, xc32, xc-dsc)");
  if (!DEV_RE.test(device || "")) throw new Error("nome del dispositivo non valido (es. PIC16F877A)");
  const clock = Number(opts.clock) || 0;
  const files = {
    "CMakeLists.txt": picCmake(name, { compiler, device, sources: ["src/main.c"], clock: compiler === "xc8" ? (clock || 4000000) : 0 }),
    "cmake/toolchain.cmake": picToolchain(compiler, device, { compilerPath: opts.compilerPath, dfp: micro.dfpFlag(compiler, opts.dfp) }),
    "CMakePresets.json": picPresets(name),
    "src/main.c": picMain(compiler, device, clock),
    ".gitignore": "build/\n",
    "cannide-pic.json": JSON.stringify({ device, compiler, ...(opts.compilerVersion ? { compilerVersion: opts.compilerVersion } : {}), ...(opts.dfp ? { dfp: { pack: opts.dfp.pack, version: opts.dfp.version } } : {}), tool: opts.tool || "", hex: `build/debug/${name}.hex` }, null, 2) + "\n",
  };
  return { files, compiler, device };
}

// ======================= importazione MPLAB X =======================
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch (e) { return null; } };
const posix = (p) => p.split(path.sep).join("/");
const textOf = (el) => (el ? (el.text || "").trim() : "");
const first = (el, tag) => { if (!el) return null; for (const c of el.children) { if (c.tag === tag) return c; const r = first(c, tag); if (r) return r; } return null; };
const allEls = (el, tag, out = []) => { for (const c of el.children) { if (c.tag === tag) out.push(c); allEls(c, tag, out); } return out; };
const TOOLCHAIN_ID = { XC8: "xc8", XC16: "xc16", XC32: "xc32", XCDSC: "xc-dsc", "XC-DSC": "xc-dsc" };
const PLATFORM_TOOLS = { PICkit5PlatformTool: "PICkit 5", PICkit4PlatformTool: "PICkit 4", PICkit3PlatformTool: "PICkit 3", ICD5PlatformTool: "MPLAB ICD 5", ICD4PlatformTool: "MPLAB ICD 4", ICD3PlatformTool: "MPLAB ICD 3", SnapPlatformTool: "MPLAB Snap", ICE4PlatformTool: "MPLAB ICE 4", "PKOB4PlatformTool": "PKOB 4 (scheda)", "PKOBPlatformTool": "PKOB (scheda)", Simulator: "Simulatore" };
const splitList = (v) => String(v || "").split(/[;,]/).map((x) => x.trim()).filter(Boolean);

/** Legge nbproject/configurations.xml di un progetto MPLAB X (cartella .X). */
function parseMplabProject(dir) {
  const cfgText = read(path.join(dir, "nbproject", "configurations.xml"));
  if (!cfgText) return null;
  const root = parseXml(cfgText);
  const warnings = [];
  const projText = read(path.join(dir, "nbproject", "project.xml"));
  let name = path.basename(dir).replace(/\.X$/i, "");
  if (projText) { const n = first(parseXml(projText), "name"); if (n && textOf(n)) name = textOf(n); }
  const sources = [], headers = [];
  for (const lf of allEls(root, "logicalFolder")) {
    const files = lf.children.filter((c) => c.tag === "itemPath").map((c) => textOf(c)).filter(Boolean);
    for (const f of files) {
      if (/\.(c|cc|cpp|cxx)$/i.test(f)) sources.push(f);
      else if (/\.(h|hpp)$/i.test(f)) headers.push(f);
      else if (/\.(s|asm|as|S)$/.test(f)) warnings.push(`file assembler non incluso nel CMake (usa pic-as o MPLAB X): ${f}`);
    }
  }
  const confs = allEls(root, "conf").map((cf) => {
    const ts = first(cf, "toolsSet");
    const device = textOf(first(ts, "targetDevice"));
    const tcRaw = textOf(first(ts, "languageToolchain")).toUpperCase();
    const props = {};
    for (const p of allEls(cf, "property")) if (p.attrs.key && !(p.attrs.key in props)) props[p.attrs.key] = p.attrs.value || "";
    const defs = splitList(props["define-macros"] || props["preprocessor-macros"]);
    const inc = splitList(props["extra-include-directories"]);
    const opt = props["optimization-level"] || "";
    return {
      name: cf.attrs.name || "default", device, compiler: TOOLCHAIN_ID[tcRaw] || null, compilerRaw: textOf(first(ts, "languageToolchain")), compilerVersion: textOf(first(ts, "languageToolchainVersion")),
      tool: textOf(first(ts, "platformTool")), toolLabel: PLATFORM_TOOLS[textOf(first(ts, "platformTool"))] || textOf(first(ts, "platformTool")),
      pack: (first(cf, "pack") || { attrs: {} }).attrs.name || "", defines: defs, includes: inc, optimize: /^-O[0-9sg]$/.test(opt) ? opt : "",
    };
  });
  if (!confs.length) warnings.push("nessuna configurazione trovata in configurations.xml");
  return { dir, name, sources: [...new Set(sources)], headers: [...new Set(headers)], confs, warnings, hasMakefile: !!read(path.join(dir, "Makefile")) };
}

/** Cerca progetti MPLAB X sotto root (cartelle con nbproject/configurations.xml), fino a 3 livelli. */
function scanMplab(root) {
  const projects = [];
  const walk = (d, depth) => {
    if (depth > 3 || !isDir(d)) return;
    if (read(path.join(d, "nbproject", "configurations.xml")) !== null) { try { projects.push(parseMplabProject(d)); } catch (e) { projects.push({ dir: d, name: path.basename(d), error: String(e.message || e), confs: [], sources: [], headers: [], warnings: [] }); } return; }
    let names = [];
    try { names = fs.readdirSync(d); } catch (e) { return; }
    for (const n of names) if (!n.startsWith(".") && n !== "build" && n !== "dist" && n !== "node_modules") walk(path.join(d, n), depth + 1);
  };
  walk(root, 0);
  return { projects };
}

/** Genera i file CMake per un progetto MPLAB X gia' letto. opts: {conf (nome), compiler?, device?, compilerPath?, overwrite?}. Non tocca nbproject/ ne' il Makefile. */
function generateFromMplab(p, opts = {}) {
  const conf = p.confs.find((c) => c.name === opts.conf) || p.confs[0];
  if (!conf) throw new Error("il progetto non ha configurazioni");
  const device = opts.device || conf.device, compiler = opts.compiler || conf.compiler;
  if (!compiler || !PIC_COMPILERS[compiler]) throw new Error("compilatore del progetto non riconosciuto: " + (conf.compilerRaw || "(nessuno)"));
  if (!DEV_RE.test(device || "")) throw new Error("dispositivo non valido: " + device);
  const rel = (f) => posix(String(f).replace(/\\/g, "/"));
  const includes = [...new Set([...conf.includes.map(rel), ...p.headers.map((h) => rel(path.posix.dirname(rel(h)))).filter((d) => d && d !== ".")])];
  const nm = NAME_RE.test(p.name) ? p.name : p.name.replace(/[^A-Za-z0-9_\-]/g, "_").replace(/^[^A-Za-z]+/, "p");
  // DFP: se il progetto ne indica uno (es. PIC16Fxxx_DFP) si usa quello installato con lo stesso nome, altrimenti il piu' recente adatto.
  const dfps = opts.dfps || [];
  const wanted = conf.pack ? dfps.find((d) => d.pack.toLowerCase() === conf.pack.toLowerCase()) : null;
  const dfp = opts.dfp || wanted || micro.dfpFor(device, dfps);
  const files = {
    "CMakeLists.txt": picCmake(nm, { compiler, device, sources: p.sources.map(rel), includes: ["."].concat(includes), defines: conf.defines, optimize: conf.optimize, clock: 0 }),
    "cmake/toolchain.cmake": picToolchain(compiler, device, { compilerPath: opts.compilerPath, dfp: micro.dfpFlag(compiler, dfp) }),
    "CMakePresets.json": picPresets(nm),
    "cannide-pic.json": JSON.stringify({ device, compiler, ...(opts.compilerVersion ? { compilerVersion: opts.compilerVersion } : {}), ...(dfp ? { dfp: { pack: dfp.pack, version: dfp.version } } : {}), tool: conf.tool, hex: `build/debug/${nm}.hex`, importedFrom: "MPLAB X", configuration: conf.name }, null, 2) + "\n",
  };
  const warnings = [...p.warnings];
  if (conf.compilerVersion && opts.compilerVersion && micro.cmpVer(conf.compilerVersion, opts.compilerVersion) !== 0) warnings.push(`Il progetto MPLAB X usa XC ${conf.compilerVersion}, ma quello trovato e' ${opts.compilerVersion}: il codice generato puo' differire.`);
  if (conf.pack && dfps.length && !wanted) warnings.push(`Il progetto richiede il DFP «${conf.pack}», che non risulta installato${dfp ? ` (uso ${dfp.pack} ${dfp.version})` : ""}.`);
  if (!p.sources.length) warnings.push("nessun file sorgente .c trovato: controlla CMakeLists.txt");
  warnings.push("I bit di configurazione (#pragma config) restano nei sorgenti; le opzioni del compilatore sono state riportate solo in parte (macro, include, ottimizzazione).");
  return { files, warnings, device, compiler, name: nm };
}

/** Comando di programmazione con MPLAB IPE (ipecmd). */
function ipecmdArgs({ device, tool, hex, erase = true, verify = true, release = true }) {
  if (!DEV_RE.test(device || "")) throw new Error("dispositivo non valido");
  if (!/^[A-Z0-9]{3,8}$/.test(tool || "")) throw new Error("codice del programmatore non valido (es. PPK4)");
  if (!hex || /[\r\n\0]/.test(hex)) throw new Error("file HEX mancante o non valido");
  return [`-P${device}`, `-T${tool}`, `-F${hex}`, ...(erase ? ["-E"] : []), "-M", ...(verify ? ["-Y"] : []), ...(release ? ["-OL"] : [])];
}

// ======================= riepilogo del rilevamento =======================
const GROUPS = {
  stm32: { compiler: ["arm-none-eabi-gcc"], debugger: ["arm-none-eabi-gdb", "openocd", "ST-LINK_gdbserver", "st-util", "pyocd", "JLinkGDBServer"], programmer: ["STM32_Programmer_CLI", "st-flash", "st-info", "JLinkExe", "dfu-util"], other: ["cmake", "ninja", "STM32CubeMX"] },
  pic: { compiler: ["xc8-cc", "xc16-gcc", "xc32-gcc", "xc-dsc-gcc", "pic-as"], debugger: ["mdb"], programmer: ["ipecmd", "pymcuprog", "pk2cmd"], other: ["mplab_ide", "cmake", "ninja"] },
};
const HINTS = {
  stm32: [["arm-none-eabi-gcc", "Compilatore Arm: installa STM32CubeIDE/STM32CubeCLT oppure «Arm GNU Toolchain»."], ["openocd", "OpenOCD (o ST-LINK_gdbserver di CubeIDE/CubeCLT) per il debug con ST-Link."], ["STM32_Programmer_CLI", "STM32CubeProgrammer (o OpenOCD) per scrivere la flash."]],
  pic: [["xc8-cc", "Compilatore XC8 (PIC10/12/16/18): scaricalo dal sito Microchip (versione gratuita disponibile)."], ["ipecmd", "MPLAB X IDE include MPLAB IPE (ipecmd) per programmare con PICkit/ICD/Snap."], ["mdb", "MPLAB X IDE include anche il debugger a riga di comando MDB."]],
};
/** tools = risultato di tools.detectTools. Ritorna {stm32:{compiler:[], ...,hints:[]}, pic:{...}} con {id,name,found,version,source}. */
function summarize(tools) {
  const byId = Object.fromEntries(tools.map((t) => [t.id, t]));
  const out = {};
  for (const [fam, groups] of Object.entries(GROUPS)) {
    out[fam] = {};
    for (const [g, ids] of Object.entries(groups)) out[fam][g] = ids.filter((id) => byId[id]).map((id) => ({ id, name: byId[id].name, found: byId[id].found, version: byId[id].version || "", source: byId[id].source }));
    out[fam].hints = HINTS[fam].filter(([id]) => !(byId[id] && byId[id].found)).map(([, t]) => t);
    if (fam === "pic" && !out.pic.compiler.some((c) => c.found)) out.pic.hints.unshift("Nessun compilatore Microchip trovato: i progetti PIC si possono creare e importare, ma non compilare.");
  }
  return out;
}
/** Riconosce cosa contiene una cartella: progetto STM32CubeIDE (.cproject/.ioc) o MPLAB X (nbproject/configurations.xml). */
function sniff(dir) {
  const has = (...p) => fs.existsSync(path.join(dir, ...p));
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return { kinds: [], hasCMake: false }; }
  const kinds = [];
  if (has(".cproject") || names.some((n) => /\.ioc$/i.test(n))) kinds.push("stm32cube");
  if (has("nbproject", "configurations.xml") || names.some((n) => /\.X$/i.test(n) && fs.existsSync(path.join(dir, n, "nbproject", "configurations.xml")))) kinds.push("mplab");
  return { kinds, hasCMake: has("CMakeLists.txt") };
}

module.exports = { summarize, sniff, STM32, stm32Info, PIC_COMPILERS, PIC_DEVICES, PIC_TOOLS, mcpuName, generatePicProject, picToolchain, picCmake, parseMplabProject, scanMplab, generateFromMplab, ipecmdArgs };
