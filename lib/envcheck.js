// Verifica dell'ambiente di sviluppo: strumenti presenti, generatore CMake utilizzabile, diagnosi degli errori di configurazione.
"use strict";
const fs = require("fs");
const { findInPath } = require("./toolchain");

const pathOf = (env) => (env && (env.PATH || env.Path)) || "";

/** Sceglie il generatore CMake disponibile (Ninja se presente, altrimenti Makefiles) o null. */
function detectGenerator({ pathVar, platform = process.platform, exists = fs.existsSync }) {
  const f = (n) => findInPath(n, pathVar, platform, exists);
  if (f("ninja")) return "Ninja";
  if (platform === "win32") {
    if (f("mingw32-make")) return "MinGW Makefiles";
    if (f("nmake") && f("cl")) return "NMake Makefiles";
    return null;
  }
  return f("make") ? "Unix Makefiles" : null;
}

/** Riconosce le cause piu' comuni di un configure/build CMake fallito. */
function analyzeCMakeFailure(text, code) {
  const t = String(text || "");
  const mg = /unable to find a build program corresponding to "([^"]+)"/i.exec(t) || /CMake was unable to find a build program/i.exec(t);
  return {
    missingGenerator: mg ? (mg[1] || "Ninja") : /generator: ([^\n]+)\n\s*Does not match the generator used previously/i.test(t) ? null : null,
    generatorMismatch: /Does not match the generator used previously/i.test(t),
    noCompiler: /CMAKE_(C|CXX|ASM)_COMPILER not set|No CMAKE_(C|CXX)_COMPILER could be found|is not able to compile a simple test program|The C compiler .* is not a full path to an existing compiler/i.test(t),
    noBuildDir: /is not a directory/i.test(t),
    msbuild: /MSB\d{4}|Microsoft\.Cpp|\.targets|MSBuild|Visual Studio \d+ \d{4}|<CL Condition=/i.test(t),
    noCMake: code === -1 || /cmake: comando non trovato|is not recognized as an internal or external command|cmake: command not found/i.test(t),
  };
}

const HINTS = {
  win32: {
    cmake: "winget install Kitware.CMake",
    ninja: "winget install Ninja-build.Ninja",
    cc: "winget install BrechtSanders.WinLibs.POSIX.UCRT   (GCC, G++, GDB e make per Windows) — oppure Visual Studio Build Tools con C++",
    gdb: "incluso in WinLibs (vedi compilatore)",
    clangd: "winget install LLVM.LLVM",
    cppcheck: "winget install Cppcheck.Cppcheck",
    valgrind: "non disponibile su Windows",
  },
  linux: {
    cmake: "sudo apt install cmake", ninja: "sudo apt install ninja-build", cc: "sudo apt install build-essential", gdb: "sudo apt install gdb",
    clangd: "sudo apt install clangd", cppcheck: "sudo apt install cppcheck", valgrind: "sudo apt install valgrind",
  },
  darwin: { cmake: "brew install cmake", ninja: "brew install ninja", cc: "xcode-select --install", gdb: "brew install gdb (richiede firma del codice) — in alternativa lldb", clangd: "brew install llvm", cppcheck: "brew install cppcheck", valgrind: "non supportato su macOS recenti" },
};
const installHints = (platform) => HINTS[platform] || HINTS.linux;

/** env: ambiente dei processi figli; resolved: toolchain attiva (o null). Ritorna [{id,name,why,required,found,hint}] */
function checkTools({ env, platform = process.platform, resolved = null, exists = fs.existsSync }) {
  const P = pathOf(env);
  const f = (names) => { for (const n of names) { const p = findInPath(n, P, platform, exists); if (p) return p; } return null; };
  const hints = installHints(platform);
  const cc = resolved && resolved.cc ? resolved.cc : f(platform === "win32" ? ["gcc", "clang", "cl"] : ["gcc", "cc", "clang"]);
  const list = [
    { id: "cmake", name: "CMake", why: "configurazione e compilazione dei progetti", required: true, found: f(["cmake"]) },
    { id: "cc", name: "Compilatore C/C++", why: "compilare il codice (GCC, Clang o MSVC, oppure la toolchain attiva)", required: true, found: cc },
    { id: "ninja", name: "Ninja", why: "generatore di build veloce (in alternativa make)", required: false, found: f(["ninja"]) },
    { id: "make", name: "make", why: "generatore di ripiego se manca Ninja", required: false, found: f(platform === "win32" ? ["mingw32-make", "nmake"] : ["make"]) },
    { id: "gdb", name: "gdb", why: "debug del codice", required: false, found: resolved && resolved.gdb ? resolved.gdb : f(["gdb", "gdb-multiarch"]) },
    { id: "clangd", name: "clangd", why: "completamento e diagnostica C/C++", required: false, found: f(["clangd"]) },
    { id: "cppcheck", name: "cppcheck", why: "analisi statica", required: false, found: f(["cppcheck"]) },
    { id: "valgrind", name: "Valgrind", why: "analisi dinamica (solo Linux)", required: false, found: platform === "win32" || platform === "darwin" ? null : f(["valgrind"]), skip: platform !== "linux" },
  ];
  for (const t of list) t.hint = hints[t.id] || (t.id === "make" ? hints.cc : "");
  return list.filter((t) => !t.skip);
}

module.exports = { detectGenerator, analyzeCMakeFailure, installHints, checkTools, pathOf };
