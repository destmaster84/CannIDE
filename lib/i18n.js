// Motore di localizzazione, usato sia dal processo principale sia dal renderer (via esbuild).
//
// Modello: il testo sorgente dell'interfaccia e' in italiano (lingua "it", nessuna traduzione necessaria).
//  - lang/en.json   : italiano -> inglese (lingua predefinita dell'app)
//  - lang/<xx>.json : inglese  -> lingua xx   (per aggiungere una lingua: nuovo file + riga in LANGUAGES)
// Le chiavi possono contenere "{}": segnaposto di un valore interpolato (nella traduzione "{}" o "{0}", "{1}"...).
"use strict";
const base = require("./lang/en.json");

const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "it", name: "Italiano" },
];
const PACKS = {}; // codice -> { inglese: tradotto }  (le lingue aggiuntive si registrano con registerPack)
let lang = "en";

const WS = /^(\s*)([\s\S]*?)(\s*)$/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function fill(tpl, args) {
  let i = 0;
  return tpl.replace(/\{(\d*)\}/g, (_m, n) => { const v = args[n === "" ? i++ : Number(n)]; return v === undefined ? "" : v; });
}

function makeEngine(map) {
  const exact = new Map(), pats = [], prefixes = [];
  for (const [k, v] of Object.entries(map)) {
    if (!k.includes("{}")) {
      exact.set(k.trim(), v.trim());
      if (k.length >= 4 && /[:(\-–—,]\s*$|\s$/.test(k)) prefixes.push([k, v]);
      continue;
    }
    const kt = k.trim();
    if (kt.replace(/\{\}/g, "").trim().length < 3) continue;
    pats.push({ re: new RegExp("^" + kt.split("{}").map(esc).join("([\\s\\S]+?)") + "$"), v: v.trim(), len: kt.length });
  }
  pats.sort((a, b) => b.len - a.len);
  prefixes.sort((a, b) => b[0].length - a[0].length);
  const cache = new Map();
  const sub = (s) => (s.length < 60 && exact.has(s) ? exact.get(s) : s);
  function core(s, depth) {
    if (exact.has(s)) return exact.get(s);
    for (const p of pats) { const m = p.re.exec(s); if (m) return fill(p.v, m.slice(1).map(sub)); }
    if (depth < 2) {
      if (s.includes("\n")) { // testo su piu' righe: riga per riga
        const parts = s.split("\n"); let any = false;
        const out = parts.map((l) => { const r = line(l, depth + 1); if (r !== null) any = true; return r === null ? l : r; });
        if (any) return out.join("\n");
      }
      for (const [k, v] of prefixes) if (s.length > k.length && s.startsWith(k)) { const rest = line(s.slice(k.length), depth + 1); return v + (rest === null ? s.slice(k.length) : rest); }
    }
    return null;
  }
  function line(s, depth) { const m = WS.exec(s); if (!m[2]) return null; const r = core(m[2], depth); return r === null ? null : m[1] + r + m[3]; }
  return (s) => {
    if (cache.has(s)) return cache.get(s);
    const r = line(s, 0);
    if (cache.size > 20000) cache.clear();
    cache.set(s, r);
    return r;
  };
}

let toEn = makeEngine(base), toLang = null;

function setLang(code) {
  lang = LANGUAGES.some((l) => l.code === code) ? code : "en";
  toLang = PACKS[lang] ? makeEngine(PACKS[lang]) : null;
  return lang;
}
function registerPack(code, map) { PACKS[code] = map; if (lang === code) setLang(code); }
const getLang = () => lang;
/** Aggiunge traduzioni italiano -> inglese (usato dai moduli che portano le proprie stringhe). */
function extend(map) { Object.assign(base, map); toEn = makeEngine(base); }

/** Traduce una stringa sorgente (italiano) nella lingua attiva. Se manca la traduzione restituisce l'originale. */
function tr(s, ...args) {
  if (typeof s !== "string" || !s) return s;
  let out = s;
  if (lang !== "it") {
    const en = toEn(s);
    out = en === null ? s : en;
    if (toLang) { const x = toLang(out); if (x !== null) out = x; }
  }
  return args.length ? fill(out, args) : out;
}

module.exports = { tr, setLang, getLang, registerPack, extend, LANGUAGES, _base: base };
