// Rilevamento degli eseguibili di sviluppo (compilatori, debugger, programmatori, flasher) nel PATH e nei percorsi di installazione predefiniti.
"use strict";
const fs = require("fs");
const path = require("path");
const { findInPath, pjoin } = require("./toolchain");

/** Catalogo: id, categoria, nomi eseguibili (primo trovato), nota. */
const CATALOG = [
  { id: "cmake", cat: "build", name: "CMake", exe: ["cmake"] },
  { id: "ninja", cat: "build", name: "Ninja", exe: ["ninja"] },
  { id: "make", cat: "build", name: "make", exe: ["make", "mingw32-make"] },
  { id: "gcc", cat: "compiler", name: "GCC (host)", exe: ["gcc"] },
  { id: "gxx", cat: "compiler", name: "G++ (host)", exe: ["g++"] },
  { id: "clang", cat: "compiler", name: "Clang", exe: ["clang"] },
  { id: "arm-none-eabi-gcc", cat: "compiler", name: "Arm GNU Toolchain (Cortex-M/R/A bare-metal)", exe: ["arm-none-eabi-gcc"], dirs: ["arm-gnu-toolchain*", "gcc-arm-none-eabi*", "Arm GNU Toolchain*", "GNU Arm Embedded Toolchain*", "gnu_arm*"] },
  { id: "aarch64-none-elf-gcc", cat: "compiler", name: "Arm GNU Toolchain (AArch64 bare-metal)", exe: ["aarch64-none-elf-gcc"], dirs: ["arm-gnu-toolchain*", "gcc-arm*"] },
  { id: "aarch64-linux-gnu-gcc", cat: "compiler", name: "GCC AArch64 Linux", exe: ["aarch64-linux-gnu-gcc", "aarch64-none-linux-gnu-gcc"] },
  { id: "arm-linux-gnueabihf-gcc", cat: "compiler", name: "GCC ARM Linux (hard-float)", exe: ["arm-linux-gnueabihf-gcc", "arm-none-linux-gnueabihf-gcc"] },
  { id: "riscv-gcc", cat: "compiler", name: "GCC RISC-V", exe: ["riscv64-unknown-elf-gcc", "riscv32-unknown-elf-gcc", "riscv-none-elf-gcc"] },
  { id: "xilinx-gcc", cat: "compiler", name: "GCC Xilinx (MicroBlaze)", exe: ["mb-gcc", "microblaze-xilinx-elf-gcc"] },
  { id: "gdb", cat: "debugger", name: "gdb", exe: ["gdb"] },
  { id: "gdb-multiarch", cat: "debugger", name: "gdb-multiarch", exe: ["gdb-multiarch"] },
  { id: "arm-none-eabi-gdb", cat: "debugger", name: "gdb Arm (arm-none-eabi)", exe: ["arm-none-eabi-gdb"], dirs: ["arm-gnu-toolchain*", "gcc-arm-none-eabi*"] },
  { id: "aarch64-none-elf-gdb", cat: "debugger", name: "gdb AArch64 (aarch64-none-elf)", exe: ["aarch64-none-elf-gdb"] },
  { id: "lldb", cat: "debugger", name: "lldb", exe: ["lldb"] },
  { id: "xsdb", cat: "debugger", name: "AMD XSDB (System Debugger)", exe: ["xsdb"], vitis: true },
  { id: "xsct", cat: "debugger", name: "AMD XSCT (Xilinx Software Command-line Tool)", exe: ["xsct"], vitis: true },
  { id: "hw_server", cat: "debugger", name: "AMD hw_server", exe: ["hw_server"], vitis: true },
  { id: "openocd", cat: "debugger", name: "OpenOCD (GDB server)", exe: ["openocd"], dirs: ["openocd*", "xpack-openocd*"] },
  { id: "pyocd", cat: "debugger", name: "pyOCD", exe: ["pyocd"] },
  { id: "JLinkGDBServer", cat: "debugger", name: "SEGGER J-Link GDB Server", exe: ["JLinkGDBServerCL", "JLinkGDBServer", "JLinkGDBServerCLExe"], dirs: ["SEGGER/JLink*", "SEGGER"] },
  { id: "ST-LINK_gdbserver", cat: "debugger", name: "ST-LINK GDB server", exe: ["ST-LINK_gdbserver"], dirs: ["STMicroelectronics/STM32CubeIDE*", "st/stm32cubeide*"] },
  { id: "qemu-system-arm", cat: "debugger", name: "QEMU ARM", exe: ["qemu-system-arm"] },
  { id: "qemu-system-aarch64", cat: "debugger", name: "QEMU AArch64", exe: ["qemu-system-aarch64"] },
  { id: "program_flash", cat: "programmer", name: "AMD program_flash (flash QSPI/NAND)", exe: ["program_flash"], vitis: true },
  { id: "bootgen", cat: "programmer", name: "AMD bootgen (immagini di boot)", exe: ["bootgen"], vitis: true },
  { id: "vivado", cat: "programmer", name: "AMD Vivado (Hardware Manager)", exe: ["vivado"], vivado: true },
  { id: "vitis", cat: "programmer", name: "AMD Vitis (CLI)", exe: ["vitis"], vitis: true },
  { id: "STM32_Programmer_CLI", cat: "programmer", name: "STM32CubeProgrammer CLI", exe: ["STM32_Programmer_CLI"], dirs: ["STMicroelectronics/STM32Cube/STM32CubeProgrammer/bin", "STMicroelectronics/STM32CubeProgrammer*/bin"] },
  { id: "st-flash", cat: "programmer", name: "st-flash (stlink open source)", exe: ["st-flash"] },
  { id: "JLinkExe", cat: "programmer", name: "SEGGER J-Link Commander", exe: ["JLinkExe", "JLink"], dirs: ["SEGGER/JLink*", "SEGGER"] },
  { id: "nrfjprog", cat: "programmer", name: "Nordic nrfjprog", exe: ["nrfjprog"] },
  { id: "esptool", cat: "programmer", name: "esptool (ESP32/ESP8266)", exe: ["esptool.py", "esptool"] },
  { id: "dfu-util", cat: "programmer", name: "dfu-util", exe: ["dfu-util"] },
  { id: "avrdude", cat: "programmer", name: "avrdude (AVR)", exe: ["avrdude"] },
  // ---- STM32 ----
  { id: "st-info", cat: "programmer", name: "st-info (stlink open source: rileva la scheda)", exe: ["st-info"] },
  { id: "st-util", cat: "debugger", name: "st-util (server gdb open source per ST-Link)", exe: ["st-util"] },
  { id: "STM32CubeMX", cat: "editor", name: "STM32CubeMX (configuratore dei pin e del clock)", exe: ["STM32CubeMX", "stm32cubemx"], dirs: ["STMicroelectronics/STM32Cube/STM32CubeMX", "STM32CubeMX"] },
  { id: "ST-LINK_CLI", cat: "programmer", name: "ST-LINK Utility CLI (Windows)", exe: ["ST-LINK_CLI"] },
  // ---- Microchip PIC ----
  { id: "xc8-cc", cat: "compiler", name: "Microchip XC8 (PIC10/12/16/18)", exe: ["xc8-cc", "xc8"] },
  { id: "xc16-gcc", cat: "compiler", name: "Microchip XC16 (PIC24, dsPIC)", exe: ["xc16-gcc"] },
  { id: "xc32-gcc", cat: "compiler", name: "Microchip XC32 (PIC32)", exe: ["xc32-gcc"] },
  { id: "xc-dsc-gcc", cat: "compiler", name: "Microchip XC-DSC (dsPIC33A)", exe: ["xc-dsc-gcc"] },
  { id: "pic-as", cat: "compiler", name: "Microchip pic-as (assembler PIC)", exe: ["pic-as"] },
  { id: "mdb", cat: "debugger", name: "Microchip MDB (debugger a riga di comando)", exe: ["mdb", "mdb.sh"] },
  { id: "ipecmd", cat: "programmer", name: "Microchip MPLAB IPE (ipecmd: programmazione PICkit/ICD/Snap)", exe: ["ipecmd", "ipecmd.sh"] },
  { id: "mplab_ide", cat: "editor", name: "MPLAB X IDE", exe: ["mplab_ide", "mplab_ide64"] },
  { id: "pymcuprog", cat: "programmer", name: "pymcuprog (Microchip: PIC16/18 recenti, AVR)", exe: ["pymcuprog"] },
  { id: "pk2cmd", cat: "programmer", name: "pk2cmd (PICkit 2)", exe: ["pk2cmd"] },
  { id: "west", cat: "build", name: "west (Zephyr)", exe: ["west"] },
  { id: "bitbake", cat: "build", name: "BitBake (Yocto)", exe: ["bitbake"] },
  { id: "clangd", cat: "editor", name: "clangd", exe: ["clangd"] },
  { id: "cppcheck", cat: "analysis", name: "cppcheck", exe: ["cppcheck"] },
  { id: "valgrind", cat: "analysis", name: "Valgrind", exe: ["valgrind"] },
];
const CATEGORIES = { build: "Build", compiler: "Compilatori", debugger: "Debugger e server di debug", programmer: "Programmazione e flash", editor: "Editor", analysis: "Analisi" };

