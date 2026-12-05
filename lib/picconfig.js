// Bit di configurazione PIC lato main: logica pura in picconfigcore.js + ricerca del file EDC nel DFP.
"use strict";
const fs = require("fs");
const path = require("path");
const core = require("./picconfigcore");

/** Trova il file EDC del dispositivo nel DFP (cartella edc/ o ovunque sotto la radice del pack, un livello di sicurezza). */
function findEdc(dfpDir, device) {
  const want = String(device).toLowerCase() + ".pic";
  const stack = [dfpDir]; let n = 0;
  while (stack.length && n++ < 400) {
    const d = stack.pop(); let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      if (e.isDirectory()) { if (/^(edc|xc\d+|pic|dat|\w+)$/i.test(e.name) && stack.length < 200) stack.push(path.join(d, e.name)); }
      else if (e.name.toLowerCase() === want) return path.join(d, e.name);
    }
  }
  return null;
}

module.exports = { ...core, findEdc };
