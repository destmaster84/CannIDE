"use strict";
const test = require("node:test"); const assert = require("node:assert"); const fs = require("fs"); const os = require("os"); const path = require("path");
const z = require("../lib/zynq");
const base = { bitstream: "/p/a.bit", ps7init: "/p/ps7_init.tcl", apps: [{ core: 0, elf: "/p/a.elf" }] };

test("run: sequenza xsdb", () => {
  const s = z.launchScript(base, { mode: "run" }).split("\n");
  const idx = (re) => s.findIndex((l) => re.test(l));
  assert.ok(idx(/^connect/) < idx(/rst -system/) && idx(/rst -system/) < idx(/fpga -file/) && idx(/fpga/) < idx(/^ps7_init$/) && idx(/ps7_post_config/) < idx(/^dow/) && idx(/^dow/) < idx(/^con$/));
  assert.ok(s.includes("exit"));
});
test("debug: server xsdb senza exit, bpadd main", () => {
  const s = z.launchScript(base, { mode: "debug" });
  assert.match(s, /xsdbserver start -port 3000/); assert.match(s, /bpadd -addr &main/); assert.doesNotMatch(s, /^exit$/m);
});
test("FSBL e due core", () => {
  const s = z.launchScript({ ...base, initFlow: "fsbl", fsbl: "/p/fsbl.elf", apps: [{ core: 0, elf: "/p/a.elf" }, { core: 1, elf: "/p/b.elf" }] });
  assert.match(s, /dow "\/p\/fsbl.elf"/); assert.match(s, /ARM\*#1/); assert.doesNotMatch(s, /ps7_init$/m);
});
test("validazione", () => {
  assert.ok(z.validateLaunch({ ...base, bitstream: "" }).length);
  assert.ok(z.validateLaunch({ ...base, host: "a b;" }).length);
  assert.ok(z.validateLaunch({ ...base, apps: [{ core: 0, elf: "/a" }, { core: 0, elf: "/b" }] }).length);
  assert.ok(z.validateLaunch({ ...base, cable: 'x"]; exec rm' }).length);
  assert.throws(() => z.launchScript({ ...base, ps7init: "" }));
  assert.deepStrictEqual(z.validateLaunch(base), []);
});
test("injection: percorsi con caratteri Tcl pericolosi sono rifiutati", () => {
  assert.throws(() => z.launchScript({ ...base, bitstream: '/p/a".bit; exec x' }));
});
test("debugPlan", () => { const p = z.debugPlan(base, { xsdb: "xsdb", gdb: "g" }); assert.strictEqual(p.config.type, "server"); assert.strictEqual(p.config.server.port, 3000); assert.strictEqual(p.config.program, "/p/a.elf"); });
test("linker: generazione, parse, modifica", () => {
  const s = z.zynq7000LinkerScript(); const i = z.parseLinkerScript(s);
  assert.strictEqual(i.regions[0].name, "ps7_ddr_0"); assert.strictEqual(i.sizes._HEAP_SIZE, "0x2000");
  const t = z.applyLinkerScript(s, { sizes: { _HEAP_SIZE: "0x10000" }, assign: { ".text": "ps7_ram_0" } });
  const j = z.parseLinkerScript(t); assert.strictEqual(j.sizes._HEAP_SIZE, "0x10000"); assert.strictEqual(j.sections.find((x) => x.name === ".text").region, "ps7_ram_0");
  assert.strictEqual(j.sections.find((x) => x.name === ".data").region, "ps7_ddr_0");
  assert.throws(() => z.applyLinkerScript(s, { assign: { ".text": "nope" } })); assert.throws(() => z.applyLinkerScript(s, { sizes: { _HEAP_SIZE: "1;rm" } }));
});
test("UserConfig.cmake", () => {
  const src = '# c\nset(USER_COMPILE_DEFINITIONS\n  "FOO=1"\n  "BAR"\n)\nset(USER_LINK_LIBRARIES\n)\n';
  const e = z.parseUserConfig(src); assert.deepStrictEqual(e.find((x) => x.name === "USER_COMPILE_DEFINITIONS").values, ["FOO=1", "BAR"]);
  const t = z.setUserConfig(src, "USER_COMPILE_DEFINITIONS", ["X=2"]); assert.deepStrictEqual(z.parseUserConfig(t).find((x) => x.name === "USER_COMPILE_DEFINITIONS").values, ["X=2"]); assert.match(t, /^# c/);
  const u = z.setUserConfig(t, "USER_COMPILE_OPTIMIZATION_LEVEL", ["-O2"]); assert.deepStrictEqual(z.parseUserConfig(u).pop().values, ["-O2"]);
  assert.throws(() => z.setUserConfig(src, "A B", ["x"]));
});
test("BSP e nuova app", () => {
  const b = z.bspScript({ flavor: "unified", workspace: "C:\\w", platform: "pl", stdout: "ps7_uart_1", libs: ["xilffs"] }); assert.strictEqual(b.kind, "python"); assert.match(b.text, /set_lib\(lib_name="xilffs"\)/); assert.match(b.text, /C:\/w/);
  const c = z.bspScript({ flavor: "classic", workspace: "/w", platform: "pl", libs: ["lwip220"] }); assert.match(c.text, /bsp setlib -name lwip220/);
  assert.throws(() => z.bspScript({ flavor: "classic", workspace: "/w", platform: "p l" })); assert.throws(() => z.bspScript({ flavor: "classic", workspace: "/w", platform: "pl", libs: ["x;y"] }));
  const n = z.newAppScript({ flavor: "classic", workspace: "/w", xsa: "/x.xsa", platform: "pl", app: "app", template: "hello_world" }); assert.match(n.text, /platform create -name pl -hw "\/x.xsa" -proc ps7_cortexa9_0/);
  assert.throws(() => z.newAppScript({ flavor: "unified", workspace: "/w", platform: "pl", app: "a" }));
  assert.strictEqual(z.scriptCommand("python", "f.py").args[0], "-s");
});
test("BIF e bootgen", () => {
  const b = z.zynqBif([{ file: "/p/fsbl.elf" }, { file: "/p/a.bit" }, { file: "/p/app.elf", attrs: { load: "0x100000" } }]);
  assert.match(b, /\[bootloader\] \/p\/fsbl.elf/); assert.match(b, /\[load = 0x100000\] \/p\/app.elf/);
  assert.throws(() => z.zynqBif([{ file: "/p/a.bit" }])); assert.throws(() => z.zynqBif([{ file: "/p/x\n}.elf" }]));
  assert.deepStrictEqual(z.bootgenArgs({ bif: "b.bif", output: "BOOT.bin" }), ["-image", "b.bif", "-arch", "zynq", "-o", "BOOT.bin", "-w", "on"]);
});
test("discover", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "zq-")); fs.mkdirSync(path.join(d, "src"));
  for (const f of ["top.bit", "ps7_init.tcl", "src/lscript.ld", "app.elf", "fsbl.elf"]) fs.writeFileSync(path.join(d, f), "x");
  const r = z.discover(d); assert.ok(r.bitstream.endsWith("top.bit")); assert.ok(r.ps7init && r.lscript && r.fsbl); assert.strictEqual(r.elfs.length, 1);
});

