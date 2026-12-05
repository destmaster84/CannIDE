"use strict";
const test = require("node:test");
const assert = require("node:assert");
const z = require("../lib/zynq");

test("piattaforme AMD: core, filtri e inizializzazione", () => {
  assert.deepEqual(z.PLATFORM_IDS, ["zynq7000", "zynqmp", "microblaze"]);
  assert.deepEqual(z.coresOf("zynqmp").map((c) => c[0]), ["a53-0", "a53-1", "r5-0", "r5-1"]);
  assert.deepEqual(z.coresOf("microblaze").map((c) => c[0]), ["mb-0"]);
  assert.equal(z.platformOf("boh").label, z.PLATFORMS.zynq7000.label);
  assert.equal(z.PLATFORMS.zynqmp.init, "psu_init");
  assert.equal(z.PLATFORMS.zynq7000.init, "ps7_init");
});

test("normalizeLaunch non corregge in silenzio: core/piattaforma non validi diventano errori espliciti (B4)", () => {
  const mp = z.normalizeLaunch({ platform: "zynqmp", apps: [{ core: 3, elf: "a.elf" }, { core: 9, elf: "b.elf" }] });
  assert.equal(mp.platform, "zynqmp");
  assert.deepEqual(mp.apps.map((a) => a.core), [3, 9], "il core 9 non va trasformato in 0");
  const errs = z.validateLaunch(mp, "run");
  assert.ok(errs.some((e) => /applicazione 2: il core 9 non esiste/.test(e)), errs.join("|"));
  assert.ok(!errs.some((e) => /applicazione 1/.test(e)));
  assert.throws(() => z.launchScript({ ...mp, bitstream: "d.bit", ps7init: "p.tcl" }, { mode: "run" }), /core 9 non esiste/);
  const bad = z.normalizeLaunch({ platform: "boh", apps: [{ core: 1, elf: "a.elf" }] });
  assert.ok(z.validateLaunch(bad).some((e) => /piattaforma «boh» sconosciuta/.test(e)));
  assert.ok(z.validateLaunch(z.normalizeLaunch({ platform: "zynq7000", apps: [{ core: "x", elf: "a.elf" }] })).some((e) => /core indicato non esiste/.test(e)));
  const mb = z.normalizeLaunch({ platform: "microblaze", apps: [{ core: 2, elf: "a.elf" }] });
  assert.ok(z.validateLaunch(mb).some((e) => /core 2 non esiste/.test(e)));
  // valori assenti: default
  const d = z.normalizeLaunch({ apps: [{ elf: "a.elf" }] });
  assert.equal(d.platform, "zynq7000"); assert.equal(d.apps[0].core, 0);
  assert.deepEqual(z.validateLaunch(z.normalizeLaunch({ platform: "zynqmp", apps: [{ core: 3, elf: "a.elf" }], programFpga: false, initFlow: "none" }), "run"), []);
});

