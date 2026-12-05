"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { pickGdb, sameRoot } = require("../lib/project");
const probes = require("../lib/probes");

test("sameRoot: case, separatori e barra finale non contano", () => {
  assert.ok(sameRoot("C:/Proj/FW2623", "c:\\proj\\fw2623\\"));
  assert.ok(!sameRoot("C:/proj/a", "C:/proj/b"));
  assert.ok(!sameRoot("", "C:/proj/a"));
});

test("pickGdb: un progetto Vitis non eredita il gdb di STM32 e usa quello AMD", () => {
  const tcRoot = "C:/myFiles/projects/firmware/FW2623";
  const tcGdb = "C:/ST/STM32CubeIDE_2.2.0/.../arm-none-eabi-gdb.exe";
  const amdGdb = "C:/AMDDesignTools/2026.2/Vitis/gnu/aarch32/nt/gcc-arm-none-eabi/bin/arm-none-eabi-gdb.exe";
  // progetto diverso da quello della toolchain attiva: si usa il gdb nativo AMD, non "gdb"
  assert.strictEqual(pickGdb({ root: "C:/myFiles/projects/vitis/ws1", tcRoot, tcGdb, family: "aarch64-none-elf", amdGdb }), amdGdb);
  // stessa cartella: vale la toolchain attiva
  assert.strictEqual(pickGdb({ root: "c:/myfiles/projects/firmware/fw2623/", tcRoot, tcGdb, family: "arm-none-eabi", amdGdb }), tcGdb);
  // gdb scritto nella configurazione: ha la precedenza
  assert.strictEqual(pickGdb({ config: { gdbPath: "D:/mio/gdb.exe" }, root: "x", tcRoot, tcGdb, family: "arm-none-eabi" }), "D:/mio/gdb.exe");
  // STM32 senza toolchain attiva: gdb di CubeIDE
  assert.strictEqual(pickGdb({ root: "C:/p", tcRoot: "", family: "arm-none-eabi", stGdb: "C:/ST/gdb.exe" }), "C:/ST/gdb.exe");
  // nessuna informazione: ripiego dichiarato
  assert.strictEqual(pickGdb({ root: "C:/p", family: "host" }), "gdb");
});

test("probes: per cortex-m il default e' il server nativo ST-LINK, non OpenOCD", () => {
  assert.strictEqual(probes.DEFAULT_FOR_TARGET["cortex-m"], "stlink-gdbserver");
  assert.strictEqual(probes.byId("stlink-gdbserver").group, "Server del produttore");
  assert.strictEqual(probes.byId("mdb").group, "Microchip MDB");
});

test("cubeide: la configurazione di debug usa ST-LINK GDB server salvo richiesta esplicita di OpenOCD", () => {
  const cube = require("../lib/cubeide");
  const p = { dir: "C:/p", name: "fw", launches: [] };
  const gen = { presets: ["debug"], elf: "fw.elf", gdb: "arm-none-eabi-gdb", openocdTarget: "target/stm32f7x.cfg" };
  const def = cube.debugConfigFor(p, gen, { platform: "win32" });
  assert.strictEqual(def.type, "server");
  assert.match(String(def.server.path), /ST-LINK_gdbserver/i);
  const ocd = cube.debugConfigFor(p, gen, { platform: "win32", server: "openocd" });
  assert.strictEqual(ocd.type, "openocd");
});
