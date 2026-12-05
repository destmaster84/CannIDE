// Generatore di progetti firmware (CMake + toolchain) e configurazioni di debug. Logica pura, testabile.
"use strict";

const CORES = {
  "cortex-m0": { flags: "-mcpu=cortex-m0 -mthumb" },
  "cortex-m0plus": { flags: "-mcpu=cortex-m0plus -mthumb" },
  "cortex-m3": { flags: "-mcpu=cortex-m3 -mthumb" },
  "cortex-m4": { flags: "-mcpu=cortex-m4 -mthumb -mfloat-abi=hard -mfpu=fpv4-sp-d16" },
  "cortex-m7": { flags: "-mcpu=cortex-m7 -mthumb -mfloat-abi=hard -mfpu=fpv5-d16" },
  "cortex-m7-sp": { flags: "-mcpu=cortex-m7 -mthumb -mfloat-abi=hard -mfpu=fpv5-sp-d16" },
  "cortex-m33": { flags: "-mcpu=cortex-m33 -mthumb -mfloat-abi=hard -mfpu=fpv5-sp-d16" },
};

const TARGETS = {
  "cortex-m": { label: "Cortex-M bare-metal (startup + linker script generati)", prefix: "arm-none-eabi-", system: "Generic", processor: "arm", gdb: "arm-none-eabi-gdb", generated: true },
  "zynqmp-a53": { label: "Zynq UltraScale+ Cortex-A53 bare-metal (linker script dal BSP)", prefix: "aarch64-none-elf-", system: "Generic", processor: "aarch64", flags: "-mcpu=cortex-a53", gdb: "aarch64-none-elf-gdb" },
  "zynqmp-r5": { label: "Zynq UltraScale+ Cortex-R5 bare-metal (linker script dal BSP)", prefix: "armr5-none-eabi-", system: "Generic", processor: "arm", flags: "-mcpu=cortex-r5 -mfloat-abi=hard -mfpu=vfpv3-d16", gdb: "gdb-multiarch" },
  "zynq-a9": { label: "Zynq-7000 Cortex-A9 bare-metal (linker script dal BSP)", prefix: "arm-none-eabi-", system: "Generic", processor: "arm", flags: "-mcpu=cortex-a9 -mfpu=vfpv3 -mfloat-abi=hard", gdb: "arm-none-eabi-gdb" },
  host: { label: "Applicazione nativa (host) con test, sanitizer e copertura", system: null, host: true, gdb: "gdb", prefix: "" },
  "host-x64": { label: "Applicazione nativa x86-64 (64 bit), debug locale con gdb", system: null, host: true, arch: "-m64", gdb: "gdb", prefix: "" },
  "host-x86": { label: "Applicazione nativa x86 (32 bit, -m32), debug locale con gdb (serve gcc-multilib / toolchain i686)", system: null, host: true, arch: "-m32", gdb: "gdb", prefix: "" },
  "linux-aarch64": { label: "Applicazione Linux aarch64 (cross-compile)", prefix: "aarch64-linux-gnu-", system: "Linux", processor: "aarch64", flags: "", gdb: "gdb-multiarch" },
};

const analysis = require("./analysis");
const NAME_RE = /^[A-Za-z][A-Za-z0-9_\-]*$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;