test("launchScript: ZynqMP usa psu_init, xczu e i core APU/RPU", () => {
  const cfg = z.normalizeLaunch({ platform: "zynqmp", bitstream: "design.bit", ps7init: "psu_init.tcl", apps: [{ core: 2, elf: "r5.elf", download: true, stopAt: "main" }] });
  const s = z.launchScript(cfg, { mode: "run" });
  assert.match(s, /psu_init/); assert.match(s, /psu_post_config/); assert.match(s, /xczu\*/); assert.match(s, /RPU\*#0/);
  assert.ok(!/ps7_init/.test(s));
  const s7 = z.launchScript(z.normalizeLaunch({ bitstream: "d.bit", ps7init: "ps7_init.tcl", apps: [{ core: 0, elf: "a.elf", download: true }] }), { mode: "run" });
  assert.match(s7, /ps7_init/); assert.match(s7, /xc7z\*/); assert.match(s7, /ARM\*#0/);
});

test("linkerScriptFor: regioni e entry per piattaforma", () => {
  const mp = z.linkerScriptFor("zynqmp");
  assert.match(mp, /psu_ddr_0 : ORIGIN = 0x100000/); assert.match(mp, /ENTRY\(_vector_table\)/); assert.ok(!/NAN/.test(mp));
  const mb = z.linkerScriptFor("microblaze");
  assert.match(mb, /microblaze_ddr/); assert.match(mb, /ENTRY\(_start\)/);
  const z7 = z.zynq7000LinkerScript();
  assert.match(z7, /ps7_ddr_0/); assert.match(z7, /ENTRY\(_vector_table\)/);
  assert.equal(z.zynq7000LinkerScript(), z.linkerScriptFor("zynq7000"));
});

test("linkerScriptFor: dimensioni DDR personalizzate e regioni esplicite", () => {
  const small = z.linkerScriptFor("zynqmp", { ddrKB: 524288 });
  assert.match(small, /psu_ddr_0 : ORIGIN = 0x100000, LENGTH = 0x1FF00000/);
  const custom = z.linkerScriptFor("zynq7000", { regions: [["ddr", 0x0, 0x100000]] });
  assert.match(custom, /ddr : ORIGIN = 0x0, LENGTH = 0x100000/);
  assert.throws(() => z.linkerScriptFor("zynq7000", { regions: [["bad name", 0, 1]] }), /nome di regione/);
});

test("cpuFor e platformFromFiles: processore Vitis per piattaforma e core", () => {
  assert.equal(z.cpuFor("zynq7000", 0), "ps7_cortexa9_0");
  assert.equal(z.cpuFor("zynq7000", 1), "ps7_cortexa9_1");
  assert.equal(z.cpuFor("zynqmp", 2), "psu_cortexr5_0");
  assert.equal(z.cpuFor("zynqmp", 3), "psu_cortexr5_1");
  assert.equal(z.cpuFor("microblaze", 0), "microblaze_0");
  assert.equal(z.cpuFor("zynqmp", 99), "psu_cortexa53_0");
  assert.equal(z.platformFromFiles({ psuinit: "/p/psu_init.tcl" }), "zynqmp");
  assert.equal(z.platformFromFiles({ ps7init: "/p/ps7_init.tcl" }), "zynq7000");
  assert.equal(z.platformFromFiles({ cpu: "microblaze_0" }), "microblaze");
  assert.equal(z.platformFromFiles({}), "zynq7000");
});

test("bspScript: processore dedotto dalla piattaforma, esplicito se indicato", () => {
  const mp = z.bspScript({ flavor: "unified", workspace: "/w", platform: "p", target: "zynqmp", core: 2 });
  assert.match(mp.text, /standalone_psu_cortexr5_0/);
  const mb = z.bspScript({ flavor: "classic", workspace: "/w", platform: "p", target: "microblaze" });
  assert.match(mb.text, /platform active p/);
  const explicit = z.bspScript({ flavor: "unified", workspace: "/w", platform: "p", target: "zynqmp", cpu: "psu_cortexa53_1" });
  assert.match(explicit.text, /standalone_psu_cortexa53_1/);
});

test("newAppScript: modelli ZynqMP e processore per piattaforma", () => {
  const mp = z.newAppScript({ flavor: "unified", workspace: "/w", xsa: "/d.xsa", platform: "p", app: "a", target: "zynqmp", cpu: "psu_cortexa53_0", template: "zynqmp_fsbl" });
  assert.match(mp.text, /template="zynqmp_fsbl"/); assert.match(mp.text, /cpu="psu_cortexa53_0"/);
  const dflt = z.newAppScript({ flavor: "unified", workspace: "/w", xsa: "/d.xsa", platform: "p", app: "a", target: "zynqmp" });
  assert.match(dflt.text, /standalone_psu_cortexa53_0/);
  assert.throws(() => z.newAppScript({ flavor: "unified", workspace: "/w", xsa: "/d.xsa", platform: "p", app: "a", template: "boh" }), /modello non valido/);
});

test("bootgenArgs: arch zynqmp per ZynqMP, zynq per le altre", () => {
  assert.deepEqual(z.bootgenArgs({ bif: "b.bif", output: "BOOT.bin", arch: "zynqmp" }).slice(0, 4), ["-image", "b.bif", "-arch", "zynqmp"]);
  assert.deepEqual(z.bootgenArgs({ bif: "b.bif", output: "BOOT.bin" }).slice(0, 4), ["-image", "b.bif", "-arch", "zynq"]);
  assert.ok(z.bootgenArgs({ bif: "b.bif", output: "BOOT.mcs" }).includes("mcs"));
});