/** Radici di installazione predefinite di AMD Vitis/Vivado per piattaforma. */
function vitisRoots(platform = process.platform, env = process.env) {
  const home = env.HOME || env.USERPROFILE || "";
  // dal 2025.1 l'installatore usa anche «AMDDesignTools» e la struttura <radice>/<versione>/<prodotto>
  if (platform === "win32") return ["C:\\Xilinx", "D:\\Xilinx", path.join(env.ProgramFiles || "C:\\Program Files", "Xilinx"), path.join(env.SystemDrive || "C:", "AMD"), "C:\\AMD", "D:\\AMD", path.join(env.SystemDrive || "C:", "AMDDesignTools"), "C:\\AMDDesignTools", "D:\\AMDDesignTools"].filter((x, i, a) => a.indexOf(x) === i);
  return ["/tools/Xilinx", "/opt/Xilinx", "/opt/xilinx", "/tools/amd", "/opt/amd", "/usr/local/Xilinx", "/tools/AMDDesignTools", "/opt/AMDDesignTools", path.join(home, "Xilinx"), path.join(home, "tools", "Xilinx"), path.join(home, "amd"), path.join(home, "AMDDesignTools")];
}

const compareVersions = (a, b) => { const pa = String(a).split(/[.\-]/).map((x) => parseInt(x, 10) || 0), pb = String(b).split(/[.\-]/).map((x) => parseInt(x, 10) || 0); for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; } return 0; };
const isVersion = (n) => /^\d{4}\.\d+(\.\d+)?$/.test(n);

