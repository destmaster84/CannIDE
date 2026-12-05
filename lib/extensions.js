// Estensioni in stile VS Code: ricerca/installazione/aggiornamento da Open VSX (o da un file .vsix) e uso dei contributi
// dichiarativi (temi colore e snippet). Il codice JavaScript delle estensioni NON gira qui: viene eseguito solo dall'extension host
// (lib/exthost, in un utilityProcess separato), e solo per le estensioni che l'utente ha approvato (id + versione + sha256 del contenuto).
// Questo modulo si limita a scaricare, verificare (https, sha256, limiti dello zip) e installare i file.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const https = require("https");
const http = require("http");
const { isAllowedExtUrl } = require("./security");

const DEFAULT_REGISTRY = "https://open-vsx.org";
const MAX_DOWNLOAD = 200 * 1024 * 1024;

// ---------- zip (lettore minimo: directory centrale + inflate) ----------
// Limiti contro le "zip bomb" (un .vsix scaricato o scelto dall'utente non e' fidato): la dimensione dichiarata nello zip
// non viene creduta, l'inflate e' limitato a quanto dichiarato e il totale e' limitato per pacchetto.
const ZIP_LIMITS = {
  maxEntries: 20000,                 // numero di voci
  maxEntryBytes: 128 * 1024 * 1024,  // singolo file decompresso
  maxTotalBytes: 512 * 1024 * 1024,  // somma dei file decompressi
  maxRatio: 1000,                    // rapporto di compressione tollerato per file > 1 MB
};

function readZip(buf, limits = {}) {
  const L = { ...ZIP_LIMITS, ...limits };
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("file .vsix non valido (non e' uno zip)");
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (n > L.maxEntries) throw new Error(`zip con troppe voci (${n} > ${L.maxEntries})`);
  const out = [];
  let total = 0;
  for (let k = 0; k < n; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("zip danneggiato");
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    if (p + 46 + nl > buf.length) throw new Error("zip danneggiato");
    const name = buf.toString("utf8", p + 46, p + 46 + nl);
    p += 46 + nl + el + cl;
    if (name.endsWith("/")) continue;
    if (csize === 0xffffffff || usize === 0xffffffff || off === 0xffffffff) throw new Error("zip64 non supportato: " + name);
    if (method !== 0 && method !== 8) throw new Error(`metodo di compressione ${method} non supportato: ${name}`);
    if (usize > L.maxEntryBytes) throw new Error(`file troppo grande nel pacchetto: ${name} (${usize} byte)`);
    if (usize > 1024 * 1024 && usize / Math.max(1, csize) > L.maxRatio) throw new Error(`rapporto di compressione sospetto: ${name}`);
    total += usize;
    if (total > L.maxTotalBytes) throw new Error("pacchetto troppo grande una volta decompresso");
    if (off + 30 > buf.length) throw new Error("zip danneggiato");
    const lnl = buf.readUInt16LE(off + 26), lel = buf.readUInt16LE(off + 28), start = off + 30 + lnl + lel;
    if (start + csize > buf.length) throw new Error("zip danneggiato (dati oltre la fine del file)");
    out.push({
      name, usize,
      data: () => {
        const raw = buf.subarray(start, start + csize);
        if (method === 0) {
          if (csize !== usize) throw new Error("zip danneggiato (dimensioni incoerenti): " + name);
          return Buffer.from(raw);
        }
        let r;
        try { r = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, usize) }); }
        catch (e) { throw new Error(`dati compressi non validi o piu' grandi del dichiarato: ${name}`); }
        if (r.length !== usize) throw new Error("zip danneggiato (dimensione decompressa diversa dal dichiarato): " + name);
        return r;
      },
    });
  }
  return out;
}

