// Microchip: versione del compilatore XC e Device Family Pack (DFP) letti dall'installazione, bit di configurazione tipici.
// Logica pura (file system iniettabile), testabile senza MPLAB X.
"use strict";
const fs = require("fs");
const path = require("path");

const vparts = (v) => String(v).split(".").map((x) => parseInt(x, 10) || 0);
const cmpVer = (a, b) => { const x = vparts(a), y = vparts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
const slash = (p) => String(p).replace(/\\/g, "/");

/** Versione del compilatore XC dal percorso dell'eseguibile (.../xc8/v2.46/bin/xc8-cc). Ritorna "" se non deducibile. */
function compilerVersion(compilerPath) {
  const m = /\/(?:xc8|xc16|xc32|xc-dsc)\/v(\d+\.\d+(?:\.\d+)?)\//i.exec(slash(compilerPath));
  return m ? m[1] : "";
}

/** Radici in cui MPLAB X / l'IDE salvano i DFP: <radice>/Microchip/<PACK>/<versione>/ */
function packRoots({ platform = process.platform, env = process.env, home = require("os").homedir(), exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const j = (...a) => (platform === "win32" ? path.win32.join(...a) : path.posix.join(...a));
  const roots = [];
  const add = (d) => { if (d && exists(d) && !roots.includes(d)) roots.push(d); };
  if (env.MCHP_PACKS) add(env.MCHP_PACKS);
  if (home) add(j(home, ".mchp_packs"));
  const bases = platform === "win32" ? [env.ProgramFiles, env["ProgramFiles(x86)"]].filter(Boolean).map((p) => j(p, "Microchip", "MPLABX"))
    : platform === "darwin" ? ["/Applications/microchip/mplabx", "/opt/microchip/mplabx"] : ["/opt/microchip/mplabx"];
  for (const b of bases) { let vs = []; try { vs = readdir(b).filter((x) => /^v\d/.test(x)); } catch (e) { /* assente */ } for (const v of vs) add(j(b, v, "packs")); }
  return roots;
}

/** DFP installati: [{pack, version, dir}] ordinati dal piu' recente. */
function findDfps(opts = {}) {
  const readdir = opts.readdir || ((d) => fs.readdirSync(d));
  const platform = opts.platform || process.platform;
  const j = (...a) => (platform === "win32" ? path.win32.join(...a) : path.posix.join(...a));
  const out = [];
  for (const r of packRoots(opts)) {
    const vendor = j(r, "Microchip");
    let packs = [];
    try { packs = readdir(vendor).filter((n) => /_DFP$/i.test(n)); } catch (e) { continue; }
    for (const pack of packs) {
      let vers = [];
      try { vers = readdir(j(vendor, pack)).filter((v) => /^\d+\.\d+/.test(v)); } catch (e) { continue; }
      for (const version of vers) out.push({ pack, version, dir: j(vendor, pack, version) });
    }
  }
  return out.sort((a, b) => cmpVer(b.version, a.version) || a.pack.localeCompare(b.pack));
}

/** Nome del DFP Microchip che contiene un dispositivo (null per famiglie senza DFP o non riconosciute). */
function dfpPackName(device) {
  const d = String(device || "").toUpperCase();
  if (/^PIC18F\d+K\d+$/.test(d)) return "PIC18F-K_DFP";
  if (/^PIC18F\d+Q\d+$/.test(d)) return "PIC18F-Q_DFP";
  if (/^PIC18F\d+$/.test(d)) return "PIC18Fxxxx_DFP";
  if (/^PIC1[26]F1\d{3}$/.test(d)) return "PIC12-16F1xxx_DFP";
  if (/^PIC16F1\d{4}$/.test(d)) return "PIC16F1xxxx_DFP";
  if (/^PIC(10|12)F\d{3}[A-Z]?$/.test(d)) return "PIC10-12Fxxx_DFP";
  if (/^PIC16F\d{3}[A-Z]?$/.test(d)) return "PIC16Fxxx_DFP";
  return null;
}

/** DFP piu' recente installato per il dispositivo, oppure null. */
function dfpFor(device, dfps) {
  const name = dfpPackName(device);
  return (dfps || []).find((p) => p.pack.toLowerCase() === String(name).toLowerCase()) || null;
}

/** Opzione -mdfp per il compilatore (XC8 e XC32 la accettano; XC16/XC-DSC no). Ritorna "" se non applicabile. */
function dfpFlag(compiler, dfp) {
  if (!dfp || (compiler !== "xc8" && compiler !== "xc32")) return "";
  const dir = slash(path.posix.join(slash(dfp.dir), compiler));
  return /\s/.test(dir) ? `-mdfp=\\"${dir}\\"` : `-mdfp=${dir}`;
}

// Bit di configurazione TIPICI (oscillatore interno, watchdog e programmazione LVP spenti, MCLR attivo). Sono un punto di
// partenza: per altri dispositivi o altre scelte si usa MPLAB X > Configuration Bits > Generate Source Code.
const CONFIG = {
  PIC12F675: "FOSC = INTRCIO, WDTE = OFF, PWRTE = OFF, MCLRE = ON, BOREN = OFF, CP = OFF, CPD = OFF",
  PIC16F628A: "FOSC = INTOSCIO, WDTE = OFF, PWRTE = OFF, MCLRE = ON, BOREN = OFF, LVP = OFF, CPD = OFF, CP = OFF",
  PIC16F877A: "FOSC = HS, WDTE = OFF, PWRTE = OFF, BOREN = OFF, LVP = OFF, CPD = OFF, WRT = OFF, CP = OFF",
  PIC16F887: "FOSC = INTRC_NOCLKOUT, WDTE = OFF, PWRTE = OFF, MCLRE = ON, CP = OFF, CPD = OFF, BOREN = OFF, IESO = OFF, FCMEN = OFF, LVP = OFF, BOR4V = BOR40V, WRT = OFF",
  PIC12F1822: "FOSC = INTOSC, WDTE = OFF, PWRTE = OFF, MCLRE = ON, CP = OFF, CPD = OFF, BOREN = OFF, CLKOUTEN = OFF, IESO = OFF, FCMEN = OFF, WRT = OFF, PLLEN = OFF, STVREN = ON, BORV = LO, LVP = OFF",
  PIC16F1829: "FOSC = INTOSC, WDTE = OFF, PWRTE = OFF, MCLRE = ON, CP = OFF, CPD = OFF, BOREN = OFF, CLKOUTEN = OFF, IESO = OFF, FCMEN = OFF, WRT = OFF, PLLEN = OFF, STVREN = ON, BORV = LO, LVP = OFF",
  PIC18F4520: "OSC = INTIO67, FCMEN = OFF, IESO = OFF, PWRT = OFF, BOREN = OFF, WDT = OFF, MCLRE = ON, PBADEN = OFF, LVP = OFF, XINST = OFF",
};
/** Elenco di "#pragma config X = Y" per il dispositivo, o null se non c'e' un set tipico noto. */
function configPragmas(device) {
  const s = CONFIG[String(device || "").toUpperCase()];
  return s ? s.split(/,\s*/).map((x) => `#pragma config ${x}`) : null;
}

module.exports = { compilerVersion, packRoots, findDfps, dfpPackName, dfpFor, dfpFlag, configPragmas, cmpVer, CONFIG };