/** Trova le installazioni di Vitis/Vivado: [{product, version, root, bin, settings, major, minor}] ordinate dalla piu' recente. */
function detectVitis({ platform = process.platform, env = process.env, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d), roots } = {}) {
  const out = [];
  const seen = new Set();
  for (const base of roots || vitisRoots(platform, env)) {
    // struttura classica <radice>/<prodotto>/<versione> e struttura 2025+ <radice>/<versione>/<prodotto>
    let top = []; try { top = readdir(base).filter(isVersion); } catch (e) { /* radice assente */ }
    for (const product of AMD_PRODUCTS) {
      let versions = [];
      try { versions = readdir(path.join(base, product)).filter(isVersion); } catch (e) { /* struttura non classica */ }
      const cands = [...versions.map((v) => [v, path.join(base, product, v)]), ...top.filter((v) => exists(path.join(base, v, product))).map((v) => [v, path.join(base, v, product)])];
      for (const [v, root] of cands) {
        const key = root.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const settings = [platform === "win32" ? "settings64.bat" : "settings64.sh"].map((s) => path.join(root, s)).find((p) => exists(p)) || null;
        const [major, minor] = v.split(".").map(Number);
        out.push({ product, version: v, root, bin: path.join(root, "bin"), settings, major, minor });
      }
    }
  }
  return out.sort((a, b) => compareVersions(b.version, a.version) || a.product.localeCompare(b.product));
}

