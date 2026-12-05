const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const tools = require("../lib/tools");
const vitis = require("../lib/vitis");
const prog = require("../lib/programmers");
const bo = require("../lib/buildopts");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cannide-t-"));
const touch = (p, c = "") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); try { fs.chmodSync(p, 0o755); } catch (e) { /* ignorato */ } };

test("strumenti: rileva Vitis 2026.1 e gli eseguibili nei percorsi predefiniti", () => {
  const r = tmp();
  for (const v of ["2024.2", "2026.1"]) { touch(path.join(r, "Vitis", v, "settings64.sh")); touch(path.join(r, "Vitis", v, "bin", "xsdb")); touch(path.join(r, "Vitis", v, "bin", "program_flash")); touch(path.join(r, "Vitis", v, "bin", "bootgen")); }
  touch(path.join(r, "Vivado", "2026.1", "settings64.sh"));
  const vs = tools.detectVitis({ roots: [r], platform: "linux" });
  assert.deepEqual(vs.map((v) => v.product + v.version), ["Vitis2026.1", "Vivado2026.1", "Vitis2024.2"]);
  assert.ok(vs[0].settings.endsWith("settings64.sh"));
  assert.equal(tools.supportsImport2026(vs[0]), true);
  assert.equal(tools.supportsImport2026(vs[2]), false);
  const bin = tmp(); touch(path.join(bin, "gdb")); touch(path.join(bin, "cmake"));
  const t = tools.detectTools({ env: { PATH: bin }, platform: "linux", vitis: vs, extraDirs: vs.map((v) => v.bin) });
  const by = Object.fromEntries(t.map((x) => [x.id, x]));
  assert.equal(by.gdb.source, "PATH");
  assert.equal(by.program_flash.source, "installazione");
  assert.ok(by.program_flash.found.includes("2026.1"), "usa la versione piu' recente");
  assert.equal(by.openocd.found, null);
  const ov = tools.detectTools({ env: { PATH: bin }, platform: "linux", vitis: [], extraDirs: [], overrides: { openocd: path.join(bin, "gdb") } });
  assert.equal(ov.find((x) => x.id === "openocd").source, "override");
  assert.equal(tools.defaultsFromTools(t).xsdb.endsWith("xsdb"), true);
  assert.ok(tools.vitisRoots("win32", {}).some((x) => /Xilinx/.test(x)));
});

test("Vitis: importa un workspace Unified IDE (piattaforma + applicazione + ELF + launch)", () => {
  const ws = tmp();
  touch(path.join(ws, "_ide", "x"));
  touch(path.join(ws, "zcu102_plat", "vitis-comp.json"), JSON.stringify({ name: "zcu102_plat", type: "PLATFORM" }));
  touch(path.join(ws, "zcu102_plat", "export", "zcu102_plat", "zcu102_plat.xpfm"));
  touch(path.join(ws, "zcu102_plat", "hw", "design.xsa"));
  touch(path.join(ws, "zcu102_plat", "psu_cortexa53_0", "standalone_psu_cortexa53_0", "bsp", "bsp.yaml"));
  touch(path.join(ws, "hello", "vitis-comp.json"), `{ // commento\n "name": "hello", "type": "EMBEDDED_APPLICATION", "platform": "zcu102_plat", }`);
  touch(path.join(ws, "hello", "CMakeLists.txt"), "project(hello)");
  touch(path.join(ws, "hello", "src", "main.c"), "int main(){}");
  touch(path.join(ws, "hello", "src", "lscript.ld"));
  touch(path.join(ws, "hello", "src", "UserConfig.cmake"), "set(PROC psu_cortexa53_0)\nset(OS standalone)");
  touch(path.join(ws, "hello", "build", "CMakeCache.txt"));
  touch(path.join(ws, "hello", "build", "hello.elf"));
  touch(path.join(ws, "hello", "_ide", ".theia", "launch.json"), JSON.stringify({ configurations: [{ name: "Debug hello", type: "xilinx", program: "build/hello.elf" }] }));
  const r = vitis.scanWorkspace(ws);
  assert.equal(r.kind, "unified"); assert.equal(r.isWorkspace, true); assert.equal(r.components.length, 2);
  const app = r.components.find((c) => c.name === "hello"), pl = r.components.find((c) => c.name === "zcu102_plat");
  assert.equal(app.kind, "application"); assert.equal(pl.kind, "platform");
  assert.equal(app.processor, "psu_cortexa53"); assert.equal(app.os, "standalone");
  assert.equal(app.platform, pl);
  assert.ok(pl.xpfm.endsWith(".xpfm") && pl.xsa.endsWith("design.xsa"));
  assert.equal(app.sources.length, 2);
  assert.ok(app.elfs[0].endsWith("hello.elf"));
  assert.equal(app.launch.configurations[0].name, "Debug hello");
  const plan = vitis.planForComponent(app, { workspace: ws });
  assert.deepEqual(plan.build.args, ["--build", path.join(ws, "hello", "build")]);
  assert.match(plan.vitisScript, /client\.get_component\(name="hello"\)/);
  assert.equal(vitis.scanWorkspace(path.join(ws, "hello")).components.length, 1);
  assert.equal(vitis.scanWorkspace(tmp()).components.length, 0);
});

