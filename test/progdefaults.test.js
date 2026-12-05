"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { defaultProgram } = require("../lib/progdefaults");
const dbg = require("../lib/dbgdefaults");
const programmers = require("../lib/programmers");

const tools = { STM32_Programmer_CLI: "/o/cubeprog", ipecmd: "/o/ipecmd", xsdb: "/o/xsdb", mdb: "/o/mdb", "ST-LINK_gdbserver": "/o/gdbsrv" };

test("STM32: CubeProgrammer con l'ELF compilato", () => {
  const r = defaultProgram({ kind: "cmake", family: "arm-none-eabi", name: "app", buildDir: "/p/build/debug", buildFiles: ["app.elf", "app.map"], tools });
  assert.equal(r.tool, "stm32cubeprogrammer"); assert.equal(r.values.file, "/p/build/debug/app.elf"); assert.deepEqual(r.missing, []);
  assert.doesNotThrow(() => programmers.buildProgram({ tool: r.tool, ...r.values }));
});
test("STM32 senza CubeProgrammer né ELF: segnala cosa manca", () => {
  const r = defaultProgram({ kind: "cmake", family: "arm-none-eabi", name: "app", buildDir: "/b", buildFiles: [], tools: {} });
  assert.equal(r.missing.length, 2);
});
test("STM32CubeIDE importato: stesso percorso di STM32", () => {
  assert.equal(defaultProgram({ kind: "cubeide", family: "arm-none-eabi", name: "a", buildDir: "/b", buildFiles: ["a.elf"], tools }).tool, "stm32cubeprogrammer");
});
test("PIC: IPE con HEX, dispositivo e programmatore dal progetto", () => {
  for (const fam of ["xc8", "xc16", "xc32", "xc-dsc"]) {
    const r = defaultProgram({ kind: "cmake", family: fam, name: "fw", device: "PIC16F877A", programmer: "PPK5", buildDir: "/b", buildFiles: ["fw.hex", "fw.elf"], tools });
    assert.equal(r.tool, "mplab-ipe"); assert.equal(r.values.file, "/b/fw.hex"); assert.equal(r.values.ipeTool, "PPK5"); assert.deepEqual(r.missing, []);
    assert.doesNotThrow(() => programmers.buildProgram({ tool: r.tool, ...r.values }));
  }
});
test("PIC senza ipecmd ma con pymcuprog: ripiega su pymcuprog", () => {
  const r = defaultProgram({ kind: "cmake", family: "xc8", name: "fw", device: "PIC16F15244", buildDir: "/b", buildFiles: ["fw.hex"], tools: { pymcuprog: "/x" } });
  assert.equal(r.tool, "pymcuprog"); assert.equal(r.values.device, "pic16f15244");
});
test("PIC senza HEX né dispositivo: due avvisi", () => {
  const r = defaultProgram({ kind: "mplabx", family: "xc8", name: "fw", buildDir: "/b", buildFiles: [], tools });
  assert.equal(r.missing.length, 2);
});
test("Vitis/Zynq: XSDB con l'ELF e la famiglia giusta", () => {
  const a = defaultProgram({ kind: "vitis", family: "aarch64-none-elf", name: "a", buildDir: "/b", buildFiles: ["a.elf"], tools });
  assert.equal(a.tool, "xilinx-run"); assert.equal(a.values.family, "zynqmp"); assert.equal(a.values.core, "*A53*#0");
  const r5 = defaultProgram({ kind: "vitis", family: "armr5-none-eabi", name: "a", buildDir: "/b", buildFiles: ["a.elf"], tools });
  assert.equal(r5.values.core, "*R5*#0");
  const z7 = defaultProgram({ kind: "vitis", family: "arm-none-eabi", name: "a", buildDir: "/b", buildFiles: ["a.elf"], tools });
  assert.equal(z7.values.family, "zynq7000");
  const mb = defaultProgram({ kind: "vitis", family: "microblaze", name: "a", buildDir: "/b", buildFiles: ["a.elf"], tools });
  assert.equal(mb.values.family, "microblaze");
  for (const r of [a, r5, z7, mb]) assert.doesNotThrow(() => programmers.buildProgram({ tool: r.tool, ...r.values, exe: {} }));
});
test("host e Yocto: niente da programmare", () => {
  assert.equal(defaultProgram({ kind: "cmake", family: "host", name: "a", tools }).applicable, false);
  assert.equal(defaultProgram({ kind: "yocto", family: "yocto", name: "a", tools }).applicable, false);
});
test("debug e programmazione scelgono lo stesso ELF/HEX", () => {
  const files = ["fw.elf", "fw.hex"];
  const d = dbg.defaultConfig({ family: "xc8", name: "fw", device: "PIC16F877A", programmer: "PPK4", buildDir: "/b", buildFiles: files, tools });
  assert.deepEqual(d.missing, []);
  assert.equal(defaultProgram({ kind: "cmake", family: "xc8", name: "fw", device: "PIC16F877A", programmer: "PPK4", buildDir: "/b", buildFiles: files, tools }).values.file, "/b/fw.hex");
});
