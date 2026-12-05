#!/usr/bin/env node
// Fase 3 — controllo sul TUO computer: rileva gli strumenti nativi (Vitis, STM32CubeIDE/CubeProgrammer, MPLAB X/XC, OpenOCD, ...),
// genera e COMPILA con la toolchain trovata alcuni progetti di prova, e scrive un rapporto da inviare indietro.
// Non tocca nessun hardware: flash e debug vanno provati a mano seguendo la matrice del documento.
// uso: node scripts/hwcheck.js [--out cartella] [--mcu STM32F407VG,STM32G474RE] [--pic PIC16F877A]
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const tools = require("../lib/tools");
const fw = require("../lib/firmware");
const mcu = require("../lib/mcu");
const micro = require("../lib/microchip");

const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const out = path.resolve(arg("out", path.join(os.tmpdir(), "cannide-hwcheck-" + Date.now())));
const mcus = arg("mcu", "STM32F407VG,STM32G474RE,STM32H743ZI,STM32F103C8").split(",").filter(Boolean);
const pic = arg("pic", "");
fs.mkdirSync(out, { recursive: true });

const R = { when: new Date().toISOString(), os: `${os.type()} ${os.release()} ${os.arch()}`, node: process.version, tools: [], builds: [], pic: null };
const run = (cmd, args, cwd) => { const r = cp.spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 300000, shell: process.platform === "win32" }); return { ok: r.status === 0, out: (r.stdout || "") + (r.stderr || "") }; };

// 1) strumenti rilevati
const det = tools.detectTools({});
for (const t of det) R.tools.push({ id: t.id, found: t.found || "", version: t.version || "" });
const found = (id) => (R.tools.find((t) => t.id === id) || {}).found || "";
R.packs = micro.findDfps().map((d) => `${d.pack} ${d.version}`);
for (const c of ["cmake", "ninja", "arm-none-eabi-gcc", "gdb-multiarch", "arm-none-eabi-gdb", "openocd", "st-flash", "git"]) { const r = run(c, ["--version"]); R.tools.push({ id: "PATH:" + c, found: r.ok ? "si" : "", version: r.ok ? r.out.split("\n")[0].slice(0, 80) : "" }); }

// 2) build dei progetti STM32 generati (con la toolchain del PATH o quella di CubeIDE se rilevata)
for (const name of mcus) {
  const rec = { mcu: name, ok: false, detail: "" };
  try {
    const i = mcu.stm32Info(name);
    const p = fw.generateProject({ name: "t", target: "cortex-m", mcu: name, core: i.core, flashKB: i.flashKB, ramKB: i.ramKB, ramOrigin: i.ramOrigin });
    const d = path.join(out, name);
    for (const [k, v] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); }
    const c = run("cmake", ["-S", ".", "-B", "build", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", "-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain.cmake"], d);
    const b = c.ok ? run("cmake", ["--build", "build"], d) : c;
    rec.ok = b.ok && fs.existsSync(path.join(d, "build", "t.elf"));
    rec.detail = rec.ok ? "build ok" : b.out.split("\n").slice(-12).join("\n");
  } catch (e) { rec.detail = String(e.message || e); }
  R.builds.push(rec);
}

// 3) PIC (solo se c'e' un compilatore XC nel PATH o trovato)
if (pic) {
  const comp = pic.startsWith("dsPIC") || pic.startsWith("PIC24") ? "xc16" : pic.startsWith("PIC32") ? "xc32" : "xc8";
  const exe = found(comp) || found(comp + "-gcc") || found(comp + "-cc");
  const dfp = micro.dfpFor(pic, micro.findDfps());
  R.pic = { device: pic, compiler: comp, compilerFound: exe, compilerVersion: micro.compilerVersion(exe), dfp: dfp ? `${dfp.pack} ${dfp.version}` : "(nessuno)" };
  if (exe) {
    const g = mcu.generatePicProject({ name: "t", compiler: comp, device: pic, compilerPath: exe, compilerVersion: R.pic.compilerVersion, dfp });
    const d = path.join(out, pic);
    for (const [k, v] of Object.entries(g.files)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); }
    const c = run("cmake", ["-S", ".", "-B", "build/debug", "-G", "Ninja", "-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain.cmake"], d);
    const b = c.ok ? run("cmake", ["--build", "build/debug"], d) : c;
    R.pic.build = b.ok ? "ok" : b.out.split("\n").slice(-15).join("\n");
  }
}

fs.writeFileSync(path.join(out, "rapporto.json"), JSON.stringify(R, null, 2));
const L = [`CannIDE hwcheck — ${R.when} — ${R.os}`, "", "STRUMENTI"];
for (const t of R.tools) L.push(`  ${t.found ? "OK " : "-- "} ${t.id.padEnd(26)} ${t.version ? t.version + "  " : ""}${t.found && t.found !== "si" ? t.found : ""}`);
L.push("", "DFP Microchip: " + (R.packs.join(", ") || "nessuno"), "", "BUILD STM32 (progetti generati)");
for (const b of R.builds) L.push(`  ${b.ok ? "OK " : "KO "} ${b.mcu}${b.ok ? "" : "\n" + b.detail.split("\n").map((x) => "      " + x).join("\n")}`);
if (R.pic) L.push("", "PIC", "  " + JSON.stringify(R.pic, null, 1).replace(/\n/g, "\n  "));
fs.writeFileSync(path.join(out, "rapporto.txt"), L.join("\n") + "\n");
console.log(L.join("\n") + "\n\nRapporto in: " + out);
process.exit(R.builds.every((b) => b.ok) ? 0 : 1);
