"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const m = require("../lib/mplabx");
const mcu = require("../lib/mcu");

const write = (root, files) => { for (const [rel, c] of Object.entries(files)) { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); } };

test("generateMplabProject: file attesi e validazione", () => {
  const p = m.generateMplabProject({ name: "blink", compiler: "xc8", device: "PIC16F877A" });
  assert.equal(p.dirName, "blink.X");
  for (const k of ["blink.X/nbproject/project.xml", "blink.X/nbproject/configurations.xml", "blink.X/Makefile", "blink.X/main.c", "blink.X/config.h"]) assert.ok(p.files[k], k);
  assert.throws(() => m.generateMplabProject({ name: "1bad", compiler: "xc8", device: "PIC16F877A" }), /nome progetto/);
  assert.throws(() => m.generateMplabProject({ name: "ok", compiler: "boh", device: "PIC16F877A" }), /compilatore/);
  assert.throws(() => m.generateMplabProject({ name: "ok", compiler: "xc8", device: "PIC 16" }), /dispositivo/);
});

test("il progetto generato viene riletto dal parser MPLAB X", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mplabx-"));
  const p = m.generateMplabProject({ name: "blink", compiler: "xc8", device: "PIC16F877A", tool: "PPK4", optimize: "-Os", defines: ["FCY=4000000"], includes: ["include"] });
  write(root, p.files);
  const back = mcu.parseMplabProject(path.join(root, "blink.X"));
  assert.equal(back.name, "blink");
  assert.deepEqual(back.sources, ["main.c"]);
  assert.deepEqual(back.headers, ["config.h"]);
  assert.equal(back.confs.length, 1);
  const c = back.confs[0];
  assert.equal(c.name, "default"); assert.equal(c.device, "PIC16F877A"); assert.equal(c.compiler, "xc8");
  assert.equal(c.tool, "PICkit4PlatformTool"); assert.equal(c.toolLabel, "PICkit 4");
  assert.equal(c.optimize, "-Os"); assert.deepEqual(c.defines, ["FCY=4000000"]); assert.deepEqual(c.includes, ["include"]);
  assert.ok(back.hasMakefile);
  assert.deepEqual(back.warnings, []);
  fs.rmSync(root, { recursive: true, force: true });
});

test("configurations.xml: XC16 e XC32 usano l'elemento e il flag giusti", () => {
  const x16 = m.configurationsXml({ name: "a", compiler: "xc16", device: "dsPIC33FJ128MC802", tool: "PSNAP", optimize: "-O1", defines: [], includes: [], clock: 0 });
  assert.match(x16, /<languageToolchain>C30<\/languageToolchain>/); assert.match(x16, /<C30>/); assert.match(x16, /SnapPlatformTool/);
  const x32 = m.configurationsXml({ name: "a", compiler: "xc32", device: "PIC32MX250F128B", tool: "PICD4", optimize: "-O2", defines: [], includes: [], clock: 0 });
  assert.match(x32, /<languageToolchain>C32<\/languageToolchain>/); assert.match(x32, /ICD4PlatformTool/);
  const mk = m.makefile({ name: "a", compiler: "xc32", device: "PIC32MX250F128B", optimize: "-O2", defines: [], includes: [], clock: 0 });
  assert.match(mk, /-mprocessor=32MX250F128B/); assert.match(mk, /a\.elf/);
});
