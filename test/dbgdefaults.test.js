"use strict";
// F5 senza dialogo: configurazione di debug predefinita dal progetto.
const test = require("node:test");
const assert = require("node:assert");
const d = require("../lib/dbgdefaults");

const STM_TOOLS = { "ST-LINK_gdbserver": "/opt/st/stlink-gdb-server/bin/ST-LINK_gdbserver", STM32_Programmer_CLI: "/opt/st/STM32CubeProgrammer/bin/STM32_Programmer_CLI" };

test("STM32 completo: ELF del progetto + ST-LINK gdbserver, nessun dialogo", () => {
  const r = d.defaultConfig({ family: "arm-none-eabi", name: "blink", buildDir: "/p/build/debug", buildFiles: ["CMakeCache.txt", "blink.elf", "blink.bin", "blink.map", "other.elf"], tools: STM_TOOLS, platform: "linux" });
  assert.deepStrictEqual(r.missing, []);
  assert.strictEqual(r.config.program, "/p/build/debug/blink.elf");
  assert.strictEqual(r.config.type, "server");
  assert.strictEqual(r.config.server.path, STM_TOOLS["ST-LINK_gdbserver"]);
  assert.ok(r.config.server.args.includes("-cp") && r.config.server.args.includes("/opt/st/STM32CubeProgrammer/bin"));
  assert.strictEqual(r.config.stopAtMain, true);
  assert.strictEqual(r.config.probe.id, "stlink-gdbserver");
});

test("STM32: un solo .elf con nome diverso dal progetto viene usato; nessun .elf => manca program", () => {
  assert.strictEqual(d.defaultConfig({ family: "arm-none-eabi", name: "x", buildDir: "/b", buildFiles: ["fw.elf"], tools: STM_TOOLS }).config.program, "/b/fw.elf");
  const r = d.defaultConfig({ family: "arm-none-eabi", name: "x", buildDir: "/b", buildFiles: [], tools: STM_TOOLS });
  assert.deepStrictEqual(r.missing.map((m) => m.key), ["program"]);
});

test("STM32: senza CubeProgrammer o senza server il dialogo resta, con motivo preciso", () => {
  const a = d.defaultConfig({ family: "arm-none-eabi", name: "x", buildDir: "/b", buildFiles: ["x.elf"], tools: { "ST-LINK_gdbserver": "/s/ST-LINK_gdbserver" } });
  assert.deepStrictEqual(a.missing.map((m) => m.key), ["cube"]);
  const b = d.defaultConfig({ family: "arm-none-eabi", name: "x", buildDir: "/b", buildFiles: ["x.elf"], tools: {} });
  assert.deepStrictEqual(b.missing.map((m) => m.key), ["probe"]);
  const c = d.defaultConfig({ family: "arm-none-eabi", name: "x", buildDir: "/b", buildFiles: ["x.elf"], tools: { "st-util": "/u/st-util" } });
  assert.deepStrictEqual(c.missing, []);
  assert.strictEqual(c.config.probe.id, "stutil");
});

test("PIC: MDB con device e strumento del progetto; senza dispositivo/mdb mancano", () => {
  const r = d.defaultConfig({ family: "xc8", name: "app", device: "PIC16F887", programmer: "PPK4", buildDir: "/p/build/debug", buildFiles: ["app.hex", "app.elf"], tools: { mdb: "/opt/microchip/mplabx/v6/mdb.sh" } });
  assert.deepStrictEqual(r.missing, []);
  assert.strictEqual(r.config.type, "mdb");
  assert.deepStrictEqual([r.config.mdb.device, r.config.mdb.tool, r.config.mdb.hex], ["PIC16F887", "PK4", "/p/build/debug/app.elf"]);
  const s = d.defaultConfig({ family: "xc8", name: "app", device: "PIC16F887", programmer: "", buildDir: "/b", buildFiles: ["app.hex"], tools: { mdb: "mdb" } });
  assert.strictEqual(s.config.mdb.tool, "sim"); assert.strictEqual(s.simulator, true);
  const m = d.defaultConfig({ family: "xc8", name: "app", buildDir: "/b", buildFiles: [], tools: {} });
  assert.deepStrictEqual(m.missing.map((x) => x.key).sort(), ["device", "mdb", "program"]);
});

test("host: eseguibile nativo con stop in main; famiglie AMD non gestite qui", () => {
  const r = d.defaultConfig({ family: "host", name: "app", buildDir: "/p/build/debug", buildFiles: ["app", "libmathx.a"], tools: {}, platform: "linux" });
  assert.deepStrictEqual([r.config.type, r.config.program, r.config.stopAtMain, r.missing.length], ["native", "/p/build/debug/app", true, 0]);
  assert.strictEqual(d.defaultConfig({ family: "host", name: "app", buildDir: "C:\\b", buildFiles: ["app.exe"], tools: {}, platform: "win32" }).config.program, "C:\\b/app.exe");
  assert.strictEqual(d.defaultConfig({ family: "zynqmp", name: "a", buildFiles: [] }).config, null);
});
