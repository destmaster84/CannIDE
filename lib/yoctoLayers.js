// Gestione di bblayers.conf: lettura/scrittura della variabile BBLAYERS e controlli di compatibilita.
"use strict";

const RE = /^[ \t]*(BBLAYERS)[ \t]*(\?\?=|\?=|:=|\+=|=\+|=)[ \t]*(["'])([\s\S]*?)\3[ \t]*$/dm;
const RE_G = /^[ \t]*BBLAYERS[ \t]*(\?\?=|\?=|:=|\+=|=\+|=)[ \t]*(["'])([\s\S]*?)\2[ \t]*$/gm;

function findBblayers(text) {
  const out = [];
  RE_G.lastIndex = 0;
  let m;
  while ((m = RE_G.exec(text))) {
    const entries = m[3].replace(/\\\r?\n/g, " ").split(/\s+/).filter(Boolean);
    out.push({ start: m.index, end: m.index + m[0].length, op: m[1], entries });
  }
  return out;
}

function render(entries, op = "?=") {
  return `BBLAYERS ${op} " \\\n${entries.map((e) => `  ${e} \\\n`).join("")}"`;
}

/** Imposta le entry dell'ultima assegnazione BBLAYERS (la piu' influente); se manca ne crea una. */
function setEntries(text, entries) {
  const found = findBblayers(text);
  if (!found.length) return text.replace(/\s*$/, "\n\n") + render(entries) + "\n";
  const f = found[found.length - 1];
  const op = f.op === "+=" || f.op === "=+" ? "?=" : f.op;
  return text.slice(0, f.start) + render(entries, op) + text.slice(f.end);
}

function currentEntries(text) {
  // Se ci sono piu' assegnazioni cumulative le uniamo in ordine.
  return findBblayers(text).flatMap((f) => f.entries);
}

function addLayer(text, p) {
  const cur = currentEntries(text);
  return cur.includes(p) ? text : mergeAll(text, [...cur, p]);
}
function removeLayer(text, p) {
  return mergeAll(text, currentEntries(text).filter((e) => e !== p));
}
function moveLayer(text, p, dir) {
  const cur = currentEntries(text);
  const i = cur.indexOf(p), j = i + dir;
  if (i < 0 || j < 0 || j >= cur.length) return text;
  [cur[i], cur[j]] = [cur[j], cur[i]];
  return mergeAll(text, cur);
}

// Se ci sono piu' assegnazioni, le rimuove tutte tranne l'ultima e mette tutto li'.
function mergeAll(text, entries) {
  const found = findBblayers(text);
  for (let i = found.length - 2; i >= 0; i--) {
    const f = found[i];
    let e = f.end;
    if (text[e] === "\n") e++;
    text = text.slice(0, f.start) + text.slice(e);
  }
  return setEntries(text, entries);
}

/** layers: output di scanLayer. Ritorna elenco di avvisi leggibili. */
function compatReport(layers) {
  const warns = [];
  const colls = new Set(layers.map((l) => l.collection));
  const withSeries = layers.filter((l) => l.series.length);
  if (withSeries.length > 1) {
    let common = new Set(withSeries[0].series);
    for (const l of withSeries.slice(1)) common = new Set(l.series.filter((s) => common.has(s)));
    if (!common.size) warns.push("Nessuna serie Yocto in comune tra i layer: " + withSeries.map((l) => `${l.collection} [${l.series.join(",")}]`).join("; "));
    else for (const l of withSeries) if (!l.series.some((s) => common.has(s))) warns.push(`${l.collection}: serie incompatibile`);
  }
  for (const l of layers) for (const d of l.depends || []) if (!colls.has(d) && d !== "core") warns.push(`${l.collection} dipende da "${d}", non presente in bblayers.conf`);
  return warns;
}

module.exports = { findBblayers, currentEntries, setEntries, addLayer, removeLayer, moveLayer, compatReport };