const stripJsonc = (t) => {
  let out = "", i = 0, str = false;
  t = t.replace(/^﻿/, "");
  while (i < t.length) {
    const c = t[i];
    if (str) { out += c; if (c === "\\") { out += t[i + 1] || ""; i += 2; continue; } if (c === '"') str = false; i++; continue; }
    if (c === '"') { str = true; out += c; i++; continue; }
    if (c === "/" && t[i + 1] === "/") { while (i < t.length && t[i] !== "\n") i++; continue; }
    if (c === "/" && t[i + 1] === "*") { i += 2; while (i < t.length && !(t[i] === "*" && t[i + 1] === "/")) i++; i += 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
};
const parseJsonc = (t) => JSON.parse(stripJsonc(String(t)));

// ---------- versioni ----------
function cmpVersion(a, b) {
  const pa = String(a).split(/[.+-]/).map((x) => parseInt(x, 10) || 0), pb = String(b).split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}

// ---------- rete ----------
function getBuffer(url, { max = MAX_DOWNLOAD, redirects = 5, timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    // Solo https (http ammesso verso loopback): un registro configurato male o un reindirizzamento non puo' abbassare la sicurezza.
    if (!isAllowedExtUrl(url)) return reject(new Error("connessione non sicura rifiutata (serve https): " + url));
    const mod = url.startsWith("https:") ? https : http;
    const req = mod.get(url, { headers: { "User-Agent": "CannIDE", Accept: "application/json, */*" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (!redirects) return reject(new Error("troppi reindirizzamenti"));
        const next = new URL(res.headers.location, url).toString();
        if (url.startsWith("https:") && !next.startsWith("https:")) return reject(new Error("reindirizzamento da https a http rifiutato"));
        return resolve(getBuffer(next, { max, redirects: redirects - 1, timeout }));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`il server ha risposto ${res.statusCode} per ${url}`)); }
      const parts = []; let n = 0;
      res.on("data", (d) => { n += d.length; if (n > max) { req.destroy(new Error("file troppo grande")); return; } parts.push(d); });
      res.on("end", () => resolve(Buffer.concat(parts)));
      res.on("error", reject);
    });
    req.setTimeout(timeout, () => req.destroy(new Error("tempo scaduto: nessuna risposta dal server")));
    req.on("error", reject);
  });
}
const getJson = async (url) => JSON.parse((await getBuffer(url, { max: 20 * 1024 * 1024 })).toString("utf8"));

const normalize = (e) => ({
  id: `${e.namespace}.${e.name}`, publisher: e.namespace, name: e.name, version: e.version,
  displayName: e.displayName || e.name, description: e.description || "", downloads: e.downloadCount || 0, rating: e.averageRating || null,
  icon: e.files && e.files.icon || null, download: e.files && e.files.download || null, sha256Url: e.files && e.files.sha256 || null, url: e.url || null,
});