test("Vitis: importa un progetto classico (Eclipse) con makefile", () => {
  const ws = tmp();
  touch(path.join(ws, "app", ".project"), "<projectDescription><name>app_name</name></projectDescription>");
  touch(path.join(ws, "app", ".cproject"), "ps7_cortexa9_0");
  touch(path.join(ws, "app", "Debug", "makefile")); touch(path.join(ws, "app", "Debug", "app.elf")); touch(path.join(ws, "app", "src", "main.c"));
  const r = vitis.scanWorkspace(ws);
  assert.equal(r.kind, "classic");
  const c = r.components[0];
  assert.equal(c.name, "app_name"); assert.equal(c.kind, "application"); assert.equal(c.processor, "ps7_cortexa9");
  assert.deepEqual(vitis.planForComponent(c).build.args, ["-C", path.join(ws, "app", "Debug"), "-j"]);
});

test("programmatori: comandi, script XSDB, BIF e validazione", () => {
  let p = prog.buildProgram({ tool: "xilinx-fpga", family: "zynq7000", bitstream: "C:\\p\\d.bit", ps7init: "/p/ps7_init.tcl", host: "localhost", port: 3121 });
  assert.equal(p.cmd, "xsdb"); assert.match(p.files["program.tcl"], /fpga -file "C:\/p\/d\.bit"/); assert.match(p.files["program.tcl"], /ps7_init\n/);
  assert.throws(() => prog.buildProgram({ tool: "xilinx-fpga", bitstream: 'a"; exec rm' }), /non valido/);
  p = prog.buildProgram({ tool: "xilinx-run", family: "zynqmp", elf: "/p/a.elf" });
  assert.match(p.files["run.tcl"], /dow "\/p\/a\.elf"\ncon/);
  p = prog.buildProgram({ tool: "xilinx-flash", image: "BOOT.bin", flashType: "qspi-x4-single", fsbl: "fsbl.elf", offset: "0x0" });
  assert.deepEqual(p.args, ["-f", "BOOT.bin", "-offset", "0x0", "-flash_type", "qspi-x4-single", "-url", "tcp:localhost:3121", "-fsbl", "fsbl.elf", "-verify"]);
  assert.throws(() => prog.buildProgram({ tool: "xilinx-flash", image: "a", flashType: "boh" }), /flash/);
  p = prog.buildProgram({ tool: "xilinx-bootgen", arch: "zynqmp", fsbl: "fsbl.elf", pmufw: "pmufw.elf", bitstream: "d.bit", app: "a.elf", output: "BOOT.bin" });
  assert.match(p.files["boot.bif"], /\[bootloader, destination_cpu = a53-0\] fsbl\.elf\n  \[pmufw_image\] pmufw\.elf\n  \[destination_device = pl\] d\.bit/);
  assert.deepEqual(p.args.slice(0, 4), ["-image", "$DIR/boot.bif", "-arch", "zynqmp"]);
  assert.throws(() => prog.makeBif({ arch: "versal", fsbl: "x" }), /Versal/);
  p = prog.buildProgram({ tool: "openocd", configs: ["interface/stlink.cfg", "target/stm32f4x.cfg"], file: "/p/a.elf" });
  assert.deepEqual(p.args, ["-f", "interface/stlink.cfg", "-f", "target/stm32f4x.cfg", "-c", "program {/p/a.elf} verify reset exit"]);
  p = prog.buildProgram({ tool: "stm32cubeprogrammer", file: "a.hex" }); assert.deepEqual(p.args, ["-c", "port=SWD", "-w", "a.hex", "-v", "-rst"]);
  p = prog.buildProgram({ tool: "st-flash", file: "a.bin" }); assert.deepEqual(p.args, ["--reset", "write", "a.bin", "0x08000000"]);
  p = prog.buildProgram({ tool: "jlink", device: "STM32F407VG", file: "a.hex" }); assert.match(p.files["flash.jlink"], /loadfile a\.hex\nr\ng\nexit/);
  p = prog.buildProgram({ tool: "esptool", chip: "esp32", port: "/dev/ttyUSB0", file: "a.bin" }); assert.deepEqual(p.args.slice(0, 4), ["--chip", "esp32", "--port", "/dev/ttyUSB0"]);
  p = prog.buildProgram({ tool: "avrdude", part: "m328p", programmer: "arduino", port: "COM3", file: "a.hex" }); assert.ok(p.args.includes("flash:w:a.hex:i"));
  p = prog.buildProgram({ tool: "pyocd", target: "stm32f407vg", file: "a.elf" }); assert.deepEqual(p.args, ["flash", "-t", "stm32f407vg", "a.elf"]);
  p = prog.buildProgram({ tool: "nrfjprog", family: "NRF52", file: "a.hex" }); assert.deepEqual(p.args.slice(0, 2), ["--family", "NRF52"]);
  p = prog.buildProgram({ tool: "dfu-util", file: "a.bin" }); assert.deepEqual(p.args, ["-a", "0", "-s", "0x08000000:leave", "-D", "a.bin"]);
  assert.throws(() => prog.buildProgram({ tool: "x" }), /sconosciuto/);
  assert.throws(() => prog.buildProgram({ tool: "st-flash" }), /obbligatorio/);
  assert.ok(prog.TOOLS.every(([id]) => { try { prog.buildProgram({ tool: id }); } catch (e) { return !/sconosciuto/.test(e.message); } return true; }));
});

