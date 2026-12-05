#!/usr/bin/env node
// Controllo di copertura delle traduzioni (CI): trova nei sorgenti le stringhe italiane destinate all'utente che
// il dizionario lib/lang/en.json non traduce. Fallisce se compaiono stringhe NUOVE senza traduzione rispetto alla
// baseline (test/i18n-baseline.json): le vecchie restano tollerate finche' non vengono tradotte (la baseline puo' solo
// diminuire: con --update la si riscrive, ma solo per ridurla).
// uso: node scripts/check-i18n.js [--update] [--list]
"use strict";
const fs = require("fs");
const path = require("path");
const i18n = require("../lib/i18n");

const ROOT = path.join(__dirname, "..");
const BASELINE = path.join(ROOT, "test", "i18n-baseline.json");
const FILES = [
  ...["main.js"],
  ...fs.readdirSync(path.join(ROOT, "src/renderer")).filter((f) => f.endsWith(".js")).map((f) => "src/renderer/" + f),
  ...fs.readdirSync(path.join(ROOT, "lib")).filter((f) => f.endsWith(".js") && !["i18n.js", "firmware.js", "startup.js"].includes(f)).map((f) => "lib/" + f),
];

// Contesti in cui una stringa letterale arriva all'utente: proprieta' text/title/placeholder/label/message/hint..., toast(...), throw new Error(...), dialog.
const CTX = /(?:\b(?:text|title|placeholder|label|message|hint|desc|detail|tooltip|error|warn|info)\s*:\s*|\b(?:toast|choiceDialog|promptDialog|alert|confirm)\s*\(\s*(?:[A-Za-z_.]+\s*,\s*)?|\bnew Error\s*\(\s*|\berrs\.push\s*\(\s*|\bwarnings\.push\s*\(\s*|\bmissing\.push\s*\([^)]*text:\s*)("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\$]|\\.)*`)/g;
const IT = /(?:\b(?:il|lo|la|le|gli|di|del|della|dei|delle|per|non|con|che|nel|nella|sul|sulla|una|un|sono|è|e'|puoi|prima|dopo|del|dal|dalla|manca|mancano|nessun|nessuna|trovato|trovata|errore|apri|compila|indica|scegli|verifica|installa|imposta)\b|[àèéìòù])/i;

function literals(text) {
  const out = new Set();
  let m;
  while ((m = CTX.exec(text))) {
    let s = m[1];
    const q = s[0]; s = s.slice(1, -1);
    s = s.replace(/\\n/g, "\n").replace(/\\(["'`\\])/g, "$1").replace(/\\u00e0/g, "à");
    if (q === "`" && /\$\{/.test(s)) continue;
    if (s.trim().length < 6 || !/\s/.test(s.trim())) continue; // una parola sola: sigle, nomi di campi
    if (!IT.test(s)) continue;
    out.add(s);
  }
  return out;
}

function scan() {
  i18n.setLang("en");
  const missing = new Set();
  for (const f of FILES) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) continue;
    for (const s of literals(fs.readFileSync(p, "utf8"))) if (i18n.tr(s) === s) missing.add(s);
  }
  return [...missing].sort();
}

function main() {
  const args = new Set(process.argv.slice(2));
  const now = scan();
  const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, "utf8")) : [];
  if (args.has("--init")) { fs.writeFileSync(BASELINE, JSON.stringify(now, null, 1) + "\n"); console.log(`baseline scritta: ${now.length} stringhe`); return 0; }
  const fresh = now.filter((s) => !base.includes(s));
  const fixed = base.filter((s) => !now.includes(s));
  if (args.has("--update")) { fs.writeFileSync(BASELINE, JSON.stringify(now.filter((s) => base.includes(s)), null, 1) + "\n"); console.log(`baseline ridotta a ${now.filter((s) => base.includes(s)).length} (tradotte: ${fixed.length})`); }
  if (args.has("--list")) for (const s of now) console.log(JSON.stringify(s));
  console.log(`stringhe senza traduzione: ${now.length} (baseline ${base.length}, nuove ${fresh.length}, ora tradotte ${fixed.length})`);
  if (fresh.length) { console.error("\nNUOVE stringhe italiane senza traduzione in lib/lang/en.json:\n" + fresh.map((s) => "  " + JSON.stringify(s)).join("\n")); return 1; }
  return 0;
}
if (require.main === module) process.exit(main());
module.exports = { scan, literals, FILES };
