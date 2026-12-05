"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const cube = require("../lib/cubeide");
const probes = require("../lib/probes");

const have = (n) => { try { return cp.spawnSync(n, ["--version"]).status === 0; } catch (e) { return false; } };
const FIX = path.join(__dirname, "fixtures", "cube", "f407");
const proj = () => cube.scan(FIX).projects[0];

test("parseXml: attributi, entita', self-closing", () => {
  const x = cube.parseXml('<?xml version="1.0"?><a x="1&amp;2"><!-- c --><b y=\'z\'/><c>t&lt;</c></a>');
  assert.equal(x.tag, "a"); assert.equal(x.attrs.x, "1&2");
  assert.equal(x.children[0].attrs.y, "z"); assert.equal(x.children[1].text, "t<");
});

test("scan: progetto, configurazioni e opzioni", () => {
  const r = cube.scan(FIX);
  assert.ok(r.ok, r.error);
  const p = r.projects[0];
  assert.equal(p.name, "blinky");
  assert.deepEqual(p.configs.map((c) => c.name), ["Debug", "Release"]);
  const d = p.configs[0], rel = p.configs[1];
  assert.equal(d.cpu, "cortex-m4"); assert.equal(d.fpu, "fpv4-sp-d16"); assert.equal(d.floatAbi, "hard");
  assert.deepEqual(d.defines, ["DEBUG", "USE_HAL_DRIVER", "STM32F407xx"]);
  assert.deepEqual(d.includes, ["Core/Inc", "Drivers/STM32F4xx_HAL_Driver/Inc", "Drivers/CMSIS/Include"]);
  assert.equal(d.script, "STM32F407VGTX_FLASH.ld");
  assert.equal(d.cOpt, "-O0"); assert.equal(d.cDbg, "-g3"); assert.equal(rel.cOpt, "-Os"); assert.equal(rel.cDbg, "");
  assert.ok(p.warnings.some((w) => /OtherProject/.test(w)), "percorso di un altro progetto segnalato");
});

test(".ioc e .launch", () => {
  const p = proj();
  assert.equal(p.ioc.userName, "STM32F407VGTx"); assert.equal(p.ioc.package, "LQFP100");
  assert.ok(p.ioc.peripherals.includes("USART2") && !p.ioc.peripherals.includes("NVIC"));
  const l = p.launches[0];
  assert.equal(l.iface, "SWD"); assert.equal(l.port, "61234"); assert.equal(l.svd, "STM32F407.svd"); assert.ok(l.isStlink);
});

test("toProjectRel / resolveLink / splitArgs / openocdTarget", () => {
  assert.deepEqual(cube.toProjectRel("../Core/Inc", "p"), { rel: "Core/Inc" });
  assert.deepEqual(cube.toProjectRel('"${workspace_loc:/${ProjName}/Core/Inc}"', "p"), { rel: "Core/Inc" });
  assert.deepEqual(cube.toProjectRel("${ProjDirPath}/Inc", "p"), { rel: "Inc" });
  assert.ok(cube.toProjectRel("${workspace_loc:/Other/Inc}", "p").unresolved);
  assert.equal(cube.resolveLink("PARENT-1-PROJECT_LOC/lib", "/a/b"), path.join("/a", "lib"));
  assert.deepEqual(cube.splitArgs('-a "b c" -d'), ["-a", "b c", "-d"]);
  assert.equal(cube.openocdTarget("STM32F407VGTx"), "target/stm32f4x.cfg");
  assert.equal(cube.openocdTarget("STM32L053C8"), "target/stm32l0.cfg");
  assert.equal(cube.openocdTarget("STM32H743ZI"), "target/stm32h7x.cfg");
  assert.equal(cube.openocdTarget("foo"), null);
});

test("generate: sorgenti, esclusioni per configurazione, risorse collegate", () => {
  const g = cube.generate(proj());
  const t = g.files["CMakeLists.txt"];
  assert.match(t, /"Core\/Src\/main\.c"/);
  assert.match(t, /startup_stm32f407vgtx\.s/);
  assert.match(t, /"\.\.\/shared_lib\/shared\.c"/, "risorsa collegata");
  assert.doesNotMatch(t, /unused\.c/, "escluso in tutte le configurazioni");
  assert.match(t, /if\(CMAKE_BUILD_TYPE STREQUAL "Debug"\)[\s\S]*debug_only\.c/, "escluso solo in Release");
  assert.doesNotMatch(t, /fcyclomatic/);
  assert.match(t, /-fstack-usage/);
  assert.match(g.files["cmake/toolchain.cmake"], /-mcpu=cortex-m4 -mthumb -mfloat-abi=hard -mfpu=fpv4-sp-d16/);
  assert.deepEqual(g.presets, ["debug", "release"]);
  assert.equal(JSON.parse(g.files["CMakePresets.json"]).configurePresets[1].cacheVariables.CMAKE_BUILD_TYPE, "Release");
});