test("processore: Zynq-7000 non diventa MicroBlaze", () => {
  const v = require("../lib/vitis");
  assert.strictEqual(v.detectProcessor("<tool>microblaze</tool> ... ps7_cortexa9_0"), "ps7_cortexa9");
  assert.strictEqual(v.familyOf("ps7_cortexa9"), "zynq7000"); assert.strictEqual(v.familyOf("microblaze"), "microblaze"); assert.strictEqual(v.detectProcessor("microblaze_0"), "microblaze");
});
test("installazione AMD: normalizzazione e cartelle strumenti", () => {
  const t = require("../lib/tools");
  assert.strictEqual(t.normalizeAmdRoot("/tools/Xilinx/Vitis/2024.2/"), "/tools/Xilinx"); assert.strictEqual(t.normalizeAmdRoot("/tools/Xilinx/Vitis"), "/tools/Xilinx"); assert.strictEqual(t.normalizeAmdRoot("/tools/Xilinx"), "/tools/Xilinx");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "amd-")); const root = path.join(d, "Xilinx", "Vitis", "2024.2");
  const gb = path.join(root, "gnu", "aarch32", "lin", "gcc-arm-none-eabi", "bin"); fs.mkdirSync(gb, { recursive: true }); fs.writeFileSync(path.join(gb, "arm-none-eabi-gcc"), "");
  fs.mkdirSync(path.join(root, "bin"), { recursive: true }); fs.writeFileSync(path.join(root, "bin", "xsdb"), ""); fs.writeFileSync(path.join(root, "settings64.sh"), "");
  const vs = t.detectVitis({ roots: [path.join(d, "Xilinx")], platform: "linux" }); assert.strictEqual(vs.length, 1);
  assert.ok(t.amdToolDirs(vs[0]).some((o) => o.dir === gb && o.kind === "gcc"));
  const r = t.detectTools({ env: { PATH: "" }, platform: "linux", vitis: vs, preferAmd: true }); const f = (id) => r.find((x) => x.id === id);
  assert.strictEqual(f("arm-none-eabi-gcc").found, path.join(gb, "arm-none-eabi-gcc")); assert.strictEqual(f("arm-none-eabi-gcc").source, "AMD"); assert.ok(f("xsdb").found);
});