function createManager({ dir, registry = DEFAULT_REGISTRY, getDisabled = () => [] }) {
  const reg = typeof registry === "function" ? registry : () => registry;
  const rbase = () => String(reg() || DEFAULT_REGISTRY).replace(/\/+$/, "");

  async function search(query, { size = 30, offset = 0 } = {}) {
    const u = `${rbase()}/api/-/search?query=${encodeURIComponent(query || "")}&size=${size}&offset=${offset}&sortBy=relevance&sortOrder=desc`;
    const j = await getJson(u);
    return { total: j.totalSize || 0, items: (j.extensions || []).map(normalize) };
  }
  async function latest(id) {
    const [ns, name] = id.split(".");
    if (!ns || !name) throw new Error("identificatore non valido: " + id);
    return normalize(await getJson(`${rbase()}/api/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`));
  }

  /** Installa da buffer .vsix: estrae `extension/` in <dir>/<id>-<versione> e toglie le versioni precedenti. */
  function installBuffer(buf) {
    const entries = readZip(buf);
    const pj = entries.find((e) => e.name === "extension/package.json");
    if (!pj) throw new Error("il pacchetto non contiene extension/package.json");
    const m = JSON.parse(pj.data().toString("utf8"));
    if (!m.publisher || !m.name || !m.version) throw new Error("package.json senza publisher, name o version");
    const id = `${m.publisher}.${m.name}`.toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || !/^[0-9A-Za-z.+-]+$/.test(m.version)) throw new Error("identificatore o versione non validi");
    const target = path.join(dir, `${id}-${m.version}`);
    const tmp = target + ".tmp";
    fs.rmSync(tmp, { recursive: true, force: true });
    try {
      for (const e of entries) {
        if (!e.name.startsWith("extension/")) continue;
        const rel = e.name.slice("extension/".length);
        const dest = path.resolve(tmp, rel);
        if (!dest.startsWith(path.resolve(tmp) + path.sep)) throw new Error("percorso non sicuro nel pacchetto: " + e.name); // zip-slip
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, e.data());
      }
    } catch (err) { fs.rmSync(tmp, { recursive: true, force: true }); throw err; }
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(tmp, target);
    for (const old of fs.readdirSync(dir)) if (old !== path.basename(target) && old.startsWith(id + "-") && /^\d/.test(old.slice(id.length + 1))) fs.rmSync(path.join(dir, old), { recursive: true, force: true });
    return describe(target);
  }
  async function install(id) {
    const e = await latest(id);
    if (!e.download) throw new Error("nessun pacchetto scaricabile per " + id);
    const buf = await getBuffer(e.download);
    // Open VSX pubblica lo sha256 del pacchetto: se c'e', deve coincidere (protegge da corruzione e da download manomessi).
    if (e.sha256Url) {
      const want = (await getBuffer(e.sha256Url, { max: 4096 })).toString("utf8").trim().split(/\s+/)[0].toLowerCase();
      const got = require("crypto").createHash("sha256").update(buf).digest("hex");
      if (!/^[0-9a-f]{64}$/.test(want) || want !== got) throw new Error("hash del pacchetto non corrispondente: installazione annullata");
    }
    return installBuffer(buf);
  }
  const installFile = (file) => installBuffer(fs.readFileSync(file));

  function describe(folder) {
    const m = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
    const c = m.contributes || {};
    const id = `${m.publisher}.${m.name}`.toLowerCase();
    let nls = {};
    try { nls = JSON.parse(fs.readFileSync(path.join(folder, "package.nls.json"), "utf8")); } catch (e) { /* senza traduzioni */ }
    const loc = (x) => (typeof x === "string" && /^%(.*)%$/.test(x) ? (nls[x.slice(1, -1)] && (nls[x.slice(1, -1)].message || nls[x.slice(1, -1)])) || x.slice(1, -1) : x);
    return {
      id, folder, version: m.version, publisher: m.publisher, name: m.name, displayName: loc(m.displayName) || m.name, description: loc(m.description) || "",
      icon: m.icon && fs.existsSync(path.join(folder, m.icon)) ? path.join(folder, m.icon) : null,
      hasCode: !!(m.main || m.browser), disabled: getDisabled().includes(id),
      themes: (c.themes || []).map((t) => ({ label: loc(t.label || t.id), uiTheme: t.uiTheme || "vs-dark", path: t.path })),
      snippets: (c.snippets || []).map((s) => ({ language: s.language, path: s.path })),
      grammars: (c.grammars || []).length, commands: (c.commands || []).length, cmds: (c.commands || []).map((x) => ({ command: x.command, title: loc(x.title) || x.command, category: loc(x.category) || "" })), activationEvents: m.activationEvents || [], engine: (m.engines && m.engines.vscode) || "", languages: (c.languages || []).length,
    };
  }
  function list() {
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const d of fs.readdirSync(dir)) {
      if (d.endsWith(".tmp") || !fs.existsSync(path.join(dir, d, "package.json"))) continue;
      try { out.push(describe(path.join(dir, d))); } catch (e) { /* cartella danneggiata: ignorata */ }
    }
    return out.sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
  function uninstall(id) {
    id = String(id).toLowerCase();
    let n = 0;
    for (const e of list()) if (e.id === id) { fs.rmSync(e.folder, { recursive: true, force: true }); n++; }
    if (!n) throw new Error("estensione non installata: " + id);
    return n;
  }
  async function updates() {
    const out = [], errors = [];
    await Promise.all(list().map(async (e) => {
      try { const l = await latest(e.id); if (cmpVersion(l.version, e.version) > 0) out.push({ id: e.id, from: e.version, to: l.version }); } catch (err) { errors.push(`${e.id}: ${err.message}`); }
    }));
    return { updates: out, errors };
  }

  // ---------- contributi ----------
  const find = (id) => list().find((e) => e.id === String(id).toLowerCase());
  function loadTheme(file, depth = 0) {
    const j = parseJsonc(fs.readFileSync(file, "utf8"));
    if (j.include && depth < 4) {
      const inc = loadTheme(path.resolve(path.dirname(file), j.include), depth + 1);
      return { colors: { ...inc.colors, ...(j.colors || {}) }, tokenColors: [...(inc.tokenColors || []), ...(j.tokenColors || [])], type: j.type || inc.type };
    }
    return { colors: j.colors || {}, tokenColors: j.tokenColors || (Array.isArray(j.settings) ? j.settings : []), type: j.type };
  }
  /** Tema colore -> variabili CSS di CannIDE. themeId = "publisher.name::Etichetta". */
  function themeVars(themeId) {
    const [id, label] = String(themeId).split("::");
    const e = find(id);
    if (!e) throw new Error("estensione non trovata: " + id);
    const t = e.themes.find((x) => x.label === label) || e.themes[0];
    if (!t) throw new Error("l'estensione non contiene temi colore");
    const file = path.resolve(e.folder, t.path);
    if (!file.startsWith(path.resolve(e.folder) + path.sep)) throw new Error("percorso del tema non sicuro");
    return themeToVars(loadTheme(file), t.uiTheme);
  }
  return { search, latest, install, installBuffer, installFile, list, uninstall, updates, themeVars, snippets: (id) => snippetsOf(find(id)), allSnippets: () => list().filter((e) => !e.disabled).flatMap(snippetsOf), describe };
}

