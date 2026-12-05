// Bit di configurazione dei PIC: lettura dal file EDC (.PIC) del DFP Microchip e gestione dei "#pragma config" nei sorgenti.
"use strict";

const attr = (s, n) => { const m = new RegExp("(?:edc:)?" + n + "\\s*=\\s*\"([^\"]*)\"", "i").exec(s); return m ? unesc(m[1]) : ""; };
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const num = (s) => { const t = String(s || "").trim(); return /^0x/i.test(t) ? parseInt(t, 16) : /^\d+$/.test(t) ? parseInt(t, 10) : NaN; };
const lastNum = (s) => { const m = String(s || "").match(/0x[0-9a-f]+|\b\d+\b/gi); return m ? num(m[m.length - 1]) : NaN; };
const shiftOf = (mask) => { if (!mask) return 0; let s = 0; while (!((mask >> s) & 1)) s++; return s; };

/** Parsifica un EDC: {words:[{name, addr, def, fields:[{name, desc, mask, options:[{name, desc, value}]}]}]} */
function parseEdc(xml) {
  const words = [];
  let word = null, field = null;
  const re = /<(\/?)edc:(DCRDef|DCRFieldDef|DCRFieldSemantic)\b([^>]*?)(\/?)>/g;
  let m;
  while ((m = re.exec(String(xml)))) {
    const [, close, tag, a, selfClose] = m;
    if (close) { if (tag === "DCRDef") word = null; else if (tag === "DCRFieldDef") field = null; continue; }
    if (tag === "DCRDef") { word = { name: attr(a, "cname"), desc: attr(a, "desc"), addr: num(attr(a, "_addr")), def: num(attr(a, "default")), nzwidth: num(attr(a, "nzwidth")) || 16, fields: [] }; words.push(word); if (selfClose) word = null; }
    else if (tag === "DCRFieldDef" && word) {
      if (/^true$/i.test(attr(a, "ishidden"))) { if (!selfClose) field = { skip: true }; continue; }
      field = { name: attr(a, "cname"), desc: attr(a, "desc"), mask: num(attr(a, "mask")), options: [] };
      word.fields.push(field); if (selfClose) field = null;
    } else if (tag === "DCRFieldSemantic" && field && !field.skip) {
      const v = lastNum(attr(a, "when"));
      if (!Number.isNaN(v)) field.options.push({ name: attr(a, "cname"), desc: attr(a, "desc"), value: v });
    }
  }
  for (const w of words) w.fields = w.fields.filter((f) => f.name && f.options.length && !Number.isNaN(f.mask));
  return { words: words.filter((w) => w.fields.length) };
}

/** Opzione di default di un campo, dal valore predefinito della parola. */
function defaultOption(word, field) {
  if (Number.isNaN(word.def)) return field.options[0].name;
  const v = (word.def & field.mask) >>> shiftOf(field.mask);
  const o = field.options.find((x) => x.value === v) || field.options.find((x) => x.value === (word.def & field.mask));
  return (o || field.options[0]).name;
}
/** Selezione completa di default: {CAMPO: opzione} */
function defaults(edc) { const sel = {}; for (const w of edc.words) for (const f of w.fields) sel[f.name] = defaultOption(w, f); return sel; }
/** Valore della parola di configurazione risultante dalla selezione. */
function wordValue(word, sel) {
  let v = Number.isNaN(word.def) ? 0 : word.def;
  for (const f of word.fields) {
    const o = f.options.find((x) => x.name === sel[f.name]); if (!o) continue;
    const sh = shiftOf(f.mask);
    v = (v & ~f.mask) | ((o.value << sh) & f.mask);
  }
  return v >>> 0;
}

/** "#pragma config X = Y" presenti nel testo: {X: Y} (ultimo vince; supporta piu' voci sulla stessa riga separate da virgola). */
function parsePragmas(text) {
  const sel = {};
  for (const l of String(text).split(/\r?\n/)) {
    const m = /^\s*#\s*pragma\s+config\s+(.+?)\s*(?:\/\/.*|\/\*.*)?$/.exec(l); if (!m) continue;
    for (const p of m[1].split(",")) { const kv = /^\s*(\w+)\s*=\s*(\w+)\s*$/.exec(p); if (kv) sel[kv[1]] = kv[2]; }
  }
  return sel;
}
/** Riscrive i pragma nel testo: aggiorna le voci presenti, accoda le mancanti dopo l'ultimo pragma (o in testa). */
function applyPragmas(text, sel, eol = "\n") {
  const lines = String(text).split(/\r?\n/);
  const done = new Set(); let last = -1;
  const out = [];
  for (const l of lines) {
    const m = /^(\s*#\s*pragma\s+config\s+)(\w+)\s*=\s*(\w+)(.*)$/.exec(l);
    if (m && !m[4].includes(",")) {
      if (sel[m[2]] === undefined) { out.push(l); last = out.length - 1; continue; }
      if (done.has(m[2])) continue; // duplicato
      done.add(m[2]); out.push(`${m[1]}${m[2]} = ${sel[m[2]]}${m[4]}`); last = out.length - 1; continue;
    }
    if (/^\s*#\s*pragma\s+config\b/.test(l)) last = out.length;
    out.push(l);
  }
  const missing = Object.keys(sel).filter((k) => !done.has(k) && !new RegExp("^\\s*#\\s*pragma\\s+config\\b.*\\b" + k + "\\s*=").test(lines.join("\n")));
  const add = missing.map((k) => `#pragma config ${k} = ${sel[k]}`);
  if (add.length) { let at = last >= 0 ? last + 1 : 0;
    if (last < 0) { for (let i = 0; i < Math.min(out.length, 40); i++) if (/^\s*#\s*include\b/.test(out[i])) at = i + 1; } out.splice(at, 0, ...add); }
  return out.join(eol);
}

module.exports = { parseEdc, defaults, defaultOption, wordValue, parsePragmas, applyPragmas, shiftOf };
