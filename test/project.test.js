"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const p = require("../lib/project");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));

test("normalizeProject: campi noti e valori predefiniti", () => {
  const d = p.normalizeProject({ kind: "mplabx", family: "xc8", toolchain: "xc8", device: "PIC16F877A", build: { opt: "-Os" }, notes: ["a", 3] });
  assert.equal(d.version, 1); assert.equal(d.kind, "mplabx"); assert.equal(d.family, "xc8"); assert.equal(d.toolchain, "xc8");
  assert.equal(d.device, "PIC16F877A"); assert.deepEqual(d.build, { opt: "-Os" }); assert.deepEqual(d.notes, ["a"]);
  const bad = p.normalizeProject({ kind: "boh", family: "boh" });
  assert.equal(bad.kind, "unknown"); assert.equal(bad.family, ""); assert.equal(bad.toolchain, "");
});

test("detectKind: riconosce MPLAB X, CubeIDE, Vitis, Yocto, CMake e Make", () => {
  const k = (files) => p.detectKind("/r", { exists: (f) => files.includes(f.replace(/\\/g, "/")) });
  assert.equal(k(["/r/nbproject/configurations.xml"]), "mplabx");
  assert.equal(k(["/r/.cproject"]), "cubeide");
  assert.equal(k(["/r/vitis-comp.json"]), "vitis");
  assert.equal(k(["/r/conf/layer.conf"]), "yocto");
  assert.equal(k(["/r/CMakeLists.txt"]), "cmake");
  assert.equal(k(["/r/Makefile"]), "make");
  assert.equal(k([]), "unknown");
});

test("familyForKind: famiglia attesa per tipo e dispositivo", () => {
  assert.equal(p.familyForKind("mplabx", { device: "PIC16F877A" }), "xc8");
  assert.equal(p.familyForKind("mplabx", { device: "dsPIC33FJ128MC802" }), "xc16");
  assert.equal(p.familyForKind("mplabx", { device: "PIC32MX250F128B" }), "xc32");
  assert.equal(p.familyForKind("mplabx", { compiler: "xc16" }), "xc16");
  assert.equal(p.familyForKind("cubeide"), "arm-none-eabi");
  assert.equal(p.familyForKind("vitis", { target: "cortex-r5" }), "armr5-none-eabi");
  assert.equal(p.familyForKind("vitis"), "aarch64-none-elf");
  assert.equal(p.familyForKind("cmake"), "host");
  assert.equal(p.familyForKind("unknown"), "");
});

test("pickToolchain: esplicita, per famiglia, per prefisso, altrimenti sistema", () => {
  const profiles = [{ name: "vitis-2024", prefix: "aarch64-none-elf-", family: "aarch64-none-elf" }, { name: "xc8-v2", prefix: "xc8-", family: "xc8" }, { name: "host-gcc", prefix: "" }];
  assert.equal(p.pickToolchain({ toolchain: "xc8-v2", family: "xc8" }, profiles), "xc8-v2");
  assert.equal(p.pickToolchain({ family: "aarch64-none-elf" }, profiles), "vitis-2024");
  assert.equal(p.pickToolchain({ family: "xc8" }, profiles), "xc8-v2");
  assert.equal(p.pickToolchain({ family: "host" }, profiles), "");
  assert.equal(p.pickToolchain({ family: "xc8" }, []), "");
  assert.equal(p.pickToolchain({ toolchain: "assente", family: "xc8" }, profiles), "xc8-v2");
});

test("optionSchema: campi per famiglia e nessun campo estraneo", () => {
  const keys = (f) => p.optionSchema(f).groups.flatMap((g) => g.fields.map((x) => x.key));
  assert.ok(keys("xc8").includes("linkerScript")); assert.ok(!keys("xc8").includes("lto"));
  assert.ok(keys("arm-none-eabi").includes("floatAbi")); assert.ok(keys("arm-none-eabi").includes("gcSections"));
  assert.ok(!keys("aarch64-none-elf").includes("floatAbi"));
  assert.ok(keys("host").includes("sanitizers") === false); assert.ok(keys("host").includes("lto"));
  assert.ok(keys("yocto").includes("machine"));
  assert.equal(p.optionSchema("boh").family, "boh");
});

test("flagsFor: flag nella sintassi della famiglia", () => {
  const a = p.flagsFor("arm-none-eabi", { opt: "-O2", debug: "-g3", thumb: true, floatAbi: "hard", fpu: "fpv4-sp-d16", defines: "USE_HAL_DRIVER STM32F407xx", includes: "Core/Inc", gcSections: true, linkerScript: "linker.ld", mapFile: true });
  assert.match(a.cflags, /-O2/); assert.match(a.cflags, /-g3/); assert.match(a.cflags, /-mthumb/); assert.match(a.cflags, /-mfloat-abi=hard/);
  assert.match(a.cflags, /-mfpu=fpv4-sp-d16/); assert.match(a.cflags, /-DUSE_HAL_DRIVER/); assert.match(a.cflags, /-ICore\/Inc/);
  assert.match(a.ldflags, /--gc-sections/); assert.match(a.ldflags, /-Tlinker\.ld/); assert.match(a.ldflags, /-Map=output\.map/);
  const x = p.flagsFor("xc8", { opt: "-Os", warnings: ["-Wall", "-Wbogus"], defines: "-DFCY=4000000", libs: "m" });
  assert.equal(x.cflags, "-Os -Wall -DFCY=4000000");
  assert.equal(x.ldflags, "-lm");
  assert.equal(p.flagsFor("host", {}).cflags, "");
});

test("readProject/writeProject: round-trip su disco e file assente", () => {
  const d = tmp();
  assert.equal(p.readProject(d), null);
  const f = p.writeProject(d, { kind: "cmake", family: "host", toolchain: "host-gcc" });
  assert.ok(fs.existsSync(f));
  const back = p.readProject(d);
  assert.equal(back.kind, "cmake"); assert.equal(back.toolchain, "host-gcc"); assert.equal(back.version, 1);
  fs.writeFileSync(f, "{ non json");
  assert.equal(p.readProject(d), null);
  fs.rmSync(d, { recursive: true, force: true });
});

test("describeOptions: riepilogo leggibile", () => {
  assert.equal(p.describeOptions({}), "predefinite");
  assert.equal(p.describeOptions({ opt: "-O2", gcSections: true, warnings: ["-Wall"] }), "-O2 · -Wall · gc-sections");
});