/** Dall'indicazione dell'utente (radice Xilinx/AMD, cartella Vitis/Vivado o di una versione) ricava la radice che contiene Vitis/Vivado/... */
function normalizeAmdRoot(p, { exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  let x = String(p || "").trim().replace(/[\\/]+$/, ""); if (!x) return "";
  const b = path.basename(x); const parent = path.dirname(x);
  if (isVersion(b) && /^(Vitis|Vivado|Vitis_HLS|SDK|Vitis_Embedded)$/i.test(path.basename(parent))) return path.dirname(parent);
  if (/^(Vitis|Vivado|Vitis_HLS|SDK|Vitis_Embedded)$/i.test(b)) return parent;
  void exists; void readdir; return x;
}
const AMD_PRODUCTS = ["Vitis", "Vivado", "Vitis_HLS", "SDK"];
const AMD_SKIP = new Set(["data", "doc", "docs", "examples", "include", "share", "man", "info", "lib", "libexec", "x86_64-w64-mingw32", "x86_64-pc-linux-gnu", "sysroots", "src", "ip", "tps", "scripts", "python", "plugins"]);
/**
 * «Guarda dentro» un'installazione AMD: cartelle con gli eseguibili (bin, gnu/<arch>/<os>/…/bin) trovate con una visita limitata.
 * Ritorna [{dir, kind}] dove kind: "amd" (xsdb, hw_server, …) | "gcc" (compilatori e gdb Xilinx).
 */
function amdToolDirs(v, { platform = process.platform, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d, { withFileTypes: true }) } = {}) {
  const out = []; const add = (dir, kind) => { if (!out.some((o) => o.dir === dir)) out.push({ dir, kind }); };
  if (exists(v.bin)) add(v.bin, "amd");
  const gnu = path.join(v.root, "gnu");
  const walk = (d, depth) => {
    let ents = []; try { ents = readdir(d); } catch (e) { return; }
    const names = ents.map((e) => (typeof e === "string" ? e : e.name));
    if (names.some((n) => /-(gcc|gdb)(\.exe)?$/.test(n) || /^mb-(gcc|gdb)(\.exe)?$/.test(n)) && path.basename(d) === "bin") add(d, "gcc");
    if (depth >= 6) return;
    for (const e of ents) { const n = typeof e === "string" ? e : e.name; const isD = typeof e === "string" ? true : e.isDirectory(); if (isD && !AMD_SKIP.has(n) && !n.startsWith(".")) walk(path.join(d, n), depth + 1); }
  };
  if (exists(gnu)) walk(gnu, 0);
  void platform; return out;
}
/** AMD Vitis 2026.1 o successivo (formato Unified IDE). */
const isUnifiedVitis = (v) => v && v.product === "Vitis" && compareVersions(v.version, "2023.2") >= 0;
const supportsImport2026 = (v) => v && v.product === "Vitis" && compareVersions(v.version, "2026.1") >= 0;

/** Versione dedotta dal percorso (cartelle v2.46, arm-gnu-toolchain-13.2, stm32cubeide_1.15.0...), se presente. */
function versionFromPath(p) {
  const s = String(p).replace(/\\/g, "/");
  const m = /\/v(\d+\.\d+(?:\.\d+)?)\//.exec(s) || /(?:stm32cube\w*|toolchain|gcc-arm-none-eabi|xpack-openocd|openocd)[-_](\d+\.\d+(?:\.\d+)?)/i.exec(s);
  return m ? m[1] : "";
}
function exeNames(names, platform) { return platform === "win32" ? names.flatMap((n) => [n + ".exe", n + ".bat", n + ".cmd", n]) : names; }