const COLOR_MAP = {
  "editor.background": "bg-editor", "editor.foreground": "fg", "editorGutter.background": "bg-gutter", "sideBar.background": "bg-side",
  "editorCursor.foreground": "caret", "editor.selectionBackground": "selection", "editor.lineHighlightBackground": "active-line", "editor.findMatchHighlightBackground": "match",
  "focusBorder": "accent", "button.background": "accent",
};
const SCOPES = [
  ["tok-comment", ["comment"]], ["tok-string", ["string"]], ["tok-number", ["constant.numeric", "constant"]], ["tok-keyword", ["keyword.control", "keyword", "storage.modifier", "storage"]],
  ["tok-type", ["entity.name.type", "storage.type", "support.type", "entity.name.class"]], ["tok-func", ["entity.name.function", "support.function"]],
  ["tok-meta", ["meta.preprocessor", "keyword.control.directive"]], ["tok-prop", ["variable.other.property", "support.type.property-name", "meta.property-name"]],
  ["tok-var", ["variable"]], ["tok-punct", ["keyword.operator", "punctuation"]], ["tok-error", ["invalid"]],
];
const to6 = (c) => { c = String(c || "").trim(); if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c)) return c.slice(0, 7).toLowerCase(); if (/^#[0-9a-f]{3,4}$/i.test(c)) return "#" + [...c.slice(1, 4)].map((x) => x + x).join("").toLowerCase(); return null; };
function themeToVars(theme, uiTheme) {
  const vars = {};
  for (const [k, v] of Object.entries(COLOR_MAP)) { const c = to6(theme.colors[k]); if (c && !(vars[v] && k === "button.background")) vars[v] = c; }
  const find1 = (scope) => {
    let best = null;
    for (const r of theme.tokenColors || []) {
      const scopes = Array.isArray(r.scope) ? r.scope : String(r.scope || "").split(",").map((s) => s.trim());
      if (scopes.some((s) => s === scope) && r.settings && r.settings.foreground) best = r.settings.foreground;
    }
    return to6(best);
  };
  for (const [v, scopes] of SCOPES) for (const s of scopes) { const c = find1(s); if (c) { vars[v] = c; break; } }
  const base = /light|^vs$/i.test(uiTheme || "") || theme.type === "light" ? "light" : "dark";
  if (!vars.bg && vars["bg-editor"]) vars.bg = vars["bg-side"] || vars["bg-editor"];
  return { base, vars };
}

/** Converte la sintassi degli snippet di VS Code in quella di CodeMirror. */
function convertSnippetBody(body) {
  let s = Array.isArray(body) ? body.join("\n") : String(body || "");
  s = s.replace(/\$\{(\d+)\|([^}|]*)(?:\|[^}]*)?\|\}/g, (m, n, first) => "${" + n + ":" + first.split(",")[0] + "}"); // scelte: prima opzione
  s = s.replace(/\$\{([A-Z_]+)(?::([^}]*))?\}|\$([A-Z_][A-Z_0-9]*)/g, (m, a, def) => (def !== undefined ? def : ""));  // variabili (TM_FILENAME...): valore predefinito o vuoto
  s = s.replace(/\$0|\$\{0\}/g, "${}");
  const defs = {};
  for (const m of s.matchAll(/\$\{(\d+):([^}]*)\}/g)) if (!(m[1] in defs)) defs[m[1]] = m[2];
  // CodeMirror non ripete il testo predefinito nei campi collegati: lo si scrive in ogni riferimento
  s = s.replace(/\$(\d+)/g, (m, n) => (n in defs ? "${" + n + ":" + defs[n] + "}" : "${" + n + "}"));
  return s;
}
function snippetsOf(e) {
  if (!e || e.disabled) return [];
  const out = [];
  for (const sn of e.snippets) {
    try {
      const file = path.resolve(e.folder, sn.path);
      if (!file.startsWith(path.resolve(e.folder) + path.sep)) continue;
      const j = parseJsonc(fs.readFileSync(file, "utf8"));
      for (const [name, d] of Object.entries(j)) {
        const prefixes = [].concat(d.prefix || []);
        for (const prefix of prefixes) out.push({ ext: e.id, language: sn.language || null, name, prefix, description: d.description || "", body: convertSnippetBody(d.body) });
      }
    } catch (err) { /* snippet illeggibile: ignorato */ }
  }
  return out;
}

module.exports = { createManager, readZip, ZIP_LIMITS, parseJsonc, cmpVersion, convertSnippetBody, themeToVars, DEFAULT_REGISTRY };
