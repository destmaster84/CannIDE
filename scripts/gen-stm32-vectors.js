#!/usr/bin/env node
// Genera lib/data/stm32-vectors.json (tabella dei vettori d'interrupt per MCU del catalogo) dai file startup
// UFFICIALI ST (repository STMicroelectronics/cmsis-device-*), così i nomi dei gestori sono quelli CMSIS (<IRQ>_IRQHandler).
// uso: node scripts/gen-stm32-vectors.js <cartella con i cmsis-device-* clonati>
// Il JSON contiene solo i nomi dei gestori (fatti, non codice ST); il commit di ogni repo è registrato in "source".
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const { STM32 } = require("../lib/mcu");

const root = process.argv[2];
if (!root || !fs.existsSync(root)) { console.error("uso: gen-stm32-vectors.js <cartella cmsis-device-*>"); process.exit(1); }

// MCU del catalogo -> file startup ST (scelta esplicita: è la parte che un revisore deve poter controllare).
const MAP = {
  STM32C031C6: "c0/startup_stm32c031xx.s",
  STM32F030R8: "f0/startup_stm32f030x8.s", STM32F072RB: "f0/startup_stm32f072xb.s", STM32F091RC: "f0/startup_stm32f091xc.s",
  STM32F103C8: "f1/startup_stm32f103xb.s", STM32F103RB: "f1/startup_stm32f103xb.s", STM32F207ZG: "f2/startup_stm32f207xx.s",
  STM32F303RE: "f3/startup_stm32f303xe.s", STM32F334R8: "f3/startup_stm32f334x8.s",
  STM32F401RE: "f4/startup_stm32f401xe.s", STM32F407VG: "f4/startup_stm32f407xx.s", STM32F411RE: "f4/startup_stm32f411xe.s",
  STM32F429ZI: "f4/startup_stm32f429xx.s", STM32F446RE: "f4/startup_stm32f446xx.s",
  STM32F746ZG: "f7/startup_stm32f746xx.s", STM32F767ZI: "f7/startup_stm32f767xx.s",
  STM32G031K8: "g0/startup_stm32g031xx.s", STM32G071RB: "g0/startup_stm32g071xx.s",
  STM32G431RB: "g4/startup_stm32g431xx.s", STM32G474RE: "g4/startup_stm32g474xx.s",
  STM32H563ZI: "h5/startup_stm32h563xx.s",
  STM32H743ZI: "h7/startup_stm32h743xx.s", STM32H750VB: "h7/startup_stm32h750xx.s",
  STM32L011K4: "l0/startup_stm32l011xx.s", STM32L053R8: "l0/startup_stm32l053xx.s", STM32L152RE: "l1/startup_stm32l152xe.s",
  STM32L432KC: "l4/startup_stm32l432xx.s", STM32L476RG: "l4/startup_stm32l476xx.s", STM32L496ZG: "l4/startup_stm32l496xx.s",
  STM32L552ZE: "l5/startup_stm32l552xx.s", STM32U575ZI: "u5/startup_stm32u575xx.s",
  STM32WB55RG: "wb/startup_stm32wb55xx_cm4.s", STM32WL55JC: "wl/startup_stm32wl55xx_cm4.s",
};

function parse(file) {
  const s = fs.readFileSync(file, "utf8");
  const a = s.indexOf("\ng_pfnVectors:");
  if (a < 0) throw new Error("tabella non trovata in " + file);
  // La tabella finisce alla prima riga che non è né .word né commento/vuota (.size, .weak, ...).
  const words = [];
  let inC = false;
  for (const raw of s.slice(a + 1).split("\n").slice(1)) {
    let l = raw;
    if (inC) { if (l.includes("*/")) { inC = false; l = l.slice(l.indexOf("*/") + 2); } else continue; }
    l = l.replace(/\/\*.*?\*\//g, "");
    if (l.includes("/*")) { inC = true; l = l.slice(0, l.indexOf("/*")); }
    l = l.replace(/@.*$|\/\/.*$/, "").trim();
    if (!l) continue;
    if (/^\.word\b/.test(l)) words.push(l.replace(/^\.word\s+/, "").trim()); else break;
  }
  // I primi 16 sono SP + eccezioni di sistema (identici su tutti i Cortex-M: li genera il template).
  const irq = words.slice(16);
  while (irq.length && (irq[irq.length - 1] === "0" || /^BootRAM$/.test(irq[irq.length - 1]))) irq.pop();
  return irq.map((w, i) => {
    if (w === "0") return null;
    const m = /^(\w+)_IRQHandler$/.exec(w);
    if (!m) throw new Error(`${file}: voce inattesa «${w}» allo slot ${i}`);
    return m[1];
  });
}

const commits = {}; const tables = {}; const devices = {}; const tkey = {};
for (const m of STM32) {
  const rel = MAP[m.mcu];
  if (!rel) { console.error("MCU senza mappa:", m.mcu); process.exit(1); }
  const [fam] = rel.split("/");
  const dir = path.join(root, "cmsis-device-" + fam);
  const f = path.join(dir, "Source/Templates/gcc", rel.split("/")[1]);
  if (!fs.existsSync(f)) { console.error("manca", f); process.exit(1); }
  commits["cmsis-device-" + fam] = cp.execSync("git rev-parse HEAD", { cwd: dir }).toString().trim();
  const t = parse(f);
  const k = JSON.stringify(t);
  tkey[k] = tkey[k] || "t" + Object.keys(tkey).length;
  tables[tkey[k]] = t;
  devices[m.mcu] = { startup: path.basename(f), table: tkey[k] };
}
const out = { source: { repo: "https://github.com/STMicroelectronics/cmsis-device-<famiglia>", license: "nomi dei gestori dai file startup ST (BSD-3-Clause / Apache-2.0)", commits, generator: "scripts/gen-stm32-vectors.js" }, devices, tables };
fs.writeFileSync(path.join(__dirname, "../lib/data/stm32-vectors.json"), JSON.stringify(out) + "\n");
console.log(`${Object.keys(devices).length} MCU, ${Object.keys(tables).length} tabelle`);