function toolchainFile(t, flags, tcDir = "") {
  const dir = String(tcDir || "").replace(/\\/g, "/").replace(/\/+$/, "");
  return `# Generato da CannIDE
set(CMAKE_SYSTEM_NAME ${t.system})
set(CMAKE_SYSTEM_PROCESSOR ${t.processor})
set(TOOLCHAIN_PREFIX ${t.prefix})

# Cartella bin della toolchain, in ordine di priorità:
#   1. TOOLCHAIN_DIR passata all'ambiente (o impostata qui sotto se CannIDE l'ha rilevata)
#   2. ${t.prefix}gcc trovato nel PATH
#   3. ricerca nelle cartelle di installazione più comuni
${dir ? `if(NOT DEFINED ENV{TOOLCHAIN_DIR})\n  set(ENV{TOOLCHAIN_DIR} "${dir}")\nendif()\n` : ""}if(DEFINED ENV{TOOLCHAIN_DIR})
  set(_tc "$ENV{TOOLCHAIN_DIR}/")
else()
  find_program(CANNIDE_TC_GCC NAMES \${TOOLCHAIN_PREFIX}gcc
    HINTS
      "$ENV{ProgramFiles}/STMicroelectronics/STM32Cube/STM32CubeCLT/GNU-tools-for-STM32/bin"
      "$ENV{ProgramFiles}/GNU Arm Embedded Toolchain"
      "$ENV{LOCALAPPDATA}/Programs/arm-gnu-toolchain/bin"
      /opt/gcc-arm-none-eabi/bin /usr/bin /usr/local/bin)
  if(CANNIDE_TC_GCC)
    get_filename_component(_tc "\${CANNIDE_TC_GCC}" DIRECTORY)
    set(_tc "\${_tc}/")
  endif()
endif()
if(NOT _tc)
  message(FATAL_ERROR "Compilatore \${TOOLCHAIN_PREFIX}gcc non trovato.\\nInstalla la toolchain oppure imposta la variabile d'ambiente TOOLCHAIN_DIR alla sua cartella bin (es. .../gcc-arm-none-eabi/bin), poi riconfigura.")
endif()
# Su Windows CMake pretende il percorso completo con estensione: senza .exe rifiuta il compilatore
# ("is not a full path to an existing compiler tool") anche se il file esiste.
set(_exe "")
if(WIN32)
  set(_exe ".exe")
endif()
set(CMAKE_C_COMPILER   "\${_tc}\${TOOLCHAIN_PREFIX}gcc\${_exe}")
set(CMAKE_CXX_COMPILER "\${_tc}\${TOOLCHAIN_PREFIX}g++\${_exe}")
set(CMAKE_ASM_COMPILER "\${_tc}\${TOOLCHAIN_PREFIX}gcc\${_exe}")
set(CMAKE_OBJCOPY      "\${_tc}\${TOOLCHAIN_PREFIX}objcopy\${_exe}" CACHE FILEPATH "")
set(CMAKE_SIZE         "\${_tc}\${TOOLCHAIN_PREFIX}size\${_exe}" CACHE FILEPATH "")
${t.system === "Generic" ? "set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)\n" : ""}
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)

set(CANNIDE_CPU_FLAGS "${flags}")
set(CMAKE_C_FLAGS_INIT   "\${CANNIDE_CPU_FLAGS}")
set(CMAKE_CXX_FLAGS_INIT "\${CANNIDE_CPU_FLAGS}")
set(CMAKE_ASM_FLAGS_INIT "\${CANNIDE_CPU_FLAGS}")
`;
}

