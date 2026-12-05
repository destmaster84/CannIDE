"use strict";
// B5: versione XC e DFP letti dall'installazione; bit di configurazione tipici nei progetti PIC nuovi.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const m = require("../lib/microchip");
const mcu = require("../lib/mcu");

test("compilerVersion dal percorso di installazione", () => {
  assert.strictEqual(m.compilerVersion("/opt/microchip/xc8/v2.46/bin/xc8-cc"), "2.46");
  assert.strictEqual(m.compilerVersion("C:\\Program Files\\Microchip\\xc32\\v4.35\\bin\\xc32-gcc.exe"), "4.35");
  assert.strictEqual(m.compilerVersion("xc8-cc"), "");
});

function fakeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mchp-"));
  for (const [pack, ver] of [["PIC16Fxxx_DFP", "1.4.149"], ["PIC16Fxxx_DFP", "1.7.162"], ["PIC18F-Q_DFP", "1.20.405"], ["PIC18Fxxxx_DFP", "1.6.159"], ["Altro_nonDFP", "1.0.0"]]) fs.mkdirSync(path.join(home, ".mchp_packs", "Microchip", pack, ver, "xc8"), { recursive: true });
  return home;
}

test("findDfps: legge ~/.mchp_packs, versione piu' recente per primo", () => {
  const home = fakeHome();
  const d = m.findDfps({ home, env: {}, platform: "linux" });
  assert.deepStrictEqual(d.map((x) => x.pack + " " + x.version), ["PIC18F-Q_DFP 1.20.405", "PIC16Fxxx_DFP 1.7.162", "PIC18Fxxxx_DFP 1.6.159", "PIC16Fxxx_DFP 1.4.149"]);
  assert.strictEqual(m.dfpFor("PIC16F877A", d).version, "1.7.162");
  assert.strictEqual(m.dfpFor("PIC18F47Q10", d).pack, "PIC18F-Q_DFP");
  assert.strictEqual(m.dfpFor("PIC18F4550", d).pack, "PIC18Fxxxx_DFP");
  assert.strictEqual(m.dfpFor("PIC24FJ64GA002", d), null);
  fs.rmSync(home, { recursive: true, force: true });
});

test("nome del DFP per famiglia", () => {
  const c = { PIC10F200: "PIC10-12Fxxx_DFP", PIC12F675: "PIC10-12Fxxx_DFP", PIC12F1822: "PIC12-16F1xxx_DFP", PIC16F1829: "PIC12-16F1xxx_DFP", PIC16F877A: "PIC16Fxxx_DFP", PIC16F628A: "PIC16Fxxx_DFP", PIC16F18877: "PIC16F1xxxx_DFP", PIC18F26K83: "PIC18F-K_DFP", PIC18F25K22: "PIC18F-K_DFP", PIC18F47Q10: "PIC18F-Q_DFP", PIC18F2550: "PIC18Fxxxx_DFP", PIC32MX150F128B: null };
  for (const [d, p] of Object.entries(c)) assert.strictEqual(m.dfpPackName(d), p, d);
});

test("-mdfp solo per XC8/XC32, con percorso tra virgolette se contiene spazi", () => {
  const dfp = { pack: "PIC16Fxxx_DFP", version: "1.7.162", dir: "/home/u/.mchp_packs/Microchip/PIC16Fxxx_DFP/1.7.162" };
  assert.strictEqual(m.dfpFlag("xc8", dfp), "-mdfp=/home/u/.mchp_packs/Microchip/PIC16Fxxx_DFP/1.7.162/xc8");
  assert.strictEqual(m.dfpFlag("xc16", dfp), "");
  assert.strictEqual(m.dfpFlag("xc8", null), "");
  assert.match(m.dfpFlag("xc8", { ...dfp, dir: "C:\\Users\\Mario Rossi\\.mchp_packs\\X\\1.0" }), /^-mdfp=\\"C:\/Users\/Mario Rossi\/.*\/xc8\\"$/);
});

test("progetto PIC nuovo: DFP e versione nel toolchain e in cannide-pic.json; config bits tipici o avviso", () => {
  const dfp = { pack: "PIC16Fxxx_DFP", version: "1.7.162", dir: "/p/PIC16Fxxx_DFP/1.7.162" };
  const g = mcu.generatePicProject({ name: "app", compiler: "xc8", device: "PIC16F877A", compilerVersion: "2.46", dfp });
  assert.match(g.files["cmake/toolchain.cmake"], /set\(CMAKE_C_FLAGS_INIT "-mcpu=16F877A -mdfp=\/p\/PIC16Fxxx_DFP\/1\.7\.162\/xc8"\)/);
  const info = JSON.parse(g.files["cannide-pic.json"]);
  assert.deepStrictEqual([info.compilerVersion, info.dfp], ["2.46", { pack: "PIC16Fxxx_DFP", version: "1.7.162" }]);
  assert.match(g.files["src/main.c"], /#pragma config FOSC = HS[\s\S]*#pragma config CP = OFF[\s\S]*#include <xc.h>/);
  assert.doesNotMatch(g.files["src/main.c"], /#warning/);
  const x = mcu.generatePicProject({ name: "app", compiler: "xc16", device: "PIC24FJ64GA002" });
  assert.match(x.files["src/main.c"], /#warning "Bit di configurazione di PIC24FJ64GA002 non impostati/);
  assert.doesNotMatch(x.files["cmake/toolchain.cmake"], /mdfp/);
  // pragma sempre prima di xc.h e solo del dispositivo giusto
  assert.ok(!/PLLEN/.test(g.files["src/main.c"]));
});

test("importazione MPLAB X: usa il DFP indicato dal progetto e avvisa se differisce", () => {
  const p = { name: "x", sources: ["main.c"], headers: [], warnings: [], confs: [{ name: "default", device: "PIC16F877A", compiler: "xc8", compilerVersion: "2.40", pack: "PIC16Fxxx_DFP", defines: [], includes: [], optimize: "", tool: "PPK4" }] };
  const dfps = [{ pack: "PIC16Fxxx_DFP", version: "1.4.149", dir: "/a" }, { pack: "PIC16Fxxx_DFP", version: "1.7.162", dir: "/b" }];
  const g = mcu.generateFromMplab(p, { compilerVersion: "2.46", dfps });
  assert.match(g.files["cmake/toolchain.cmake"], /-mdfp=\/a\/xc8/); // stesso nome richiesto: il primo con quel nome
  assert.ok(g.warnings.some((w) => /usa XC 2\.40.*2\.46/.test(w)));
  const q = mcu.generateFromMplab({ ...p, confs: [{ ...p.confs[0], pack: "PIC16Fxxx_DFP", compilerVersion: "2.46" }] }, { compilerVersion: "2.46", dfps: [{ pack: "PIC18Fxxxx_DFP", version: "1", dir: "/c" }] });
  assert.ok(q.warnings.some((w) => /richiede il DFP «PIC16Fxxx_DFP», che non risulta installato/.test(w)));
  assert.ok(!q.warnings.some((w) => /usa XC/.test(w)));
});
