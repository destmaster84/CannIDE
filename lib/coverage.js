// Copertura del codice con gcov (JSON, gcc >= 9): unisce i conteggi di tutti i .gcda di una cartella di build.
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

/** Estrae i documenti JSON (uno per riga) prodotti da `gcov --json-format --stdout`. */
function parseGcov(text) {
  const docs = [];
  for (const l of String(text).split(/\r?\n/)) { const t = l.trim(); if (t[0] !== "{") continue; try { docs.push(JSON.parse(t)); } catch (e) { /* riga non JSON */ } }
  return docs;
}

/** Unisce i documenti: {absFile: {line: count}} per i soli file sotto root (esclusi sistema e cartelle indicate). */
function merge(docs, root, { exclude = [] } = {}) {
  const out = new Map();
  const rootN = path.resolve(root);
  for (const d of docs) {
    const cwd = d.current_working_directory || root;
    for (const f of d.files || []) {
      const abs = path.resolve(cwd, f.file);
      if (!(abs === rootN || abs.startsWith(rootN + path.sep))) continue;
      const rel = path.relative(rootN, abs).split(path.sep);
      if (rel.some((p) => exclude.includes(p))) continue;
      const m = out.get(abs) || new Map();
      for (const ln of f.lines || []) m.set(ln.line_number, (m.get(ln.line_number) || 0) + (ln.count || 0));
      out.set(abs, m);
    }
  }
  return out;
}

/** [{file, lines:{n:count}, covered, total, pct}] ordinato per file + totale. */
function summarize(merged) {
  const files = [];
  let c = 0, t = 0;
  for (const [file, m] of merged) {
    let cov = 0; for (const v of m.values()) if (v > 0) cov++;
    files.push({ file, lines: Object.fromEntries(m), covered: cov, total: m.size, pct: m.size ? Math.round((cov / m.size) * 1000) / 10 : 100 });
    c += cov; t += m.size;
  }
  files.sort((a, b) => a.file.localeCompare(b.file));
  return { files, covered: c, total: t, pct: t ? Math.round((c / t) * 1000) / 10 : 0 };
}

function findGcda(dir, acc = []) {
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return acc; }
  for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory()) findGcda(p, acc); else if (e.name.endsWith(".gcda")) acc.push(p); }
  return acc;
}

/** Esegue gcov su tutti i .gcda di buildDir e ritorna il riepilogo. Lancia Error se non ci sono dati. */
function collect({ buildDir, root, gcov = "gcov", exclude = ["tests", "test", "build", "rtos", "third_party"] }) {
  const gcdas = findGcda(buildDir);
  if (!gcdas.length) throw new Error("Nessun dato di copertura (.gcda): compila con --coverage ed esegui i test");
  const docs = [];
  for (const g of gcdas) {
    const r = spawnSync(gcov, ["--json-format", "--stdout", g], { cwd: path.dirname(g), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.error) throw new Error("gcov non trovato: installa gcc");
    docs.push(...parseGcov(r.stdout));
  }
  return summarize(merge(docs, root, { exclude }));
}

/** Rimuove i contatori di una build precedente, cosi' la copertura riflette solo l'ultima esecuzione. */
function clean(buildDir) { for (const g of findGcda(buildDir)) { try { fs.unlinkSync(g); } catch (e) { /* ignorato */ } } }

module.exports = { parseGcov, merge, summarize, collect, clean, findGcda };
