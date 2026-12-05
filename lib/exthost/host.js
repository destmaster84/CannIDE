"use strict";
// Extension host di CannIDE: processo Node separato che carica il codice delle estensioni VS Code (campo "main")
// e fornisce loro un sottoinsieme dell'API `vscode`. Parla col processo principale tramite IPC (process.send).
// Non e' VS Code: webview, viste ad albero, debug adapter, SCM, test e notebook NON sono implementati (vedi README).
const fs = require("fs");
const path = require("path");
const Module = require("module");
const T = require("./types");
const { Disposable, EventEmitter, CancellationTokenSource, Position, Range, Selection, Uri } = T;

const VERSION = "1.90.0"; // versione dell'API di VS Code che dichiariamo
const core = { exts: new Map(), docs: new Map(), commands: new Map(), providers: [], pending: new Map(), rid: 0, user: {}, defaults: {}, builtin: {}, folders: [], activeUri: null, selections: [], app: {}, apis: new Map(), unsupported: new Set(), stateDir: "", wsKey: "", seq: 0 };
// Canale verso il processo principale: in un utilityProcess di Electron si usa process.parentPort, altrimenti l'IPC di Node (fork).
const parentPort = process.parentPort || null;
const send = (m) => { try { if (parentPort) parentPort.postMessage(m); else if (process.send) process.send(m); } catch (e) { /* canale chiuso */ } };
const log = (level, ext, msg) => send({ t: "log", level, ext, msg: String(msg) });
for (const lv of ["log", "info", "warn", "error", "debug"]) console[lv] = (...a) => log(lv === "log" || lv === "debug" ? "info" : lv, "", a.map((x) => (typeof x === "string" ? x : (x && x.stack) || JSON.stringify(x))).join(" "));