test("opzioni di build: argomenti CMake, validazione, default", () => {
  assert.equal(bo.isDefault({}), true);
  const a = bo.cmakeArgs({ buildType: "Debug", opt: "-Og", debug: "-g3", cStd: "11", cxxStd: "17", warnings: ["-Wall", "-Werror", "-Wbogus"], cflags: "-mcpu=cortex-m4", defines: ["-DFOO=1", "BAR"], includes: ["inc"], ldflags: "-nostartfiles", libs: ["m"], linkerScript: "C:\\l\\x.ld", mapFile: true, gcSections: true, lto: true, sanitizers: ["address", "undefined"] });
  assert.ok(a.includes("-DCMAKE_BUILD_TYPE=Debug"));
  const c = a.find((x) => x.startsWith("-DCMAKE_C_FLAGS="));
  assert.equal(c, "-DCMAKE_C_FLAGS=-Og -g3 -Wall -Werror -ffunction-sections -fdata-sections -flto -fsanitize=address,undefined -fno-omit-frame-pointer -DFOO=1 -DBAR -Iinc -mcpu=cortex-m4");
  assert.equal(a.find((x) => x.startsWith("-DCMAKE_EXE_LINKER_FLAGS=")), "-DCMAKE_EXE_LINKER_FLAGS=-Wl,--gc-sections -flto -Wl,-Map=output.map -fsanitize=address,undefined -TC:/l/x.ld -nostartfiles -lm");
  assert.ok(a.includes("-DCMAKE_C_STANDARD=11") && a.includes("-DCMAKE_CXX_STANDARD=17") && a.includes("-DCMAKE_INTERPROCEDURAL_OPTIMIZATION=ON"));
  assert.throws(() => bo.cmakeArgs({ defines: ["A B"] }), /definizione/);
  assert.throws(() => bo.cmakeArgs({ opt: "-O9" }), /ottimizzazione/);
  assert.throws(() => bo.cmakeArgs({ sanitizers: ["thread", "address"] }), /Thread/);
  assert.throws(() => bo.cmakeArgs({ extraCmake: ["rm -rf /"] }), /CMake/);
  assert.deepEqual(bo.cmakeArgs({}), ["-DCMAKE_EXPORT_COMPILE_COMMANDS=ON"]);
  assert.match(bo.describe({ buildType: "Release", lto: true }), /Release · LTO/);
});
