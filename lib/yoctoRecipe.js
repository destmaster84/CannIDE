// Parser di ricette BitBake (.bb/.bbappend) con offset, per modifiche mirate che preservano il testo.
"use strict";

const LIST_VARS = /^(SRC_URI|DEPENDS|RDEPENDS|RRECOMMENDS|RPROVIDES|FILES|EXTRA_OECONF|EXTRA_OEMAKE|PACKAGECONFIG|IMAGE_INSTALL|EXTRA_IMAGE_FEATURES|INSANE_SKIP|FILESEXTRAPATHS|CFLAGS|LDFLAGS|COMPATIBLE_MACHINE)([:_].*)?$/;
const ASSIGN = /^(export\s+)?([A-Za-z0-9_${}.+:\-\/\[\]]+?)\s*(\?\?=|\?=|:=|\+=|=\+|\.=|=\.|=)\s*(["'])([\s\S]*)\4\s*$/d;
const FUNC = /^((?:python|fakeroot)\s+)*([A-Za-z0-9_${}:\-]+)?\s*\(\s*\)\s*\{\s*$/;

function parseRecipe(text) {
  const vars = [], inherits = [], functions = [], includes = [];
  // linee fisiche con offset
  const phys = [];
  let off = 0;
  for (const l of text.split("\n")) { phys.push({ s: off, t: l }); off += l.length + 1; }
  for (let i = 0; i < phys.length; i++) {
    const line = phys[i].t.replace(/\r$/, "");
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    // funzioni shell/python con parentesi graffe
    const fm = FUNC.exec(line);
    if (fm) {
      const startLine = i;
      let j = i + 1;
      while (j < phys.length && phys[j].t.replace(/\r$/, "") !== "}") j++;
      functions.push({ name: fm[2] || "(anonima)", python: /python/.test(line), start: phys[startLine].s, end: j < phys.length ? phys[j].s + 1 : text.length });
      i = j;
      continue;
    }
    if (/^def\s/.test(line)) { let j = i + 1; while (j < phys.length && (/^\s/.test(phys[j].t) || !phys[j].t.trim())) j++; i = j - 1; continue; }
    // linea logica con continuazioni
    let j = i;
    while (phys[j].t.replace(/\r$/, "").endsWith("\\") && j + 1 < phys.length) j++;
    const start = phys[i].s;
    const end = phys[j].s + phys[j].t.replace(/\r$/, "").length;
    const raw = text.slice(start, end);
    i = j;
    let m;
    if ((m = /^inherit\s+(.+)$/.exec(raw.trim()))) { inherits.push({ names: m[1].replace(/\\\r?\n/g, " ").replace(/\s#.*$/, "").split(/\s+/).filter(Boolean), start, end }); continue; }
    if ((m = /^(require|include)\s+(.+)$/.exec(raw.trim()))) { includes.push({ kind: m[1], file: m[2].trim() }); continue; }
    m = ASSIGN.exec(raw);
    if (m) {
      const [vs, ve] = m.indices[5];
      vars.push({ name: m[2], op: m[3], exported: !!m[1], words: m[5].replace(/\\\r?\n/g, " ").split(/\s+/).filter(Boolean), raw: m[5], start, end, valStart: start + vs, valEnd: start + ve });
    }
  }
  return { vars, inherits, functions, includes };
}

function formatValue(name, words) {
  if (words.length <= 1 && !/^(SRC_URI)$/.test(name)) return words[0] || "";
  if (words.length <= 1 && !LIST_VARS.test(name)) return words[0] || "";
  return ` \\\n${words.map((w) => `    ${w} \\\n`).join("")}`;
}

const isBlank = (s) => /^[ \t]*$/.test(s);
function removeRange(text, start, end) {
  const ls = text.lastIndexOf("\n", start - 1) + 1;
  if (isBlank(text.slice(ls, start))) start = ls;
  while (end < text.length && (text[end] === " " || text[end] === "\t")) end++;
  if (text[end] === "\r") end++;
  if (text[end] === "\n") end++;
  return { start, end, text: "" };
}

function setVar(v, words) { return { start: v.valStart, end: v.valEnd, text: formatValue(v.name, words) }; }
function deleteVar(text, v) { return removeRange(text, v.start, v.end); }

function insertPoint(text, parsed) {
  if (parsed.functions.length) return Math.min(...parsed.functions.map((f) => f.start));
  return text.length;
}

function addVar(text, parsed, name, op, words) {
  const at = insertPoint(text, parsed);
  const stmt = `${name} ${op} "${formatValue(name, words)}"\n`;
  if (at === text.length) return { start: at, end: at, text: (text.endsWith("\n") || !text ? "" : "\n") + stmt };
  return { start: at, end: at, text: stmt + "\n" };
}

function setInherits(text, parsed, names) {
  const stmt = names.length ? `inherit ${names.join(" ")}` : "";
  if (parsed.inherits.length) {
    const f = parsed.inherits[0], last = parsed.inherits[parsed.inherits.length - 1];
    if (!stmt) return removeRange(text, f.start, last.end);
    return { start: f.start, end: last.end, text: stmt };
  }
  if (!stmt) return { start: 0, end: 0, text: "" };
  const at = insertPoint(text, parsed);
  return { start: at, end: at, text: at === text.length ? (text.endsWith("\n") || !text ? "" : "\n") + stmt + "\n" : stmt + "\n\n" };
}

function apply(text, e) { return text.slice(0, e.start) + e.text + text.slice(e.end); }

function newRecipeText({ name, summary, license, srcUri, colon = true }) {
  const LIC = {
    MIT: "file://${COMMON_LICENSE_DIR}/MIT;md5=0835ade698e0bcf8506ecda2f7b4f302",
    "Apache-2.0": "file://${COMMON_LICENSE_DIR}/Apache-2.0;md5=89aea4e17d99a7cacdbeed46a0096b10",
    "GPL-2.0-only": "file://${COMMON_LICENSE_DIR}/GPL-2.0-only;md5=801f80980d171dd6425610833a22dbe6",
    CLOSED: "",
  };
  const lic = license in LIC ? license : "MIT";
  let t = `SUMMARY = "${summary || name}"\nLICENSE = "${lic}"\n`;
  if (LIC[lic]) t += `LIC_FILES_CHKSUM = "${LIC[lic]}"\n`;
  t += `\n`;
  if (srcUri) t += `SRC_URI = "${srcUri}"\n\n`;
  t += `S = "\${WORKDIR}"\n\ndo_install() {\n    :\n}\n`;
  return t;
}

function newBbappendText(name, colon = true) {
  return `FILESEXTRAPATHS${colon ? ":prepend" : "_prepend"} := "\${THISDIR}/\${PN}:"\n`;
}

/** Grafo delle dipendenze di una ricetta: DEPENDS, RDEPENDS, inherit e include richiesti. */
function dependencyGraph(recipe, { limit = 200 } = {}) {
  const id = recipe.name || "(ricetta)";
  const nodes = [{ id, label: id, kind: "recipe" }];
  const edges = [];
  const seen = new Set();
  const add = (to, kind) => { const k = id + ">" + to + ":" + kind; if (seen.has(k)) return; seen.add(k); nodes.push({ id: to, label: to, kind }); edges.push({ from: id, to, kind }); };
  const vars = new Map((recipe.vars || []).map((v) => [v.name, v.value]));
  for (const name of ["DEPENDS", "RDEPENDS", "RRECOMMENDS"]) {
    for (const v of (recipe.vars || []).filter((x) => x.name === name || x.name.startsWith(name + ":"))) {
      for (const dep of String(v.value || "").split(/\s+/).filter(Boolean)) add(dep.split("(")[0].replace(/^virtual\//, ""), name.toLowerCase());
    }
  }
  for (const i of recipe.inherits || []) add("class:" + i, "inherit");
  for (const i of recipe.includes || []) add(i, "include");
  void vars;
  return { nodes: nodes.slice(0, limit), edges: edges.filter((e) => nodes.slice(0, limit).some((n) => n.id === e.to)) };
}

module.exports = { parseRecipe, formatValue, setVar, deleteVar, addVar, setInherits, apply, newRecipeText, newBbappendText, LIST_VARS, dependencyGraph };