function request(kind, payload, timeout = 0) {
  return new Promise((resolve, reject) => {
    const rid = ++core.rid; let to = null;
    core.pending.set(rid, { resolve: (v) => { clearTimeout(to); resolve(v); }, reject: (e) => { clearTimeout(to); reject(e); } });
    if (timeout) to = setTimeout(() => { core.pending.delete(rid); reject(new Error("timeout: " + kind)); }, timeout);
    send({ t: "req", rid, kind, ...payload });
  });
}
const ser = (v) => { try { return v === undefined ? null : JSON.parse(JSON.stringify(v)); } catch (e) { return null; } };
const pos = (p) => ({ line: p.line, character: p.character });
const rng = (r) => ({ start: pos(r.start), end: pos(r.end) });
const toRange = (r) => new Range(new Position(r.start.line, r.start.character), new Position(r.end.line, r.end.character));
const toPos = (p) => new Position(p.line, p.character);
const fileUri = (p) => (/^[a-z][a-z0-9+.-]+:\/\//i.test(p) ? Uri.parse(p) : Uri.file(p));
const key = (u) => (u instanceof Uri ? u : fileUri(String(u))).toString();

// ---------- documenti ----------
const langOf = (file) => {
  const base = path.basename(file); const ex = base.includes(".") ? base.split(".").pop().toLowerCase() : "";
  for (const e of core.exts.values()) for (const l of e.pkg.contributes && e.pkg.contributes.languages || []) {
    if ((l.filenames || []).includes(base) || (l.extensions || []).some((x) => base.toLowerCase().endsWith(x.toLowerCase()))) return l.id;
  }
  return T.LANG_BY_NAME[base] || T.LANG_BY_EXT[ex] || "plaintext";
};
class TextDocument {
  constructor(uri, languageId, version, text, dirty) { this.uri = uri; this.languageId = languageId; this.version = version; this.isDirty = !!dirty; this.isClosed = false; this.eol = /\r\n/.test(text) ? 2 : 1; this._text = text; this._ls = null; this.encoding = "utf8"; }
  get fileName() { return this.uri.fsPath; } get isUntitled() { return this.uri.scheme === "untitled"; }
  _lines() { return this._ls || (this._ls = this._text.split(/\r\n|\r|\n/)); }
  _set(text, version) { this._text = text; this._ls = null; this.version = version; }
  get lineCount() { return this._lines().length; }
  lineAt(a) {
    const n = typeof a === "number" ? a : a.line; const ls = this._lines();
    if (n < 0 || n >= ls.length) throw new Error("Illegal value for `line`");
    const text = ls[n]; const r = new Range(n, 0, n, text.length);
    return { lineNumber: n, text, range: r, rangeIncludingLineBreak: n < ls.length - 1 ? new Range(n, 0, n + 1, 0) : r, firstNonWhitespaceCharacterIndex: text.search(/\S|$/), isEmptyOrWhitespace: !/\S/.test(text) };
  }
  offsetAt(p) { const ls = this._lines(); let o = 0; const nl = this.eol === 2 ? 2 : 1; for (let i = 0; i < Math.min(p.line, ls.length); i++) o += ls[i].length + nl; return o + Math.min(p.character, p.line < ls.length ? ls[p.line].length : 0); }
  positionAt(off) { const ls = this._lines(); const nl = this.eol === 2 ? 2 : 1; off = Math.max(0, Math.min(off, this._text.length)); for (let i = 0; i < ls.length; i++) { if (off <= ls[i].length) return new Position(i, off); off -= ls[i].length + nl; } return new Position(ls.length - 1, ls[ls.length - 1].length); }
  getText(r) { if (!r) return this._text; const a = this.offsetAt(r.start), b = this.offsetAt(r.end); return this._text.slice(a, b); }
  validatePosition(p) { const ls = this._lines(); const l = Math.min(Math.max(p.line, 0), ls.length - 1); return new Position(l, Math.min(Math.max(p.character, 0), ls[l].length)); }
  validateRange(r) { return new Range(this.validatePosition(r.start), this.validatePosition(r.end)); }
  getWordRangeAtPosition(p, re) {
    const line = this._lines()[p.line]; if (line === undefined) return undefined;
    const rx = new RegExp((re || /-?\d*\.\d\w*|[^\s`~!@#%^&*()\-=+[{\]}\\|;:'",.<>/?]+/g).source, "g"); let m;
    while ((m = rx.exec(line))) { if (m.index <= p.character && p.character <= m.index + m[0].length && m[0].length) return new Range(p.line, m.index, p.line, m.index + m[0].length); if (m.index > p.character) break; if (!m[0].length) rx.lastIndex++; }
    return undefined;
  }
  save() { return request("saveDoc", { path: this.uri.fsPath }).then(() => true); }
}
const ev = {};
for (const n of ["openDoc", "closeDoc", "changeDoc", "saveDoc", "activeEditor", "selection", "config", "extensions", "folders"]) ev[n] = new EventEmitter();
function ensureDoc(u, text, languageId, version, dirty) {
  const k = key(u); let d = core.docs.get(k);
  if (!d) { const uri = fileUri(String(u instanceof Uri ? u.toString() : u)); d = new TextDocument(uri, languageId || langOf(uri.fsPath || uri.path), version || 1, text, dirty); core.docs.set(k, d); ev.openDoc.fire(d); activateByLanguage(d.languageId); return d; }
  if (typeof text === "string" && text !== d._text) {
    const old = d._text; let s = 0; const max = Math.min(old.length, text.length); while (s < max && old.charCodeAt(s) === text.charCodeAt(s)) s++;
    let eo = old.length, en = text.length; while (eo > s && en > s && old.charCodeAt(eo - 1) === text.charCodeAt(en - 1)) { eo--; en--; }
    const range = new Range(d.positionAt(s), d.positionAt(eo)); const rl = eo - s; d._set(text, version || d.version + 1); if (dirty !== undefined) d.isDirty = !!dirty;
    ev.changeDoc.fire({ document: d, contentChanges: [{ range, rangeOffset: s, rangeLength: rl, text: text.slice(s, en) }], reason: undefined });
  }
  if (languageId && languageId !== d.languageId) { d.languageId = languageId; }
  return d;
}

// ---------- configurazione ----------
const cfgKey = (s, k) => (s ? s + "." + k : k);
const cfgLookup = (full) => {
  const all = { ...core.defaults, ...core.builtin, ...core.user };
  if (full in all) return { found: true, value: all[full] };
  const o = {}; let any = false; const pre = full + ".";
  for (const k of Object.keys(all)) if (k.startsWith(pre)) { any = true; const parts = k.slice(pre.length).split("."); let c = o; parts.slice(0, -1).forEach((p) => (c = c[p] = c[p] || {})); c[parts[parts.length - 1]] = all[k]; }
  return any ? { found: true, value: o } : { found: false };
};
function getConfiguration(section) {
  const api = {
    get(k, def) { const r = cfgLookup(cfgKey(section, k)); return r.found ? r.value : def; },
    has(k) { return cfgLookup(cfgKey(section, k)).found; },
    inspect(k) { const f = cfgKey(section, k); return { key: f, defaultValue: core.defaults[f] ?? core.builtin[f], globalValue: core.user[f], workspaceValue: undefined, workspaceFolderValue: undefined }; },
    update(k, v) { const f = cfgKey(section, k); if (v === undefined) delete core.user[f]; else core.user[f] = v; send({ t: "cfgUpdate", key: f, value: v === undefined ? null : v }); ev.config.fire({ affectsConfiguration: (s) => f === s || f.startsWith(s + ".") || s.startsWith(f + ".") }); return Promise.resolve(); },
  };
  return new Proxy(api, { get: (t, p) => (p in t ? t[p] : typeof p === "string" ? api.get(p) : undefined) });
}
function loadDefaults() {
  core.defaults = {};
  for (const e of core.exts.values()) {
    const c = e.pkg.contributes && e.pkg.contributes.configuration; if (!c) continue;
    for (const blk of Array.isArray(c) ? c : [c]) for (const [k, v] of Object.entries(blk.properties || {})) if (v && "default" in v) core.defaults[k] = v.default;
  }
}

// ---------- glob ----------
function globToRe(g) {
  let r = "", i = 0; g = String(g).replace(/\\/g, "/");
  while (i < g.length) {
    const c = g[i];
    if (c === "*") { if (g[i + 1] === "*") { i += 2; if (g[i] === "/") { i++; r += "(?:.*/)?"; } else r += ".*"; continue; } r += "[^/]*"; }
    else if (c === "?") r += "[^/]";
    else if (c === "{") { const j = g.indexOf("}", i); if (j < 0) r += "\\{"; else { r += "(?:" + g.slice(i + 1, j).split(",").map((x) => globToRe(x).source.slice(1, -1)).join("|") + ")"; i = j; } }
    else r += /[.+^$()|[\]\\]/.test(c) ? "\\" + c : c;
    i++;
  }
  return new RegExp("^" + r + "$");
}
const SKIP_DIRS = new Set(["node_modules", ".git", ".hg", ".svn", "CVS", ".DS_Store"]);
function walk(root, cb, limit = 20000) { let n = 0; const rec = (d) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; } for (const x of es) { if (n > limit) return; const p = path.join(d, x.name); if (x.isDirectory()) { if (!SKIP_DIRS.has(x.name)) rec(p); } else { n++; cb(p); } } }; rec(root); }
function findFiles(include, exclude, max = 1000) {
  const out = [];
  const bases = include && include.base ? [include.base] : core.folders;
  const inc = globToRe(include && include.pattern !== undefined ? include.pattern : include || "**/*");
  const exc = exclude === null ? null : exclude ? globToRe(exclude.pattern !== undefined ? exclude.pattern : exclude) : null;
  for (const b of bases) walk(b, (p) => { if (out.length >= max) return; const rel = path.relative(b, p).replace(/\\/g, "/"); if (inc.test(rel) && !(exc && exc.test(rel))) out.push(Uri.file(p)); });
  return out;
}

// ---------- selettori e provider ----------
function matchSel(sel, doc) {
  if (sel === undefined || sel === null) return false;
  if (Array.isArray(sel)) return sel.some((s) => matchSel(s, doc));
  if (typeof sel === "string") return sel === "*" || sel === doc.languageId;
  if (sel.language && sel.language !== doc.languageId && sel.language !== "*") return false;
  if (sel.scheme && sel.scheme !== doc.uri.scheme && sel.scheme !== "*") return false;
  if (sel.pattern) { const p = typeof sel.pattern === "string" ? sel.pattern : sel.pattern.pattern; if (!globToRe(p.includes("/") || p.startsWith("**") ? p : "**/" + p).test(doc.uri.fsPath.replace(/\\/g, "/").replace(/^\/?/, "").replace(/^/, "")) && !globToRe(p).test(path.basename(doc.uri.fsPath))) { if (!globToRe("**/" + p).test(doc.uri.fsPath.replace(/\\/g, "/").replace(/^\//, ""))) return false; } }
  return true;
}
const WIRED = { completion: 1, hover: 1, definition: 1, declaration: 1, typeDefinition: 1, implementation: 1, references: 1, formatting: 1, rangeFormatting: 1 };
function addProvider(ext, kind, selector, provider, extra = {}) {
  const p = { id: ++core.seq, ext: ext.id, kind, selector, provider, ...extra };
  core.providers.push(p);
  if (!WIRED[kind]) logOnce(ext, `provider "${kind}" accettato ma non collegato all'editor`);
  publishProviders();
  return new Disposable(() => { core.providers = core.providers.filter((x) => x !== p); publishProviders(); });
}
let pubT = null;
function publishProviders() { clearTimeout(pubT); pubT = setTimeout(() => send({ t: "providers", list: core.providers.filter((p) => WIRED[p.kind]).map((p) => ({ id: p.id, ext: p.ext, kind: p.kind, triggers: p.triggers || [] })) }), 30); }
function logOnce(ext, what) { const k = ext.id + "|" + what; if (core.unsupported.has(k)) return; core.unsupported.add(k); log("warn", ext.id, what); }
const withTimeout = (p, ms, what) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout " + what)), ms))]);
const mdText = (c) => (typeof c === "string" ? c : c && c.language ? "```" + c.language + "\n" + c.value + "\n```" : c && c.value !== undefined ? c.value : "");
const locs = (r) => { const a = r == null ? [] : Array.isArray(r) ? r : [r]; return a.filter(Boolean).map((l) => (l.targetUri ? { path: l.targetUri.fsPath, range: rng(l.targetSelectionRange || l.targetRange) } : { path: l.uri.fsPath, range: rng(l.range) })); };
const edits = (r) => (Array.isArray(r) ? r : []).filter((e) => e && e.range).map((e) => ({ range: rng(e.range), newText: e.newText }));
function convertItem(it) {
  const label = typeof it.label === "string" ? it.label : it.label && it.label.label;
  const o = { label, kind: it.kind, detail: it.detail || (it.label && it.label.detail) || "", documentation: it.documentation ? mdText(it.documentation) : "", filterText: it.filterText, sortText: it.sortText, preselect: !!it.preselect, commitCharacters: it.commitCharacters, deprecated: !!(it.tags && it.tags.includes(2)) || !!it.deprecated };
  const ins = it.insertText !== undefined ? it.insertText : label;
  if (ins && typeof ins === "object") { o.insertText = ins.value; o.snippet = true; } else o.insertText = ins;
  const r = it.range && it.range.inserting ? it.range.replacing : it.range; if (r) o.range = rng(r);
  if (it.textEdit) { o.range = rng(it.textEdit.range); o.insertText = it.textEdit.newText; }
  if (it.additionalTextEdits) o.additional = edits(it.additionalTextEdits);
  return o;
}
async function provide(kind, p) {
  const doc = ensureDoc(p.path || p.uri, p.text, p.languageId, p.version, p.dirty);
  const position = p.position ? toPos(p.position) : new Position(0, 0);
  const ps = core.providers.filter((x) => x.kind === kind && matchSel(x.selector, doc));
  const tok = T.NO_CANCEL; const out = [];
  for (const pr of ps) {
    try {
      const o = pr.provider; let r;
      if (kind === "completion") { r = await withTimeout(o.provideCompletionItems(doc, position, tok, { triggerKind: p.trigger ? 1 : 0, triggerCharacter: p.trigger || undefined }), 8000, "completion"); const items = Array.isArray(r) ? r : r && r.items || []; for (const it of items.slice(0, 500)) out.push(convertItem(it)); }
      else if (kind === "hover") { r = await withTimeout(o.provideHover(doc, position, tok), 8000, "hover"); if (r) for (const c of r.contents || []) { const t = mdText(c); if (t) out.push({ text: t, range: r.range ? rng(r.range) : undefined }); } }
      else if (kind === "definition" || kind === "declaration" || kind === "typeDefinition" || kind === "implementation") { const fn = { definition: "provideDefinition", declaration: "provideDeclaration", typeDefinition: "provideTypeDefinition", implementation: "provideImplementation" }[kind]; r = await withTimeout(o[fn](doc, position, tok), 8000, kind); out.push(...locs(r)); }
      else if (kind === "references") { r = await withTimeout(o.provideReferences(doc, position, { includeDeclaration: true }, tok), 8000, "references"); out.push(...locs(r)); }
      else if (kind === "formatting") { r = await withTimeout(o.provideDocumentFormattingEdits(doc, { tabSize: p.tabSize || 4, insertSpaces: p.insertSpaces !== false }, tok), 15000, "formatting"); out.push(...edits(r)); if (out.length) break; }
      else if (kind === "rangeFormatting") { r = await withTimeout(o.provideDocumentRangeFormattingEdits(doc, toRange(p.range), { tabSize: p.tabSize || 4, insertSpaces: p.insertSpaces !== false }, tok), 15000, "rangeFormatting"); out.push(...edits(r)); if (out.length) break; }
    } catch (e) { log("warn", pr.ext, `${kind}: ${e && e.message || e}`); }
  }
  return out;
}

// ---------- stato persistente (Memento) ----------
function memento(file) {
  let data = {}; try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { /* vuoto */ }
  let t = null;
  const flush = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); } catch (e) { /* sola lettura */ } };
  return { keys: () => Object.keys(data), get: (k, d) => (k in data ? data[k] : d), update: (k, v) => { if (v === undefined) delete data[k]; else data[k] = ser(v); clearTimeout(t); t = setTimeout(flush, 200); return Promise.resolve(); }, setKeysForSync() {}, _flush: flush };
}

// ---------- API per estensione ----------
const STUB = () => new Disposable(() => {});
function stubNs(ext, ns) {
  return new Proxy({}, { get: (_t, p) => {
    if (typeof p !== "string" || p === "then") return undefined;
    if (/^on[A-Z]/.test(p)) return () => STUB();
    return (...a) => { logOnce(ext, `API non supportata: vscode.${ns}.${p}`); return Object.assign(Promise.resolve(undefined), { dispose() {}, show() {}, hide() {}, reveal() {}, event: () => STUB() }); };
  } });
}
const withFallback = (ext, name, real) => new Proxy(real, { get: (t, p) => (p in t ? t[p] : typeof p === "string" && p !== "then" ? (/^on[A-Z]/.test(p) ? () => STUB() : (...a) => { logOnce(ext, `API non supportata: vscode.${name}.${p}`); return undefined; }) : undefined) });

function activeEditor() {
  const d = core.activeUri ? core.docs.get(core.activeUri) : null; if (!d) return undefined;
  const sels = (core.selections.length ? core.selections : [{ anchor: { line: 0, character: 0 }, active: { line: 0, character: 0 } }]).map((s) => new Selection(toPos(s.anchor), toPos(s.active)));
  const ed = {
    document: d, selection: sels[0], selections: sels, visibleRanges: [new Range(0, 0, Math.min(d.lineCount - 1, 50), 0)], viewColumn: 1,
    options: { tabSize: core.builtin["editor.tabSize"] || 4, insertSpaces: core.builtin["editor.insertSpaces"] !== false },
    edit(cb) { const es = []; const b = { replace: (r, t) => es.push({ range: r instanceof Range ? r : new Range(r, r), newText: t }), insert: (p, t) => es.push({ range: new Range(p, p), newText: t }), delete: (r) => es.push({ range: r, newText: "" }), setEndOfLine() {} }; cb(b); return request("applyEdit", { edits: es.map((e) => ({ path: d.uri.fsPath, range: rng(e.range), newText: e.newText })) }).then((x) => !!x); },
    insertSnippet(s, where) { const r = where instanceof Range ? where : where instanceof Position ? new Range(where, where) : sels[0]; return request("applyEdit", { edits: [{ path: d.uri.fsPath, range: rng(r), newText: (s.value || "").replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\d+/g, "") }] }).then((x) => !!x); },
    revealRange(r) { send({ t: "reveal", path: d.uri.fsPath, range: rng(r) }); }, setDecorations() {}, show() {}, hide() {},
  };
  return ed;
}

function makeApi(ext) {
  const cmdBy = (id, fn, thisArg) => { core.commands.set(id, { fn: thisArg ? fn.bind(thisArg) : fn, ext: ext.id }); send({ t: "commands", ids: [...core.commands.keys()] }); return new Disposable(() => { core.commands.delete(id); send({ t: "commands", ids: [...core.commands.keys()] }); }); };
  const commands = {
    registerCommand: (id, fn, thisArg) => cmdBy(id, fn, thisArg),
    registerTextEditorCommand: (id, fn, thisArg) => cmdBy(id, (...a) => { const e = activeEditor(); if (e) return fn.call(thisArg, e, e.edit.bind(e), ...a); }),
    executeCommand: (id, ...args) => runCommand(id, args),
    getCommands: async (filterInternal) => [...core.commands.keys()].filter((c) => !filterInternal || !c.startsWith("_")),
  };
  const window = {
    get activeTextEditor() { return activeEditor(); }, get visibleTextEditors() { const e = activeEditor(); return e ? [e] : []; }, get activeColorTheme() { return { kind: core.app.themeKind || 2 }; },
    onDidChangeActiveTextEditor: ev.activeEditor.event, onDidChangeTextEditorSelection: ev.selection.event, onDidChangeVisibleTextEditors: () => STUB(), onDidChangeWindowState: () => STUB(), onDidChangeActiveColorTheme: () => STUB(), state: { focused: true },
    showInformationMessage: (m, ...a) => message("info", m, a), showWarningMessage: (m, ...a) => message("warn", m, a), showErrorMessage: (m, ...a) => message("error", m, a),
    async showQuickPick(items, opts = {}) {
      const list = await items; const norm = list.map((x, i) => (typeof x === "string" ? { label: x, i } : { label: x.label, description: x.description, detail: x.detail, picked: !!x.picked, i }));
      const r = await request("quickpick", { items: norm, placeHolder: opts.placeHolder, title: opts.title, many: !!opts.canPickMany });
      if (r === null || r === undefined) return undefined; return opts.canPickMany ? r.map((i) => list[i]) : list[r];
    },
    async showInputBox(opts = {}) {
      let error = "", value = opts.value;
      for (let k = 0; k < 8; k++) {
        const r = await request("input", { prompt: opts.prompt, value, placeHolder: opts.placeHolder, password: !!opts.password, title: opts.title, error });
        if (r === null || r === undefined) return undefined;
        let msg = null; if (opts.validateInput) { try { msg = await opts.validateInput(r); } catch (e) { msg = null; } }
        if (msg && (typeof msg === "string" || msg.message)) { error = typeof msg === "string" ? msg : msg.message; value = r; continue; }
        return r;
      }
      return undefined;
    },
    async showOpenDialog(o = {}) { const r = await request("dialog", { kind: "open", options: { canSelectFiles: o.canSelectFiles !== false, canSelectFolders: !!o.canSelectFolders, canSelectMany: !!o.canSelectMany, title: o.title, defaultPath: o.defaultUri && o.defaultUri.fsPath, filters: o.filters } }); return r ? r.map((p) => Uri.file(p)) : undefined; },
    async showSaveDialog(o = {}) { const r = await request("dialog", { kind: "save", options: { title: o.title, defaultPath: o.defaultUri && o.defaultUri.fsPath, filters: o.filters } }); return r ? Uri.file(r) : undefined; },
    async showTextDocument(a, o) { const u = a && a.uri ? a.uri : a instanceof Uri ? a : Uri.file(String(a)); const d = a && a.uri ? a : await workspace.openTextDocument(u); const sel = (o && (o.selection || (o.range))) || undefined; await request("openFile", { path: u.fsPath, selection: sel ? rng(sel) : undefined, preview: o && o.preview }); return Object.assign(activeEditor() || {}, { document: d }); },
    createOutputChannel(name) {
      const ch = { name, append: (t) => send({ t: "out", ext: ext.id, name, op: "append", text: String(t) }), appendLine: (t) => send({ t: "out", ext: ext.id, name, op: "append", text: String(t) + "\n" }), replace: (t) => { send({ t: "out", ext: ext.id, name, op: "clear" }); ch.append(t); }, clear: () => send({ t: "out", ext: ext.id, name, op: "clear" }), show: () => send({ t: "out", ext: ext.id, name, op: "show" }), hide() {}, dispose: () => send({ t: "out", ext: ext.id, name, op: "dispose" }) };
      for (const lv of ["trace", "debug", "info", "warn", "error"]) ch[lv] = (m, ...a) => ch.appendLine(`[${lv}] ${m}${a.length ? " " + a.map((x) => (x && x.stack) || JSON.stringify(x)).join(" ") : ""}`);
      ch.logLevel = 2; ch.onDidChangeLogLevel = () => STUB(); return ch;
    },
    createStatusBarItem(a, b, c) {
      const id = ext.id + "#" + (++core.seq); const alignment = typeof a === "number" ? a : b || 1; const priority = typeof a === "number" ? b : c || 0; let vis = false, timer = null;
      const it = { id, alignment, priority, text: "", tooltip: undefined, command: undefined, color: undefined, backgroundColor: undefined, name: undefined, accessibilityInformation: undefined };
      const push = () => { clearTimeout(timer); timer = setTimeout(() => send({ t: "status", id, ext: ext.id, visible: vis, text: String(it.text || ""), tooltip: it.tooltip && it.tooltip.value !== undefined ? it.tooltip.value : it.tooltip ? String(it.tooltip) : "", command: it.command ? (typeof it.command === "string" ? it.command : it.command.command) : "", args: it.command && typeof it.command === "object" ? ser(it.command.arguments) : null, alignment, priority }), 20); };
      return new Proxy(it, { set(t, p, v) { t[p] = v; push(); return true; }, get(t, p) { if (p === "show") return () => { vis = true; push(); }; if (p === "hide") return () => { vis = false; push(); }; if (p === "dispose") return () => { vis = false; push(); }; return t[p]; } });
    },
    setStatusBarMessage(text, hide) { const it = window.createStatusBarItem(1, -1000); it.text = text; it.show(); const done = () => it.dispose(); if (typeof hide === "number") setTimeout(done, hide); else if (hide && hide.then) hide.then(done, done); return new Disposable(done); },
    async withProgress(o, task) { const it = window.createStatusBarItem(1, -1000); it.text = "$(sync~spin) " + (o && o.title || ""); it.show(); try { return await task({ report: (v) => { if (v && v.message) it.text = "$(sync~spin) " + (o.title ? o.title + ": " : "") + v.message; } }, T.NO_CANCEL); } finally { it.dispose(); } },
    createTextEditorDecorationType: () => ({ key: "deco" + ++core.seq, dispose() {} }),
    createWebviewPanel: () => { throw new Error("Le webview non sono supportate da CannIDE (extension host senza interfaccia)."); },
    createTerminal: (o) => { logOnce(ext, "API non supportata: vscode.window.createTerminal"); return { name: o && o.name || "terminal", sendText() {}, show() {}, hide() {}, dispose() {}, processId: Promise.resolve(undefined) }; },
    registerTreeDataProvider: () => { logOnce(ext, "viste ad albero non supportate (registerTreeDataProvider)"); return STUB(); },
    createTreeView: () => { logOnce(ext, "viste ad albero non supportate (createTreeView)"); return { dispose() {}, reveal() {}, onDidChangeSelection: () => STUB(), onDidChangeVisibility: () => STUB(), onDidExpandElement: () => STUB(), onDidCollapseElement: () => STUB(), visible: false, selection: [] }; },
    registerWebviewViewProvider: () => { logOnce(ext, "webview non supportate"); return STUB(); },
    registerUriHandler: () => STUB(), registerCustomEditorProvider: () => { logOnce(ext, "editor personalizzati non supportati"); return STUB(); },
    terminals: [], tabGroups: { all: [], activeTabGroup: { tabs: [] }, onDidChangeTabs: () => STUB() },
  };
  async function message(level, m, a) {
    let modal = false; if (a[0] && typeof a[0] === "object" && !("title" in a[0]) && !(typeof a[0] === "string")) { modal = !!a[0].modal; a = a.slice(1); }
    const labels = a.map((x) => (typeof x === "string" ? x : x && x.title)); const i = await request("message", { level, text: String(m), items: labels, modal, ext: ext.id });
    return i === null || i === undefined || i < 0 ? undefined : a[i];
  }
  const workspace = {
    get workspaceFolders() { return core.folders.length ? core.folders.map((f, i) => ({ uri: Uri.file(f), name: path.basename(f), index: i })) : undefined; },
    get name() { return core.folders[0] ? path.basename(core.folders[0]) : undefined; }, get rootPath() { return core.folders[0]; },
    get textDocuments() { return [...core.docs.values()]; }, isTrusted: true, notebookDocuments: [], workspaceFile: undefined,
    getWorkspaceFolder(u) { const p = u.fsPath; const i = core.folders.findIndex((f) => p === f || p.startsWith(f + path.sep)); return i < 0 ? undefined : { uri: Uri.file(core.folders[i]), name: path.basename(core.folders[i]), index: i }; },
    asRelativePath(p, withFolder) { const s = typeof p === "string" ? p : p.uri ? p.uri.fsPath : p.fsPath; const f = core.folders.find((x) => s === x || s.startsWith(x + path.sep)); return f ? (withFolder ? path.basename(f) + "/" : "") + path.relative(f, s).replace(/\\/g, "/") : s; },
    getConfiguration, findFiles: async (inc, exc, max) => findFiles(inc, exc, max), applyEdit: async (we) => !!(await request("applyEdit", { edits: we._e.map((e) => ({ path: e.uri.fsPath, range: rng(e.range), newText: e.newText })) })),
    saveAll: async () => !!(await request("saveAll", {})),
    onDidOpenTextDocument: ev.openDoc.event, onDidCloseTextDocument: ev.closeDoc.event, onDidChangeTextDocument: ev.changeDoc.event, onDidSaveTextDocument: ev.saveDoc.event, onDidChangeConfiguration: ev.config.event, onDidChangeWorkspaceFolders: ev.folders.event,
    onWillSaveTextDocument: () => STUB(), onDidCreateFiles: () => STUB(), onDidDeleteFiles: () => STUB(), onDidRenameFiles: () => STUB(), onWillCreateFiles: () => STUB(), onDidGrantWorkspaceTrust: () => STUB(),
    async openTextDocument(a) {
      if (a && typeof a === "object" && !(a instanceof Uri) && ("content" in a || "language" in a)) { const u = new Uri("untitled", "", "Untitled-" + ++core.seq); const d = new TextDocument(u, a.language || "plaintext", 1, a.content || "", true); core.docs.set(u.toString(), d); ev.openDoc.fire(d); return d; }
      const u = a instanceof Uri ? a : Uri.file(String(a)); const k = u.toString(); if (core.docs.has(k)) return core.docs.get(k);
      let text; try { text = fs.readFileSync(u.fsPath, "utf8"); } catch (e) { throw new Error("Impossibile aprire il documento " + u.fsPath + ": " + e.message); }
      return ensureDoc(u, text, undefined, 1, false);
    },
    createFileSystemWatcher(glob, ignC, ignCh, ignD) { return makeWatcher(glob, ignC, ignCh, ignD); },
    registerTextDocumentContentProvider: () => { logOnce(ext, "registerTextDocumentContentProvider non collegato"); return STUB(); }, registerFileSystemProvider: () => { logOnce(ext, "registerFileSystemProvider non supportato"); return STUB(); }, registerTaskProvider: () => STUB(),
    fs: {
      readFile: async (u) => { try { return new Uint8Array(fs.readFileSync(u.fsPath)); } catch (e) { throw T.FileSystemError.FileNotFound(u.fsPath); } },
      writeFile: async (u, b) => { fs.mkdirSync(path.dirname(u.fsPath), { recursive: true }); fs.writeFileSync(u.fsPath, Buffer.from(b)); },
      stat: async (u) => { try { const s = fs.statSync(u.fsPath); return { type: s.isDirectory() ? 2 : 1, ctime: s.ctimeMs, mtime: s.mtimeMs, size: s.size }; } catch (e) { throw T.FileSystemError.FileNotFound(u.fsPath); } },
      readDirectory: async (u) => { try { return fs.readdirSync(u.fsPath, { withFileTypes: true }).map((d) => [d.name, d.isDirectory() ? 2 : 1]); } catch (e) { throw T.FileSystemError.FileNotFound(u.fsPath); } },
      createDirectory: async (u) => { fs.mkdirSync(u.fsPath, { recursive: true }); },
      delete: async (u, o) => { fs.rmSync(u.fsPath, { recursive: !!(o && o.recursive), force: false }); },
      rename: async (a, b, o) => { if (!(o && o.overwrite) && fs.existsSync(b.fsPath)) throw T.FileSystemError.FileExists(b.fsPath); fs.renameSync(a.fsPath, b.fsPath); },
      copy: async (a, b, o) => { if (!(o && o.overwrite) && fs.existsSync(b.fsPath)) throw T.FileSystemError.FileExists(b.fsPath); fs.cpSync(a.fsPath, b.fsPath, { recursive: true }); },
      isWritableFileSystem: () => true,
    },
  };
  const languages = {
    registerCompletionItemProvider: (s, p, ...t) => addProvider(ext, "completion", s, p, { triggers: t }),
    registerHoverProvider: (s, p) => addProvider(ext, "hover", s, p), registerDefinitionProvider: (s, p) => addProvider(ext, "definition", s, p), registerDeclarationProvider: (s, p) => addProvider(ext, "declaration", s, p),
    registerTypeDefinitionProvider: (s, p) => addProvider(ext, "typeDefinition", s, p), registerImplementationProvider: (s, p) => addProvider(ext, "implementation", s, p), registerReferenceProvider: (s, p) => addProvider(ext, "references", s, p),
    registerDocumentFormattingEditProvider: (s, p) => addProvider(ext, "formatting", s, p), registerDocumentRangeFormattingEditProvider: (s, p) => addProvider(ext, "rangeFormatting", s, p),
    registerCodeActionsProvider: (s, p) => addProvider(ext, "codeAction", s, p), registerCodeLensProvider: (s, p) => addProvider(ext, "codeLens", s, p), registerSignatureHelpProvider: (s, p) => addProvider(ext, "signatureHelp", s, p),
    registerDocumentSymbolProvider: (s, p) => addProvider(ext, "documentSymbol", s, p), registerRenameProvider: (s, p) => addProvider(ext, "rename", s, p), registerDocumentHighlightProvider: (s, p) => addProvider(ext, "highlight", s, p),
    registerDocumentLinkProvider: (s, p) => addProvider(ext, "link", s, p), registerFoldingRangeProvider: (s, p) => addProvider(ext, "folding", s, p), registerInlayHintsProvider: (s, p) => addProvider(ext, "inlay", s, p), registerWorkspaceSymbolProvider: (p) => addProvider(ext, "workspaceSymbol", "*", p),
    registerOnTypeFormattingEditProvider: (s, p) => addProvider(ext, "onType", s, p), registerDocumentSemanticTokensProvider: (s, p) => addProvider(ext, "semanticTokens", s, p), registerColorProvider: (s, p) => addProvider(ext, "color", s, p),
    createDiagnosticCollection(name) {
      const owner = ext.id + ":" + (name || "default" + ++core.seq); const m = new Map(); let t = null; core.diags = core.diags || new Map(); core.diags.set(owner, m);
      const push = () => { clearTimeout(t); t = setTimeout(() => send({ t: "diag", owner, files: [...m.values()].map(([u, ds]) => ({ path: u.fsPath, diags: ds.map((d) => ({ range: rng(d.range), message: String(d.message), severity: d.severity, source: d.source || "", code: d.code && d.code.value !== undefined ? String(d.code.value) : d.code !== undefined ? String(d.code) : "" })) })) }), 40); };
      return { name: name || "", set(a, b) { if (Array.isArray(a)) for (const [u, ds] of a) { if (ds) m.set(u.toString(), [u, ds]); else m.delete(u.toString()); } else if (b) m.set(a.toString(), [a, b]); else m.delete(a.toString()); push(); }, delete(u) { m.delete(u.toString()); push(); }, clear() { m.clear(); push(); }, get: (u) => (m.get(u.toString()) || [, undefined])[1], has: (u) => m.has(u.toString()), forEach(cb) { for (const [u, ds] of m.values()) cb(u, ds, this); }, dispose() { m.clear(); push(); core.diags.delete(owner); } };
    },
    getDiagnostics(u) { const all = []; for (const m of (core.diags || new Map()).values()) for (const [uu, ds] of m.values()) all.push([uu, ds]); return u ? all.filter(([x]) => x.toString() === u.toString()).flatMap(([, d]) => d) : all; },
    onDidChangeDiagnostics: () => STUB(), getLanguages: async () => [...new Set([...Object.values(T.LANG_BY_EXT), ...[...core.exts.values()].flatMap((e) => (e.pkg.contributes && e.pkg.contributes.languages || []).map((l) => l.id))])],
    setTextDocumentLanguage: async (d, l) => { d.languageId = l; return d; },
    match(sel, doc) { return matchSel(sel, doc) ? 10 : 0; },
  };
  const env = {
    appName: "CannIDE", appRoot: core.app.appRoot || "", appHost: "desktop", uriScheme: "cannide", language: core.app.language || "en", machineId: core.app.machineId || "cannide-machine", sessionId: core.app.sessionId || "cannide-session",
    shell: process.env.SHELL || process.env.ComSpec || "", isTelemetryEnabled: false, isNewAppInstall: false, remoteName: undefined, uiKind: 1, onDidChangeTelemetryEnabled: () => STUB(), onDidChangeShell: () => STUB(),
    clipboard: { readText: () => request("clipboard", { op: "read" }).then((x) => x || ""), writeText: (t) => request("clipboard", { op: "write", text: String(t) }).then(() => undefined) },
    openExternal: (u) => request("openExternal", { url: u.toString() }).then((x) => !!x), asExternalUri: async (u) => u, createTelemetryLogger: () => ({ logUsage() {}, logError() {}, dispose() {}, onDidChangeEnableStates: () => STUB(), isUsageEnabled: false, isErrorsEnabled: false }),
  };
  const extensions = {
    getExtension: (id) => extObject(core.exts.get(String(id).toLowerCase())), get all() { return [...core.exts.values()].map(extObject); }, onDidChange: ev.extensions.event,
  };
  const l10n = { t: (m, ...a) => { const s = typeof m === "string" ? m : m.message; const args = typeof m === "object" && m.args ? m.args : a; return s.replace(/\{(\w+)\}/g, (x, k) => (Array.isArray(args) ? (args[k] !== undefined ? args[k] : x) : args[k] !== undefined ? args[k] : x)); }, bundle: undefined, uri: undefined };
  const api = {
    version: VERSION, ...T.enums, Disposable, EventEmitter, CancellationTokenSource, Position, Range, Selection, Uri, Location: T.Location, Diagnostic: T.Diagnostic, DiagnosticRelatedInformation: T.DiagnosticRelatedInformation, TextEdit: T.TextEdit, WorkspaceEdit: T.WorkspaceEdit, MarkdownString: T.MarkdownString, SnippetString: T.SnippetString,
    CompletionItem: T.CompletionItem, CompletionList: T.CompletionList, Hover: T.Hover, ThemeColor: T.ThemeColor, ThemeIcon: T.ThemeIcon, RelativePattern: T.RelativePattern, TreeItem: T.TreeItem, CodeLens: T.CodeLens, FileSystemError: T.FileSystemError,
    CancellationError: class CancellationError extends Error { constructor() { super("Canceled"); this.name = "Canceled"; } }, TextEditorSelectionChangeKind: { Keyboard: 1, Mouse: 2, Command: 3 },
    commands, window: withFallback(ext, "window", window), workspace: withFallback(ext, "workspace", workspace), languages: withFallback(ext, "languages", languages), env: withFallback(ext, "env", env), extensions, l10n,
    debug: stubNs(ext, "debug"), tasks: stubNs(ext, "tasks"), scm: stubNs(ext, "scm"), comments: stubNs(ext, "comments"), authentication: stubNs(ext, "authentication"), notebooks: stubNs(ext, "notebooks"), tests: stubNs(ext, "tests"), chat: stubNs(ext, "chat"), lm: stubNs(ext, "lm"),
  };
  return new Proxy(api, { get: (t, p) => (p in t ? t[p] : typeof p === "string" && /^[A-Z]/.test(p) ? class Unsupported { constructor() { logOnce(ext, `API non supportata: vscode.${p}`); } } : undefined) });
}
const extObject = (e) => (e ? { id: e.id, extensionUri: Uri.file(e.folder), extensionPath: e.folder, packageJSON: e.pkg, extensionKind: 1, get isActive() { return !!e.active; }, get exports() { return e.exports; }, activate: () => activate(e.id).then(() => e.exports) } : undefined);

function makeWatcher(glob, ignC, ignCh, ignD) {
  const base = glob && glob.base ? glob.base : core.folders[0]; const re = globToRe(glob && glob.pattern !== undefined ? glob.pattern : glob);
  const ec = new EventEmitter(), ech = new EventEmitter(), ed = new EventEmitter(); let w = null; const seen = new Set();
  try { if (base) w = fs.watch(base, { recursive: true }, (evn, name) => { if (!name) return; const rel = String(name).replace(/\\/g, "/"); if (!re.test(rel) || /(^|\/)(node_modules|\.git)(\/|$)/.test(rel)) return; const p = path.join(base, name); const u = Uri.file(p); if (!fs.existsSync(p)) { seen.delete(p); if (!ignD) ed.fire(u); } else if (!seen.has(p) && evn === "rename") { seen.add(p); if (!ignC) ec.fire(u); } else if (!ignCh) ech.fire(u); }); } catch (e) { /* fs.watch ricorsivo non disponibile */ }
  return { onDidCreate: ec.event, onDidChange: ech.event, onDidDelete: ed.event, ignoreCreateEvents: !!ignC, ignoreChangeEvents: !!ignCh, ignoreDeleteEvents: !!ignD, dispose() { try { w && w.close(); } catch (e) { /* gia' chiuso */ } } };
}

// ---------- comandi, attivazione ----------
async function runCommand(id, args) {
  const c = core.commands.get(id);
  if (c) return c.fn(...args);
  const owner = [...core.exts.values()].find((e) => !e.active && ((e.pkg.contributes && e.pkg.contributes.commands || []).some((x) => x.command === id) || (e.pkg.activationEvents || []).includes("onCommand:" + id)));
  if (owner) { await activate(owner.id); const c2 = core.commands.get(id); if (c2) return c2.fn(...args); }
  return request("command", { id, args: ser(args) });
}
const activations = new Map();
function activate(id) {
  const e = core.exts.get(id); if (!e) return Promise.reject(new Error("estensione sconosciuta: " + id));
  if (activations.has(id)) return activations.get(id);
  const p = (async () => {
    const mainFile = e.pkg.main ? path.resolve(e.folder, e.pkg.main) : null;
    if (!mainFile) { e.active = true; return; }
    const file = fs.existsSync(mainFile) ? mainFile : fs.existsSync(mainFile + ".js") ? mainFile + ".js" : mainFile;
    if (!file.startsWith(path.resolve(e.folder))) throw new Error("percorso main non sicuro");
    const t0 = Date.now(); const mod = require(file);
    const sub = [];
    const ctx = {
      subscriptions: sub, extensionPath: e.folder, extensionUri: Uri.file(e.folder), extension: extObject(e), extensionMode: 1, environmentVariableCollection: { persistent: true, replace() {}, append() {}, prepend() {}, get() {}, forEach() {}, delete() {}, clear() {} },
      globalState: memento(path.join(core.stateDir, "global", e.id + ".json")), workspaceState: memento(path.join(core.stateDir, "ws", core.wsKey, e.id + ".json")),
      secrets: (() => { const m = new Map(); return { get: async (k) => m.get(k), store: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k), onDidChange: () => STUB() }; })(),
      storagePath: path.join(core.stateDir, "storage", core.wsKey, e.id), globalStoragePath: path.join(core.stateDir, "globalStorage", e.id), logPath: path.join(core.stateDir, "logs", e.id),
      storageUri: Uri.file(path.join(core.stateDir, "storage", core.wsKey, e.id)), globalStorageUri: Uri.file(path.join(core.stateDir, "globalStorage", e.id)), logUri: Uri.file(path.join(core.stateDir, "logs", e.id)),
      asAbsolutePath: (r) => path.join(e.folder, r),
    };
    e.ctx = ctx;
    if (mod && typeof mod.activate === "function") e.exports = await mod.activate(ctx); else e.exports = mod;
    e.mod = mod; e.active = true; e.activateMs = Date.now() - t0;
    send({ t: "activated", id, ok: true, ms: e.activateMs });
  })().catch((err) => { activations.delete(id); e.active = false; send({ t: "activated", id, ok: false, error: String(err && err.stack || err).slice(0, 2000) }); throw err; });
  activations.set(id, p); return p;
}
function activateByLanguage(lang) { for (const e of core.exts.values()) if (!e.active && e.events.has("onLanguage:" + lang) && e.enabled) activate(e.id).catch(() => {}); }
function workspaceContains(pat) { try { return findFiles(pat, undefined, 1).length > 0; } catch (e) { return false; } }
async function deactivateAll() { for (const e of core.exts.values()) { if (!e.active) continue; try { if (e.mod && typeof e.mod.deactivate === "function") await withTimeout(e.mod.deactivate(), 3000, "deactivate"); for (const d of (e.ctx && e.ctx.subscriptions) || []) { try { d && d.dispose && d.dispose(); } catch (x) { /* ignora */ } } if (e.ctx) { e.ctx.globalState._flush(); e.ctx.workspaceState._flush(); } } catch (err) { log("warn", e.id, "deactivate: " + (err && err.message || err)); } } }

