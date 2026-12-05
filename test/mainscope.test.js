"use strict";
// "toolBinDirs is not defined": childEnv() (ambito di modulo) chiamava toolBinDirs(), che era dichiarata con const
// dentro registerIpc(). Il test verifica che le funzioni usate da childEnv() siano davvero a livello di modulo.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
const lines = src.split(/\r?\n/);

/** Profondità di graffe all'inizio di ogni riga (0 = livello di modulo). */
function depths() {
  const out = [];
  let d = 0;
  for (const line of lines) {
    out.push(d);
    for (const ch of line) {
      if (ch === "{") d++;
      else if (ch === "}") d--;
    }
  }
  return out;
}
const depth = depths();
const declLine = (name) => lines.findIndex((l) => new RegExp(`^(const|let|var|function)\\s+${name}\\b`).test(l) || new RegExp(`^(const|let|var)\\s+${name}\\s*=`).test(l));

test("childEnv() e le funzioni che chiama sono dichiarate a livello di modulo", () => {
  for (const name of ["childEnv", "toolBinDirs", "detectAll", "inToolDirs"]) {
    const i = declLine(name);
    assert.ok(i >= 0, `${name} non è dichiarata in main.js`);
    assert.strictEqual(depth[i], 0, `${name} è dichiarata dentro una funzione (riga ${i + 1}): childEnv() non può usarla`);
  }
});

test("childEnv() non richiama toolBinDirs() mentre è in corso il rilevamento (niente ricorsione)", () => {
  const i = lines.findIndex((l) => /const extra = .*toolBinDirs\(\)/.test(l));
  assert.ok(i >= 0, "riga della PATH aggiunta da toolBinDirs non trovata");
  assert.match(lines[i], /inToolDirs \? \[\] : toolBinDirs\(\)/, "manca la guardia contro la ricorsione childEnv -> toolBinDirs -> detectAll -> childEnv");
  const g = lines.findIndex((l) => /inToolDirs = true/.test(l));
  assert.ok(g >= 0 && /finally \{ inToolDirs = false; \}/.test(lines.slice(g, g + 15).join("\n")), "il flag inToolDirs non viene ripristinato in finally");
});

test("nessun handler IPC ridichiara toolBinDirs/detectAll dentro registerIpc()", () => {
  const start = lines.findIndex((l) => /^function registerIpc\(\)/.test(l));
  assert.ok(start >= 0);
  for (let i = start; i < lines.length; i++) {
    assert.ok(!/^\s+const (toolBinDirs|detectAll)\s*=/.test(lines[i]), `ridichiarazione locale alla riga ${i + 1}`);
  }
});
