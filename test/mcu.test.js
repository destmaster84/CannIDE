const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const M = require("../lib/mcu");
const tools = require("../lib/tools");
const fw = require("../lib/firmware");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "mcu-"));
const write = (root, rel, c) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };

test("catalogo STM32: ogni voce ha un core noto, memorie e target OpenOCD", () => {
  for (const d of M.STM32) {
    assert.ok(fw.CORES[d.core], d.mcu + ": core " + d.core);
    assert.ok(d.flashKB > 0 && d.ramKB > 0, d.mcu);
    assert.match(d.openocd, /^target\/stm32[a-z0-9]+\.cfg$/);
    assert.match(d.ramOrigin, /^0x[0-9a-f]+$/i);
  }
  assert.equal(new Set(M.STM32.map((d) => d.mcu)).size, M.STM32.length);
});
test("stm32Info: dispositivo noto, famiglia sconosciuta nel catalogo, nome non valido", () => {
  assert.deepEqual([M.stm32Info("stm32f407vg").flashKB, M.stm32Info("STM32F407VG").core], [1024, "cortex-m4"]);
  const g = M.stm32Info("STM32G491RE"); assert.equal(g.known, false); assert.equal(g.core, "cortex-m4"); assert.equal(g.openocd, "target/stm32g4x.cfg");
  assert.equal(M.stm32Info("ATMEGA328"), null);
  assert.equal(M.stm32Info("STM32H743ZI").ramOrigin, "0x24000000");
});
test("un progetto STM32 generato dal catalogo ha le opzioni del core giuste", () => {
  for (const mcu of ["STM32G071RB", "STM32L552ZE", "STM32F746ZG", "STM32F103C8"]) {
    const i = M.stm32Info(mcu);
    const p = fw.generateProject({ name: "app", target: "cortex-m", core: i.core, flashKB: i.flashKB, ramKB: i.ramKB, ramOrigin: i.ramOrigin });
    assert.match(p.files["cmake/toolchain.cmake"], new RegExp("-mcpu=" + (i.core.startsWith("cortex-m7") ? "cortex-m7" : i.core) + " "));
    assert.match(p.files["linker.ld"], new RegExp(`LENGTH = ${i.flashKB}K`));
  }
  assert.match(fw.generateProject({ name: "a", target: "cortex-m", core: "cortex-m33" }).files["cmake/toolchain.cmake"], /fpv5-sp-d16/);
});

