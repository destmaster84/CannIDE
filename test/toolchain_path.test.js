"use strict";
// Il compilatore cross non era risolvibile: il toolchain CMake usava solo $ENV{TOOLCHAIN_DIR} (mai impostata) e
// passava il nome nudo "arm-none-eabi-gcc", che CMake rifiuta con "is not a full path and was not found in the PATH".
// Su Windows serve anche l'estensione .exe, altrimenti "is not a full path to an existing compiler tool".
const test = require("node:test");
const assert = require("node:assert");
const fw = require("../lib/firmware");
const mcu = require("../lib/mcu");

test("toolchain.cmake: risolve il compilatore da TOOLCHAIN_DIR, dal PATH o dalle cartelle note", () => {
  const t = fw.toolchainFile(fw.TARGETS["cortex-m"], "-mcpu=cortex-m4", "C:\\TC\\bin");
  assert.match(t, /set\(ENV\{TOOLCHAIN_DIR\} "C:\/TC\/bin"\)/);
  assert.match(t, /find_program\(CANNIDE_TC_GCC NAMES \$\{TOOLCHAIN_PREFIX\}gcc/);
  assert.match(t, /message\(FATAL_ERROR "Compilatore/);
  assert.match(t, /set\(_exe "\.exe"\)/); // estensione su Windows
  assert.match(t, /set\(CMAKE_C_COMPILER   "\$\{_tc\}\$\{TOOLCHAIN_PREFIX\}gcc\$\{_exe\}"\)/);
  assert.match(t, /set\(CMAKE_ASM_COMPILER "\$\{_tc\}\$\{TOOLCHAIN_PREFIX\}gcc\$\{_exe\}"\)/);
  // senza cartella rilevata non deve inventare un percorso
  assert.ok(!/set\(ENV\{TOOLCHAIN_DIR\}/.test(fw.toolchainFile(fw.TARGETS["cortex-m"], "")));
});

test("CMakePresets: TOOLCHAIN_DIR nell'ambiente dei preset cross, non in quelli host", () => {
  const cross = JSON.parse(fw.generateProject({ name: "p", target: "cortex-m", toolchainDir: "C:\\TC\\bin" }).files["CMakePresets.json"]);
  for (const p of cross.configurePresets) assert.strictEqual(p.environment.TOOLCHAIN_DIR, "C:/TC/bin");
  const host = JSON.parse(fw.generateProject({ name: "p", target: "host-x64", toolchainDir: "C:\\TC\\bin" }).files["CMakePresets.json"]);
  for (const p of host.configurePresets) assert.strictEqual(p.environment, undefined);
  const none = JSON.parse(fw.generateProject({ name: "p", target: "cortex-m" }).files["CMakePresets.json"]);
  assert.strictEqual(none.configurePresets[0].environment, undefined);
});

test("toolchain PIC: XC_COMPILER, ricerca con .exe e messaggio chiaro se manca", () => {
  const t = mcu.picToolchain("xc8", "PIC16F877A", {});
  assert.match(t, /if\(DEFINED ENV\{XC_COMPILER\}\)/);
  assert.match(t, /find_program\(CANNIDE_XC NAMES xc8-cc\$\{_exe\}/);
  assert.match(t, /message\(FATAL_ERROR "Compilatore xc8-cc non trovato/);
  const withPath = mcu.picToolchain("xc32", "PIC32MX250F128B", { compilerPath: "C:\\XC32\\bin\\xc32-gcc.exe" });
  assert.match(withPath, /HINTS "C:\/XC32\/bin"/);
});