// ---------- risoluzione del modulo `vscode` ----------
const origLoad = Module._load;
Module._load = function (request_, parent, isMain) {
  if (request_ === "vscode") {
    const f = parent && parent.filename || ""; let e = null;
    for (const x of core.exts.values()) if (f.startsWith(x.folder + path.sep)) { e = x; break; }
    e = e || { id: "(sconosciuta)", folder: "", pkg: {} };
    if (!core.apis.has(e.id)) core.apis.set(e.id, makeApi(e));
    return core.apis.get(e.id);
  }
  return origLoad.apply(this, arguments);
};

// ---------- messaggi dal processo principale ----------
function applyInit(m) {
  core.stateDir = m.stateDir || ""; core.app = m.app || {}; core.folders = m.folders || []; core.user = m.config || {}; core.builtin = m.builtin || {};
  core.wsKey = (core.folders[0] || "none").replace(/[^A-Za-z0-9]+/g, "_").slice(-60);
  core.exts.clear(); core.apis.clear();
  for (const x of m.exts || []) {
    const ev_ = new Set((x.pkg.activationEvents || []));
    for (const c of (x.pkg.contributes && x.pkg.contributes.commands) || []) ev_.add("onCommand:" + c.command);
    for (const l of (x.pkg.contributes && x.pkg.contributes.languages) || []) ev_.add("onLanguage:" + l.id);
    core.exts.set(x.id, { id: x.id, folder: path.resolve(x.folder), pkg: x.pkg, enabled: x.enabled !== false, events: ev_, active: false });
  }
  loadDefaults();
}
async function startup() {
  for (const e of core.exts.values()) {
    if (!e.enabled || !e.pkg.main) continue;
    const ev_ = e.events; let go = ev_.has("*") || ev_.has("onStartupFinished");
    for (const x of ev_) if (!go && x.startsWith("workspaceContains:") && workspaceContains(x.slice(18))) go = true;
    if (!go) for (const d of core.docs.values()) if (ev_.has("onLanguage:" + d.languageId)) go = true;
    if (go) activate(e.id).catch((err) => log("error", e.id, "attivazione: " + (err && err.message || err)));
  }
}
async function onMessage(m) {
  try {
    switch (m.t) {
      case "init": applyInit(m); send({ t: "ready", exts: [...core.exts.values()].map((e) => ({ id: e.id, events: [...e.events] })) }); startup(); break;
      case "reply": { const p = core.pending.get(m.rid); if (p) { core.pending.delete(m.rid); m.error ? p.reject(new Error(m.error)) : p.resolve(m.value); } break; }
      case "exec": { try { const v = await runCommand(m.cmd, m.args || []); send({ t: "res", rid: m.rid, ok: true, value: ser(v) }); } catch (e) { send({ t: "res", rid: m.rid, ok: false, error: String(e && e.message || e) }); } break; }
      case "provide": { try { send({ t: "res", rid: m.rid, ok: true, value: await provide(m.kind, m.params || {}) }); } catch (e) { send({ t: "res", rid: m.rid, ok: false, error: String(e && e.message || e) }); } break; }
      case "activate": try { await activate(m.id); send({ t: "res", rid: m.rid, ok: true, value: true }); } catch (e) { send({ t: "res", rid: m.rid, ok: false, error: String(e && e.message || e) }); } break;
      case "doc": {
        if (m.op === "close") { const d = core.docs.get(key(m.path)); if (d) { d.isClosed = true; core.docs.delete(key(m.path)); ev.closeDoc.fire(d); } break; }
        const d = ensureDoc(m.path, m.text, m.languageId, m.version, m.dirty);
        if (m.op === "save") { d.isDirty = false; ev.saveDoc.fire(d); }
        break;
      }
      case "editor": { const k = m.path ? key(m.path) : null; const changed = k !== core.activeUri; core.activeUri = k; core.selections = m.selections || []; if (changed) ev.activeEditor.fire(activeEditor()); const e = activeEditor(); if (e) ev.selection.fire({ textEditor: e, selections: e.selections, kind: 2 }); break; }
      case "config": { const old = core.user; core.user = m.config || {}; core.builtin = m.builtin || core.builtin; const ks = new Set([...Object.keys(old), ...Object.keys(core.user)]); const changed = [...ks].filter((k) => JSON.stringify(old[k]) !== JSON.stringify(core.user[k])); if (changed.length) ev.config.fire({ affectsConfiguration: (s) => changed.some((k) => k === s || k.startsWith(s + ".")) }); break; }
      case "folders": core.folders = m.folders || []; ev.folders.fire({ added: [], removed: [] }); break;
      case "shutdown": await deactivateAll(); send({ t: "bye" }); setTimeout(() => process.exit(0), 20); break;
    }
  } catch (e) { log("error", "", "host: " + (e && e.stack || e)); }
}
if (parentPort) parentPort.on("message", (e) => onMessage(e.data)); else process.on("message", onMessage);
process.on("uncaughtException", (e) => log("error", "", "uncaughtException: " + (e && e.stack || e)));
process.on("unhandledRejection", (e) => log("error", "", "unhandledRejection: " + (e && e.stack || e)));
process.on("disconnect", () => process.exit(0));
send({ t: "hello", pid: process.pid, node: process.version });