/** Directory dove cercare ancora un eseguibile: bin di Vitis, toolchain Arm, STM32Cube, SEGGER, ... */
function extraSearchDirs({ platform = process.platform, env = process.env, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d), vitis = [] } = {}) {
  const dirs = [];
  const add = (d) => { if (d && exists(d) && !dirs.includes(d)) dirs.push(d); };
  const globDirs = (base, patterns) => {
    let names = [];
    try { names = readdir(base); } catch (e) { return []; }
    return names.filter((n) => patterns.some((p) => new RegExp("^" + p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$", "i").test(n))).sort().reverse().map((n) => pjoin(platform, base, n));
  };
  for (const v of vitis) { for (const o of amdToolDirs(v, { platform })) add(o.dir); add(v.bin); add(pjoin(platform, v.root, "gnu", "aarch32", platform === "win32" ? "nt" : "lin", "gcc-arm-none-eabi", "bin")); add(pjoin(platform, v.root, "gnu", "aarch64", platform === "win32" ? "nt" : "lin", "aarch64-none", "bin")); add(pjoin(platform, v.root, "gnu", "microblaze", platform === "win32" ? "nt" : "lin", "bin")); }
  const home = env.HOME || env.USERPROFILE || "";
  const pf = [env.ProgramFiles, env["ProgramFiles(x86)"], "C:\\Program Files", "C:\\Program Files (x86)"].filter(Boolean);
  const bases = platform === "win32" ? [...pf, "C:\\", "C:\\ST", "C:\\xpack", pjoin(platform, env.LOCALAPPDATA || "", "Programs")] : ["/opt", "/usr/local", "/usr/local/bin", "/opt/st", home && pjoin(platform, home, ".local"), home && pjoin(platform, home, "tools"), home && pjoin(platform, home, "opt"), "/Applications"];
  const pats = ["arm-gnu-toolchain*", "gcc-arm-none-eabi*", "gnu_arm*", "openocd*", "xpack-openocd*", "SEGGER", "STMicroelectronics", "st", "stm32cubeide*", "STM32CubeProgrammer*", "Nordic*", "nrf*"];
  for (const b of bases.filter(Boolean)) for (const d of globDirs(b, pats)) {
    add(pjoin(platform, d, "bin"));
    for (const sub of globDirs(d, ["JLink*", "STM32CubeProgrammer*", "STM32CubeIDE*", "bin", "openocd*"])) { add(sub); add(pjoin(platform, sub, "bin")); }
    add(d);
  }
  // STM32CubeIDE / STM32CubeCLT: gli strumenti stanno dentro cartelle plugin con nomi che cambiano a ogni versione
  const stRoots = platform === "win32" ? [...pf.map((x) => pjoin(platform, x, "STMicroelectronics")), "C:\\ST"] : ["/opt/st", "/opt", home && pjoin(platform, home, "st"), home && pjoin(platform, home, "STM32CubeIDE")];
  for (const b of stRoots.filter(Boolean)) for (const d of globDirs(b, ["stm32cubeide*", "STM32CubeIDE*", "stm32cubeclt*", "STM32CubeCLT*", "STM32CubeProgrammer*"])) {
    add(pjoin(platform, d, "bin")); add(pjoin(platform, d, "STM32CubeIDE")); add(pjoin(platform, d, "GNU-tools-for-STM32", "bin")); add(pjoin(platform, d, "STLink-gdb-server", "bin")); add(pjoin(platform, d, "STM32CubeProgrammer", "bin")); add(pjoin(platform, d, "OpenOCD", "bin"));
    for (const pl of [pjoin(platform, d, "plugins"), pjoin(platform, d, "STM32CubeIDE", "plugins")]) for (const pd of globDirs(pl, ["com.st.stm32cube.ide.mcu.externaltools.*", "com.st.stm32cube.ide.mcu.debug.*", "com.st.stm32cube.ide.mcu.*openocd*"])) { add(pjoin(platform, pd, "tools", "bin")); add(pjoin(platform, pd, "tools", "bin", "native")); }
  }
  // Microchip: compilatori XC e MPLAB X (cartelle v<versione>)
  const mcRoots = platform === "win32" ? pf.map((x) => pjoin(platform, x, "Microchip")) : platform === "darwin" ? ["/Applications/microchip", "/opt/microchip"] : ["/opt/microchip", home && pjoin(platform, home, "microchip")];
  for (const b of mcRoots.filter(Boolean)) {
    for (const prod of ["xc8", "xc16", "xc32", "xc-dsc"]) for (const v of globDirs(pjoin(platform, b, prod), ["v*"])) add(pjoin(platform, v, "bin"));
    for (const v of globDirs(pjoin(platform, b, "mplabx"), ["v*"]).concat(globDirs(b, ["MPLABX*"]))) for (const sub of [["mplab_platform", "bin"], ["mplab_platform", "mplab_ipe"], ["mplab_platform", "mplab_ipe", "bin"]]) add(pjoin(platform, v, ...sub));
    for (const v of globDirs(pjoin(platform, b, "MPLABX"), ["v*"])) for (const sub of [["mplab_platform", "bin"], ["mplab_platform", "mplab_ipe"]]) add(pjoin(platform, v, ...sub));
  }
  if (platform !== "win32") for (const d of ["/usr/local/bin", "/usr/bin", "/opt/homebrew/bin", "/snap/bin", home && pjoin(platform, home, ".local", "bin"), home && pjoin(platform, home, ".platformio", "penv", "bin")]) add(d);
  return dirs;
}

/** Cartelle strumenti dentro una radice di installazione indicata dall'utente (Microchip, STM32). */
function rootDirs(root, kind, { platform = process.platform, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const out = [];
  if (!root) return out;
  const add = (d) => { if (d && exists(d) && !out.includes(d)) out.push(d); };
  const subs = (base, pats) => {
    let n = [];
    try { n = readdir(base); } catch (e) { return []; }
    return n.filter((x) => pats.some((p) => new RegExp("^" + p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$", "i").test(x))).sort().reverse().map((x) => pjoin(platform, base, x));
  };
  if (kind === "microchip") {
    for (const prod of ["xc8", "xc16", "xc32", "xc-dsc"]) { add(pjoin(platform, root, prod, "bin")); for (const v of subs(pjoin(platform, root, prod), ["v*"])) add(pjoin(platform, v, "bin")); }
    for (const v of subs(root, ["mplabx", "MPLABX*", "v*"])) for (const s of [["mplab_platform", "bin"], ["mplab_platform", "mplab_ipe"], ["mplab_platform", "mplab_ipe", "bin"]]) add(pjoin(platform, v, ...s));
    add(pjoin(platform, root, "mplab_platform", "bin"));
  } else if (kind === "stm32") {
    add(pjoin(platform, root, "bin"));
    for (const d of subs(root, ["stm32cubeide*", "STM32CubeIDE*", "stm32cubeclt*", "STM32CubeCLT*", "STM32CubeProgrammer*"])) {
      add(pjoin(platform, d, "bin")); add(pjoin(platform, d, "STM32CubeIDE")); add(pjoin(platform, d, "GNU-tools-for-STM32", "bin")); add(pjoin(platform, d, "STLink-gdb-server", "bin")); add(pjoin(platform, d, "STM32CubeProgrammer", "bin")); add(pjoin(platform, d, "OpenOCD", "bin"));
      for (const pl of [pjoin(platform, d, "plugins"), pjoin(platform, d, "STM32CubeIDE", "plugins")]) for (const pd of subs(pl, ["com.st.stm32cube.ide.mcu.externaltools.*", "com.st.stm32cube.ide.mcu.debug.*", "com.st.stm32cube.ide.mcu.*openocd*"])) { add(pjoin(platform, pd, "tools", "bin")); add(pjoin(platform, pd, "tools", "bin", "native")); }
    }
    for (const pd of subs(pjoin(platform, root, "plugins"), ["com.st.stm32cube.ide.mcu.externaltools.*", "com.st.stm32cube.ide.mcu.debug.*", "com.st.stm32cube.ide.mcu.*openocd*"])) { add(pjoin(platform, pd, "tools", "bin")); add(pjoin(platform, pd, "tools", "bin", "native")); }
  }
  return out;
}

/**
 * Rileva gli strumenti. overrides: {id: percorso} impostati dall'utente (hanno la precedenza se esistono).
 * Ritorna [{id, cat, name, found, source: "override"|"PATH"|"installazione"|null}]
 */
function detectTools({ env = process.env, platform = process.platform, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d), overrides = {}, extraDirs, vitis, preferAmd = false, roots = {} } = {}) {
  const pathVar = env.PATH || env.Path || "";
  const v = vitis || detectVitis({ platform, env, exists, readdir });
  const extra = extraDirs || [
    ...extraSearchDirs({ platform, env, exists, readdir, vitis: v }),
    ...rootDirs(roots.microchip, "microchip", { platform, exists, readdir }),
    ...rootDirs(roots.stm32, "stm32", { platform, exists, readdir }),
  ];
  const sepc = platform === "win32" ? ";" : ":";
  const extraPath = extra.join(extra.some((d) => /^[A-Za-z]:/.test(d)) ? ";" : sepc);
  const amdDirs = preferAmd ? v.flatMap((x) => amdToolDirs(x, { platform })).map((o) => o.dir).filter((d, i, a) => a.indexOf(d) === i) : [];
  const amdPath = amdDirs.join(amdDirs.some((d) => /^[A-Za-z]:/.test(d)) ? ";" : sepc);
  return CATALOG.map((t) => {
    const base = { id: t.id, cat: t.cat, name: t.name, found: null, source: null };
    const ver = (r) => (r.found ? { ...r, version: versionFromPath(r.found) } : r);
    if (overrides[t.id] && exists(overrides[t.id])) return ver({ ...base, found: overrides[t.id], source: "override" });
    if (amdPath) for (const n of exeNames(t.exe, platform)) { const p = findInPath(n, amdPath, platform, exists); if (p) return ver({ ...base, found: p, source: "AMD" }); }
    for (const n of exeNames(t.exe, platform)) { const p = findInPath(n, pathVar, platform, exists); if (p) return ver({ ...base, found: p, source: "PATH" }); }
    for (const n of exeNames(t.exe, platform)) { const p = findInPath(n, extraPath, platform, exists); if (p) return ver({ ...base, found: p, source: "installazione" }); }
    return base;
  });
}

/**
 * Cerca un eseguibile solo nelle cartelle di installazione note (non nel PATH): serve a preferire una toolchain
 * specifica quando nel PATH ce n'è un'altra. detectTools() si ferma al primo esito, quindi non basta a questo scopo.
 */
function findInInstallDirs(names, { platform = process.platform, env = process.env, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d), roots = {}, dirs } = {}) {
  const list0 = dirs || [
    ...extraSearchDirs({ platform, env, exists, readdir }),
    ...rootDirs(roots.microchip, "microchip", { platform, exists, readdir }),
    ...rootDirs(roots.stm32, "stm32", { platform, exists, readdir }),
  ];
  const sepc = platform === "win32" ? ";" : ":";
  const list = list0.join(list0.some((d) => /^[A-Za-z]:/.test(d)) ? ";" : sepc);
  for (const n of names) { const hit = findInPath(n, list, platform, exists); if (hit) return hit; }
  return "";
}

/** Percorsi suggeriti per la configurazione di debug/flash a partire dal rilevamento. */function defaultsFromTools(tools) {
  const f = (id) => (tools.find((t) => t.id === id) || {}).found || "";
  return {
    gdb: f("arm-none-eabi-gdb") || f("gdb-multiarch") || f("gdb"),
    gdbArm: f("arm-none-eabi-gdb"), gdbAarch64: f("aarch64-none-elf-gdb"),
    openocd: f("openocd"), programFlash: f("program_flash"), xsdb: f("xsdb") || f("xsct"), hwServer: f("hw_server"), bootgen: f("bootgen"),
    compiler: f("arm-none-eabi-gcc") || f("gcc"),
  };
}

module.exports = { versionFromPath, CATALOG, CATEGORIES, vitisRoots, detectVitis, normalizeAmdRoot, amdToolDirs, isUnifiedVitis, supportsImport2026, extraSearchDirs, rootDirs, detectTools, findInInstallDirs, defaultsFromTools, compareVersions };