function cmakeLists(name, kind) {
  const bare = kind !== "linux-aarch64";
  const generated = kind === "cortex-m";
  const srcs = generated ? "src/main.c src/startup.c" : "src/main.c";
  return `cmake_minimum_required(VERSION 3.21)
project(${name} C CXX ASM)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

add_executable(\${PROJECT_NAME}.elf ${srcs})

target_compile_options(\${PROJECT_NAME}.elf PRIVATE -Wall -Wextra -ffunction-sections -fdata-sections$<$<CONFIG:Debug>:\\;-Og\\;-g3>$<$<CONFIG:Release>:\\;-O2>${bare && !generated ? " -ffreestanding" : ""})
${generated ? `# newlib-nano (libc piccola) se la toolchain include anche libstdc++_nano; alcune distribuzioni non la installano
# e il link C++ fallirebbe: in quel caso si usano le librerie complete.
separate_arguments(_cpu UNIX_COMMAND "\${CANNIDE_CPU_FLAGS}")
execute_process(COMMAND \${CMAKE_CXX_COMPILER} \${_cpu} -print-file-name=libstdc++_nano.a OUTPUT_VARIABLE _nano OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
if(IS_ABSOLUTE "\${_nano}")
  set(CANNIDE_SPECS --specs=nano.specs)
else()
  message(STATUS "libstdc++_nano non trovata: uso le librerie standard complete (binario piu' grande)")
  set(CANNIDE_SPECS "")
endif()
target_link_options(\${PROJECT_NAME}.elf PRIVATE -T\${CMAKE_SOURCE_DIR}/linker.ld -nostartfiles \${CANNIDE_SPECS} --specs=nosys.specs -Wl,--gc-sections -Wl,-Map=\${PROJECT_NAME}.map)
target_compile_options(\${PROJECT_NAME}.elf PRIVATE $<$<COMPILE_LANGUAGE:CXX>:-fno-exceptions\\;-fno-rtti\\;-fno-threadsafe-statics>)
` : bare ? `# Imposta il linker script e lo startup generati dal BSP (CannIDE 0.3, da XSA):
# target_link_options(\${PROJECT_NAME}.elf PRIVATE -T\${CMAKE_SOURCE_DIR}/bsp/lscript.ld -Wl,--gc-sections)
` : ""}${bare ? `
add_custom_command(TARGET \${PROJECT_NAME}.elf POST_BUILD
  COMMAND \${CMAKE_SIZE} $<TARGET_FILE:\${PROJECT_NAME}.elf>
  COMMAND \${CMAKE_OBJCOPY} -O binary $<TARGET_FILE:\${PROJECT_NAME}.elf> \${PROJECT_NAME}.bin)
` : ""}`;
}

function presets(name, host, arch = "", tcDir = "") {
  // nessun "generator": lo sceglie l'IDE (variabile CMAKE_GENERATOR) in base a Ninja/make disponibili
  const env = !host && tcDir ? { environment: { TOOLCHAIN_DIR: String(tcDir).replace(/\\/g, "/") } } : {};
  const mk = (n, display, build, extra = {}, inherits) => ({
    name: n, displayName: display, ...(inherits ? { inherits } : {}),
    binaryDir: "${sourceDir}/build/" + n,
    ...(host || inherits ? {} : { toolchainFile: "${sourceDir}/cmake/toolchain.cmake", ...env }),
    cacheVariables: { CMAKE_BUILD_TYPE: build, CMAKE_EXPORT_COMPILE_COMMANDS: "ON", ...(arch ? { CMAKE_C_FLAGS: arch, CMAKE_EXE_LINKER_FLAGS: arch } : {}), ...extra },
  });
  const configure = [mk("debug", "Debug", "Debug"), mk("release", "Release", "Release")];
  if (host) {
    const san = (f) => ({ CMAKE_C_FLAGS: (arch ? arch + " " : "") + f, ...(arch ? { CMAKE_EXE_LINKER_FLAGS: arch + " " + f.split(" ").filter((x) => x.startsWith("-fsanitize") || x === "--coverage").join(" ") } : {}) });
    configure.push(
      mk("asan", "Debug + AddressSanitizer + UBSan", "Debug", san("-fsanitize=address,undefined -fno-omit-frame-pointer -fno-sanitize-recover=undefined -g -O1"), "debug"),
      mk("ubsan", "Debug + UndefinedBehaviorSanitizer", "Debug", san("-fsanitize=undefined -fno-sanitize-recover=undefined -g -O1"), "debug"),
      mk("tsan", "Debug + ThreadSanitizer", "Debug", san("-fsanitize=thread -g -O1"), "debug"),
      mk("coverage", "Debug + copertura (gcov)", "Debug", san("--coverage -O0 -g"), "debug"),
    );
  }
  const names = configure.map((c) => c.name);
  const doc = { version: 3, configurePresets: configure, buildPresets: names.map((n) => ({ name: n, configurePreset: n })) };
  if (host) doc.testPresets = names.map((n) => ({ name: n, configurePreset: n, output: { outputOnFailure: true } }));
  return JSON.stringify(doc, null, 2) + "\n";
}

function hostFiles(name) {
  return {
    "CMakeLists.txt": `cmake_minimum_required(VERSION 3.21)
project(${name} C)
set(CMAKE_C_STANDARD 11)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
enable_testing()
add_compile_options(-Wall -Wextra)

# Clang per Windows (LLVM) usa di default il target MSVC e produce simboli CodeView (.pdb) che gdb non legge: chiedi DWARF.
if(WIN32 AND CMAKE_C_COMPILER_ID STREQUAL "Clang")
  add_compile_options(-gdwarf-4)
endif()

add_library(mathx src/mathx.c)
target_include_directories(mathx PUBLIC src)

add_executable(\${PROJECT_NAME} src/main.c)
target_link_libraries(\${PROJECT_NAME} PRIVATE mathx)

add_executable(test_mathx tests/test_mathx.c)
target_link_libraries(test_mathx PRIVATE mathx)
add_test(NAME mathx_add COMMAND test_mathx add)
add_test(NAME mathx_div COMMAND test_mathx div)
`,
    "src/mathx.h": `#ifndef MATHX_H\n#define MATHX_H\n\nint mx_add(int a, int b);\nint mx_div(int a, int b); /* 0 se b == 0 */\n\n#endif\n`,
    "src/mathx.c": `#include "mathx.h"\n\nint mx_add(int a, int b) { return a + b; }\n\nint mx_div(int a, int b) { return b == 0 ? 0 : a / b; }\n`,
    "src/main.c": `#include <stdio.h>\n#include "mathx.h"\n\nint main(void)\n{\n    printf("%d\\n", mx_add(2, 3));\n    return 0;\n}\n`,
    "tests/test_mathx.c": `#include <string.h>\n#include "mathx.h"\n\nint main(int argc, char **argv)\n{\n    if (argc > 1 && strcmp(argv[1], "add") == 0) return mx_add(2, 3) == 5 ? 0 : 1;\n    if (argc > 1 && strcmp(argv[1], "div") == 0) return mx_div(7, 0) == 0 && mx_div(8, 2) == 4 ? 0 : 1;\n    return 2;\n}\n`,
  };
}

function linkerScript({ flashOrigin, flashKB, ramOrigin, ramKB }) {
  return `/* Generato da CannIDE: verifica origini e dimensioni sul datasheet del tuo MCU */
ENTRY(Reset_Handler)

MEMORY
{
  FLASH (rx)  : ORIGIN = ${flashOrigin}, LENGTH = ${flashKB}K
  RAM   (rwx) : ORIGIN = ${ramOrigin}, LENGTH = ${ramKB}K
}

_estack = ORIGIN(RAM) + LENGTH(RAM);

SECTIONS
{
  .isr_vector : { KEEP(*(.isr_vector)) } > FLASH
  .text : { *(.text*) *(.rodata*) *(.glue_7*) . = ALIGN(4); } > FLASH
  .preinit_array : { . = ALIGN(4); __preinit_array_start = .; KEEP(*(.preinit_array*)) __preinit_array_end = .; } > FLASH
  .init_array : { . = ALIGN(4); __init_array_start = .; KEEP(*(SORT(.init_array.*))) KEEP(*(.init_array*)) __init_array_end = .; } > FLASH
  .fini_array : { . = ALIGN(4); __fini_array_start = .; KEEP(*(.fini_array*)) KEEP(*(SORT(.fini_array.*))) __fini_array_end = .; } > FLASH
  _sidata = LOADADDR(.data);
  .data : { _sdata = .; *(.data*) . = ALIGN(4); _edata = .; } > RAM AT > FLASH
  .bss  : { _sbss = .; *(.bss*) *(COMMON) . = ALIGN(4); _ebss = .; } > RAM
  /* newlib (_sbrk): l'heap cresce da "end" fino alla fine della RAM */
  PROVIDE(end = _ebss);
  PROVIDE(_end = _ebss);
  /DISCARD/ : { *(.ARM.exidx*) *(.ARM.extab*) }
}
`;
}

const startup = require("./startup");

const mainC = (kind) => kind === "linux-aarch64"
  ? `#include <stdio.h>\n\nint main(void)\n{\n    puts("Ciao da CannIDE");\n    return 0;\n}\n`
  : `int main(void)\n{\n    for (;;) {\n        /* il tuo codice */\n    }\n    return 0;\n}\n`;

/** opts: {name, target, core?, flashOrigin?, flashKB?, ramOrigin?, ramKB?}. Ritorna {files:{path:content}} oppure lancia Error. */
function generateProject(opts) {
  const { name, target } = opts;
  if (!NAME_RE.test(name || "")) throw new Error("nome progetto non valido");
  const t = TARGETS[target];
  if (!t) throw new Error("target sconosciuto");
  let flags = t.flags || "";
  const files = {};
  const warnings = [];
  let mainOverride = null;
  if (target === "cortex-m") {
    const core = CORES[opts.core] ? opts.core : "cortex-m4";
    flags = CORES[core].flags;
    const fo = opts.flashOrigin || "0x08000000", ro = opts.ramOrigin || "0x20000000";
    const fk = Number(opts.flashKB || 256), rk = Number(opts.ramKB || 64);
    if (!HEX_RE.test(fo) || !HEX_RE.test(ro) || !(fk > 0 && fk < 65536) || !(rk > 0 && rk < 65536)) throw new Error("parametri di memoria non validi");
    files["linker.ld"] = linkerScript({ flashOrigin: fo, flashKB: fk, ramOrigin: ro, ramKB: rk });
    const irq = startup.irqTable(opts.mcu);
    files["src/startup.c"] = startup.startupC({ core, irq, mcu: opts.mcu });
    const fam = /^STM32([A-Z]+\d)/.exec(String(opts.mcu || "").toUpperCase());
    const blink = fam && startup.blinkMain(String(opts.mcu).toUpperCase(), fam[1]);
    if (blink) mainOverride = blink;
    warnings.push(...(irq ? [] : ["MCU non nel catalogo: tabella dei vettori generica (solo eccezioni di sistema). Aggiungi i gestori IRQ del tuo micro alla tabella in src/startup.c."]));
  }
  if (t.host) Object.assign(files, hostFiles(name));
  else {
    files["CMakeLists.txt"] = cmakeLists(name, target);
    files["cmake/toolchain.cmake"] = toolchainFile(t, flags, opts.toolchainDir);
    files["src/main.c"] = mainOverride || mainC(target);
  }
  files["CMakePresets.json"] = presets(name, !!t.host, t.arch || "", opts.toolchainDir);
  files[".clangd"] = analysis.clangdFile({ dbDir: "build/debug" });
  files[".clang-format"] = analysis.clangFormatFile();
  files[".gitignore"] = "build/\n";
  return { files, gdb: t.gdb, prefix: t.prefix, warnings };
}

// ---- debug ----
function stripJsonc(text) {
  let out = "", i = 0, inStr = false;
  while (i < text.length) {
    const c = text[i];
    if (inStr) { out += c; if (c === "\\") { out += text[i + 1] || ""; i += 2; continue; } if (c === '"') inStr = false; i++; continue; }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? text.length : e + 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

function debugConfig(kind, o) {
  if (kind === "openocd") {
    return { name: o.name || "CannIDE: OpenOCD", type: "cortex-debug", request: "launch", servertype: "openocd", cwd: "${workspaceFolder}", executable: o.elf, configFiles: o.configFiles, gdbPath: o.gdb || "arm-none-eabi-gdb", runToEntryPoint: "main", svdFile: o.svd || "" };
  }
  if (kind === "gdbserver") {
    return { name: o.name || "CannIDE: gdbserver remoto", type: "gdb", request: "attach", executable: o.elf, target: o.target, remote: true, cwd: "${workspaceFolder}", gdbpath: o.gdb || "gdb-multiarch" };
  }
  throw new Error("tipo di debug sconosciuto");
}

/** Aggiunge/sostituisce la configurazione in launch.json. Ritorna il testo nuovo, o null se il file esistente non e' interpretabile. */
function mergeLaunch(existing, cfg) {
  let doc = { version: "0.2.0", configurations: [] };
  if (existing && existing.trim()) {
    try { doc = JSON.parse(stripJsonc(existing)); } catch (e) { return null; }
    if (!Array.isArray(doc.configurations)) doc.configurations = [];
  }
  const i = doc.configurations.findIndex((c) => c.name === cfg.name);
  if (i >= 0) doc.configurations[i] = cfg; else doc.configurations.push(cfg);
  return JSON.stringify(doc, null, 2) + "\n";
}

const TOKEN = /^[A-Za-z0-9_.+\-\/:@%]+$/;
function openocdFlashArgs(configFiles, elf) {
  if (!configFiles.length || !configFiles.every((c) => TOKEN.test(c))) throw new Error("file di configurazione OpenOCD non validi");
  if (!/^[A-Za-z0-9_.+\-\/ :@%]+$/.test(elf)) throw new Error("percorso ELF non valido");
  return [...configFiles.flatMap((c) => ["-f", c]), "-c", `program "${elf}" verify reset exit`];
}

module.exports = { toolchainFile, TARGETS, CORES, generateProject, debugConfig, mergeLaunch, stripJsonc, openocdFlashArgs };