test("generate: il CMake generato configura davvero (toolchain host di prova)", { skip: !(have("cmake") && have("gcc") && have("ninja")) && "serve cmake, gcc e ninja" }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cube-"));
  const dst = path.join(tmp, "blinky");
  fs.cpSync(FIX, dst, { recursive: true });
  fs.mkdirSync(path.join(tmp, "shared_lib")); fs.copyFileSync(path.join(FIX, "..", "shared_lib", "shared.c"), path.join(tmp, "shared_lib", "shared.c"));
  fs.writeFileSync(path.join(dst, "CMakeLists.txt"), cube.generate(proj()).files["CMakeLists.txt"]);
  fs.writeFileSync(path.join(tmp, "tc.cmake"), "set(CMAKE_C_COMPILER gcc)\nset(CMAKE_CXX_COMPILER g++)\nset(CMAKE_ASM_COMPILER gcc)\nset(CMAKE_SIZE size)\nset(CMAKE_OBJCOPY objcopy)\n");
  for (const cfg of ["Debug", "Release"]) {
    const r = cp.spawnSync("cmake", ["-S", dst, "-B", path.join(tmp, "b" + cfg), "-G", "Ninja", "-DCMAKE_BUILD_TYPE=" + cfg, "-DCMAKE_TOOLCHAIN_FILE=" + path.join(tmp, "tc.cmake")], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const db = JSON.parse(fs.readFileSync(path.join(tmp, "b" + cfg, "compile_commands.json"), "utf8"));
    const main = db.find((e) => /main\.c$/.test(e.file)).command;
    assert.match(main, /-DUSE_HAL_DRIVER/); assert.match(main, /-I.*Core\/Inc/);
    if (cfg === "Debug") { assert.match(main, /-DDEBUG/); assert.match(main, /-O0/); assert.ok(db.some((e) => /debug_only\.c$/.test(e.file))); }
    else { assert.doesNotMatch(main, /-DNDEBUG/); assert.match(main, /-Os/); assert.ok(!db.some((e) => /debug_only\.c$/.test(e.file))); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("debugConfigFor: OpenOCD e ST-LINK GDB server", () => {
  const p = proj(), g = cube.generate(p);
  const a = cube.debugConfigFor(p, g, { server: "openocd" });
  assert.equal(a.type, "openocd"); assert.deepEqual(a.openocd.configs, ["interface/stlink.cfg", "target/stm32f4x.cfg"]);
  assert.ok(/build[\\/]debug[\\/]blinky\.elf$/.test(a.program)); assert.equal(a.gdb, "arm-none-eabi-gdb");
  const b = cube.debugConfigFor(p, g, { server: "stlink-gdbserver", cube: "/x/bin", platform: "linux" });
  assert.equal(b.type, "server"); assert.equal(b.server.port, 61234); assert.deepEqual(b.server.args.slice(0, 5), ["-p", "61234", "-l", "1", "-d"]);
  assert.ok(b.server.args.includes("-cp"));
  assert.ok(probes.byId("stlink-gdbserver"));
});

test("scan: cartella senza progetto e progetto non STM32", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cube-"));
  assert.ok(cube.scan(tmp).error);
  fs.writeFileSync(path.join(tmp, ".cproject"), "<cproject><x/></cproject>");
  assert.match(cube.scan(tmp).error, /STM32CubeIDE/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("detectCubeIde: struttura plugin simulata", () => {
  const files = new Set(["/opt/st/stm32cubeide_1.16.0", "/opt/st/stm32cubeide_1.16.0/plugins", "/opt/st/stm32cubeide_1.16.0/plugins/com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.13.3.rel1.linux64_1.0.0/tools/bin", "/opt/st/stm32cubeide_1.16.0/plugins/com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.13.3.rel1.linux64_1.0.0/tools/bin/arm-none-eabi-gcc"]);
  const dirs = { "/opt/st": ["stm32cubeide_1.16.0"], "/opt/st/stm32cubeide_1.16.0/plugins": ["com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.13.3.rel1.linux64_1.0.0"] };
  const r = cube.detectCubeIde({ platform: "linux", env: { HOME: "/h" }, exists: (p) => files.has(p), readdir: (d) => { if (dirs[d]) return dirs[d]; throw new Error("ENOENT"); } });
  assert.equal(r.length, 1); assert.match(r[0].gccBin, /tools[\\/]bin$/); assert.equal(r[0].gdbServer, null);
});