test("progetto PIC: file generati per ogni compilatore e validazione dei nomi", () => {
  for (const [compiler, device] of [["xc8", "PIC16F877A"], ["xc16", "dsPIC33FJ128MC802"], ["xc32", "PIC32MX250F128B"]]) {
    const p = M.generatePicProject({ name: "demo", compiler, device, clock: 8000000, tool: "PPK4" });
    assert.match(p.files["cmake/toolchain.cmake"], new RegExp(compiler === "xc32" ? "-mprocessor=32MX250F128B" : "-mcpu=" + M.mcpuName(device)));
    assert.match(p.files["CMakeLists.txt"], /add_executable\(demo/);
    assert.deepEqual(JSON.parse(p.files["cannide-pic.json"]).device, device);
    assert.match(p.files["src/main.c"], /#include <xc.h>/);
  }
  assert.match(M.generatePicProject({ name: "d", compiler: "xc8", device: "PIC16F877A", clock: 8000000 }).files["CMakeLists.txt"], /_XTAL_FREQ=8000000/);
  assert.match(M.generatePicProject({ name: "d", compiler: "xc32", device: "PIC32MX250F128B" }).files["CMakeLists.txt"], /xc32-bin2hex/);
  assert.throws(() => M.generatePicProject({ name: "1x", compiler: "xc8", device: "PIC16F877A" }), /nome/);
  assert.throws(() => M.generatePicProject({ name: "x", compiler: "gcc", device: "PIC16F877A" }), /compilatore/);
  assert.throws(() => M.generatePicProject({ name: "x", compiler: "xc8", device: "PIC16F877A; rm -rf" }), /dispositivo/);
});
test("catalogo PIC: ogni dispositivo e' valido per il proprio compilatore", () => {
  for (const d of M.PIC_DEVICES) { assert.ok(M.PIC_COMPILERS[d.compiler]); assert.doesNotThrow(() => M.generatePicProject({ name: "t", compiler: d.compiler, device: d.device })); }
});

const CONFIGS = `<?xml version="1.0" encoding="UTF-8"?>
<configurationDescriptor version="65">
  <logicalFolder name="root" displayName="root" projectFiles="true">
    <logicalFolder name="HeaderFiles" displayName="Header Files" projectFiles="true"><itemPath>inc/board.h</itemPath></logicalFolder>
    <logicalFolder name="SourceFiles" displayName="Source Files" projectFiles="true"><itemPath>main.c</itemPath><itemPath>src/uart.c</itemPath><itemPath>start.s</itemPath></logicalFolder>
    <logicalFolder name="ExternalFiles" displayName="Important Files" projectFiles="false"><itemPath>Makefile</itemPath></logicalFolder>
  </logicalFolder>
  <projectmakefile>Makefile</projectmakefile>
  <confs>
    <conf name="default" type="2">
      <toolsSet>
        <developmentServer>localhost</developmentServer>
        <targetDevice>PIC16F877A</targetDevice>
        <targetHeader></targetHeader>
        <platformTool>PICkit4PlatformTool</platformTool>
        <languageToolchain>XC8</languageToolchain>
        <languageToolchainVersion>2.46</languageToolchainVersion>
        <platform>3</platform>
      </toolsSet>
      <packs><pack name="PIC16Fxxx_DFP" vendor="Microchip" version="1.3.42"/></packs>
      <XC8-config-global>
        <property key="define-macros" value="FOO=1;BAR"/>
        <property key="extra-include-directories" value="inc;../common"/>
        <property key="optimization-level" value="-O2"/>
      </XC8-config-global>
    </conf>
    <conf name="release" type="2"><toolsSet><targetDevice>PIC16F877A</targetDevice><platformTool>Simulator</platformTool><languageToolchain>XC8</languageToolchain><languageToolchainVersion>2.46</languageToolchainVersion></toolsSet></conf>
  </confs>
</configurationDescriptor>`;
const PROJECT_XML = `<?xml version="1.0" encoding="UTF-8"?><project xmlns="http://www.netbeans.org/ns/project/1"><type>com.microchip.mplab.nbide.embedded.makeproject</type><configuration><data xmlns="http://www.netbeans.org/ns/make-project/1"><name>Blinker</name></data></configuration></project>`;
function mplabProject() {
  const root = tmp(); const d = path.join(root, "Blinker.X");
  write(d, "nbproject/configurations.xml", CONFIGS); write(d, "nbproject/project.xml", PROJECT_XML); write(d, "Makefile", "# mplab\n"); write(d, "main.c", "int main(void){return 0;}\n"); write(d, "src/uart.c", "\n"); write(d, "inc/board.h", "\n");
  return { root, d };
}
test("importazione MPLAB X: legge dispositivo, compilatore, programmatore, sorgenti, macro e include", () => {
  const { root, d } = mplabProject();
  const r = M.scanMplab(root); assert.equal(r.projects.length, 1);
  const p = r.projects[0];
  assert.equal(p.name, "Blinker"); assert.deepEqual(p.sources, ["main.c", "src/uart.c"]); assert.deepEqual(p.headers, ["inc/board.h"]);
  assert.equal(p.confs.length, 2);
  const c = p.confs[0]; assert.equal(c.device, "PIC16F877A"); assert.equal(c.compiler, "xc8"); assert.equal(c.compilerVersion, "2.46"); assert.equal(c.toolLabel, "PICkit 4");
  assert.deepEqual(c.defines, ["FOO=1", "BAR"]); assert.deepEqual(c.includes, ["inc", "../common"]); assert.equal(c.optimize, "-O2");
  assert.ok(p.warnings.some((w) => /start\.s/.test(w)));
  const g = M.generateFromMplab(p, {});
  assert.match(g.files["CMakeLists.txt"], /add_executable\(Blinker/); assert.match(g.files["CMakeLists.txt"], /"src\/uart\.c"/); assert.match(g.files["CMakeLists.txt"], /FOO=1/); assert.match(g.files["CMakeLists.txt"], /"\.\.\/common"/); assert.match(g.files["CMakeLists.txt"], /-O2/);
  assert.equal(JSON.parse(g.files["cannide-pic.json"]).tool, "PICkit4PlatformTool");
  assert.ok(fs.existsSync(path.join(d, "nbproject", "configurations.xml")), "l'originale non va toccato");
});
test("importazione MPLAB X: compilatore sconosciuto e dispositivo non valido", () => {
  const { d } = mplabProject();
  const p = M.parseMplabProject(d);
  assert.throws(() => M.generateFromMplab({ ...p, confs: [{ ...p.confs[0], compiler: null, compilerRaw: "HI-TECH" }] }), /non riconosciuto/);
  assert.throws(() => M.generateFromMplab(p, { device: "x y" }), /dispositivo/);
  assert.equal(M.parseMplabProject(tmp()), null);
});
test("ipecmdArgs e validazioni", () => {
  assert.deepEqual(M.ipecmdArgs({ device: "PIC16F877A", tool: "PPK4", hex: "a.hex" }), ["-PPIC16F877A", "-TPPK4", "-Fa.hex", "-E", "-M", "-Y", "-OL"]);
  assert.throws(() => M.ipecmdArgs({ device: "PIC16F877A", tool: "ppk 4", hex: "a.hex" }), /programmatore/);
  assert.throws(() => M.ipecmdArgs({ device: "PIC16F877A", tool: "PPK4", hex: "a\nb" }), /HEX/);
});
test("programmazione PIC: ipecmd e pymcuprog tramite buildProgram", () => {
  const prog = require("../lib/programmers");
  const a = prog.buildProgram({ tool: "mplab-ipe", device: "PIC16F877A", ipeTool: "PPK4", file: "/tmp/a.hex", exe: { ipecmd: "/opt/ipecmd.sh" } });
  assert.equal(a.cmd, "/opt/ipecmd.sh"); assert.ok(a.args.includes("-TPPK4")); assert.ok(a.args.includes("-F/tmp/a.hex"));
  const b = prog.buildProgram({ tool: "pymcuprog", device: "pic16f15244", pyTool: "pickit4", file: "/tmp/a.hex" });
  assert.deepEqual(b.args, ["write", "-d", "pic16f15244", "-t", "pickit4", "-f", "/tmp/a.hex", "--erase", "--verify"]);
  assert.throws(() => prog.buildProgram({ tool: "pymcuprog", device: "x;y", pyTool: "pickit4", file: "a" }), /dispositivo/);
});

test("rilevamento: compilatori XC, MPLAB X, CubeIDE/CubeCLT su un file system simulato", () => {
  const PL = "/opt/st/stm32cubeide_1.15.0/plugins/com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.linux64_1.0.200";
  const files = ["/opt/microchip/xc8/v2.46/bin/xc8-cc", "/opt/microchip/xc32/v4.35/bin/xc32-gcc", "/opt/microchip/mplabx/v6.20/mplab_platform/mplab_ipe/ipecmd.sh", "/opt/microchip/mplabx/v6.20/mplab_platform/bin/mdb.sh", PL + "/tools/bin/arm-none-eabi-gcc", "/opt/st/stm32cubeclt_1.16.0/STLink-gdb-server/bin/ST-LINK_gdbserver"];
  const ls = { "/opt": ["microchip", "st"], "/opt/microchip": ["xc8", "xc32", "mplabx"], "/opt/microchip/xc8": ["v2.46"], "/opt/microchip/xc32": ["v4.35"], "/opt/microchip/mplabx": ["v6.20"], "/opt/st": ["stm32cubeide_1.15.0", "stm32cubeclt_1.16.0"], "/opt/st/stm32cubeide_1.15.0": ["plugins"], "/opt/st/stm32cubeide_1.15.0/plugins": [PL.split("/").pop()] };
  const all = new Set(files); for (const f of files) { let d = f; while ((d = d.slice(0, d.lastIndexOf("/")))) all.add(d); } for (const k of Object.keys(ls)) all.add(k);
  const r = tools.detectTools({ env: { HOME: "/home/u", PATH: "" }, platform: "linux", exists: (p) => all.has(p), readdir: (d) => { if (ls[d]) return ls[d]; throw new Error("x"); }, vitis: [] });
  const f = (id) => r.find((x) => x.id === id);
  for (const id of ["xc8-cc", "xc32-gcc", "ipecmd", "mdb", "arm-none-eabi-gcc", "ST-LINK_gdbserver"]) assert.ok(f(id).found, id);
  assert.equal(f("xc8-cc").version, "2.46"); assert.equal(f("ipecmd").version, "6.20");
  assert.equal(f("xc16-gcc").found, null); assert.equal(f("pic-as").found, null);
  assert.equal(tools.versionFromPath("C:\\Program Files\\Microchip\\xc8\\v3.00\\bin\\xc8-cc.exe"), "3.00");
});

// Compilatore finto: verifica che il CMake generato configuri e compili (la logica di build, non il compilatore Microchip reale)
test("il CMake generato configura e compila con un compilatore XC8 finto", { skip: process.platform === "win32" ? "compilatore finto: serve una shell POSIX" : (!(cp.spawnSync("cmake", ["--version"]).status === 0 && cp.spawnSync("ninja", ["--version"]).status === 0) ? "cmake/ninja assenti" : false) }, (t) => {
  if (cp.spawnSync("cmake", ["--version"]).status !== 0 || cp.spawnSync("ninja", ["--version"]).status !== 0) return t.skip("cmake/ninja assenti");
  const root = tmp(), bin = path.join(root, "bin"); fs.mkdirSync(bin);
  const fake = path.join(bin, "xc8-cc");
  fs.writeFileSync(fake, "#!/bin/sh\n# finto XC8: scrive il file indicato da -o\nout=''; while [ $# -gt 0 ]; do if [ \"$1\" = -o ]; then out=$2; fi; shift; done\n[ -n \"$out\" ] && echo fake > \"$out\"\nexit 0\n", { mode: 0o755 });
  const p = M.generatePicProject({ name: "demo", compiler: "xc8", device: "PIC16F877A" });
  const proj = path.join(root, "p"); for (const [rel, c] of Object.entries(p.files)) write(proj, rel, c);
  const env = { ...process.env, XC_COMPILER: fake };
  const cfg = cp.spawnSync("cmake", ["--preset", "debug"], { cwd: proj, env, encoding: "utf8" });
  assert.equal(cfg.status, 0, cfg.stdout + cfg.stderr);
  const b = cp.spawnSync("cmake", ["--build", "build/debug"], { cwd: proj, env, encoding: "utf8" });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  assert.ok(fs.existsSync(path.join(proj, "build/debug/demo.hex")));
});
