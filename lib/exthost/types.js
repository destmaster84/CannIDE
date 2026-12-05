"use strict";
// Tipi e enumerazioni dell'API `vscode` che non dipendono dallo stato dell'host.
const path = require("path");
const { pathToFileURL, fileURLToPath } = require("url");

class Disposable {
  constructor(fn) { this._fn = fn; }
  dispose() { const f = this._fn; this._fn = null; if (f) f(); }
  static from(...ds) { return new Disposable(() => ds.forEach((d) => d && d.dispose && d.dispose())); }
}
class EventEmitter {
  constructor() { this._l = new Set(); this.event = (listener, thisArgs, disposables) => { const f = thisArgs ? listener.bind(thisArgs) : listener; this._l.add(f); const d = new Disposable(() => this._l.delete(f)); if (Array.isArray(disposables)) disposables.push(d); return d; }; }
  fire(e) { for (const f of [...this._l]) { try { f(e); } catch (err) { console.error("[EventEmitter] listener:", err && err.stack || err); } } }
  dispose() { this._l.clear(); }
}
class CancellationTokenSource {
  constructor() { this._em = new EventEmitter(); this.token = { isCancellationRequested: false, onCancellationRequested: this._em.event }; }
  cancel() { if (!this.token.isCancellationRequested) { this.token.isCancellationRequested = true; this._em.fire(); } }
  dispose() { this._em.dispose(); }
}
const NO_CANCEL = Object.freeze({ isCancellationRequested: false, onCancellationRequested: () => new Disposable(() => {}) });

class Position {
  constructor(line, character) { if (line < 0 || character < 0) throw new Error("Illegal argument: line e character devono essere >= 0"); this.line = line; this.character = character; }
  isBefore(o) { return this.compareTo(o) < 0; } isBeforeOrEqual(o) { return this.compareTo(o) <= 0; } isAfter(o) { return this.compareTo(o) > 0; } isAfterOrEqual(o) { return this.compareTo(o) >= 0; } isEqual(o) { return this.compareTo(o) === 0; }
  compareTo(o) { return this.line !== o.line ? this.line - o.line : this.character - o.character; }
  translate(a, b) { const dl = typeof a === "object" ? a.lineDelta || 0 : a || 0, dc = typeof a === "object" ? a.characterDelta || 0 : b || 0; return new Position(this.line + dl, this.character + dc); }
  with(a, b) { const l = typeof a === "object" ? (a.line ?? this.line) : (a ?? this.line), c = typeof a === "object" ? (a.character ?? this.character) : (b ?? this.character); return new Position(l, c); }
}
class Range {
  constructor(a, b, c, d) {
    const s = typeof a === "number" ? new Position(a, b) : a, e = typeof a === "number" ? new Position(c, d) : b;
    if (s.isAfter(e)) { this.start = e; this.end = s; } else { this.start = s; this.end = e; }
  }
  get isEmpty() { return this.start.isEqual(this.end); } get isSingleLine() { return this.start.line === this.end.line; }
  contains(x) { return x instanceof Range ? this.contains(x.start) && this.contains(x.end) : x.isAfterOrEqual(this.start) && x.isBeforeOrEqual(this.end); }
  isEqual(o) { return this.start.isEqual(o.start) && this.end.isEqual(o.end); }
  intersection(o) { const s = this.start.isAfter(o.start) ? this.start : o.start, e = this.end.isBefore(o.end) ? this.end : o.end; return s.isAfter(e) ? undefined : new Range(s, e); }
  union(o) { return new Range(this.start.isBefore(o.start) ? this.start : o.start, this.end.isAfter(o.end) ? this.end : o.end); }
  with(a, b) { const s = a instanceof Position ? a : a && a.start !== undefined ? a.start : this.start, e = a instanceof Position ? (b || this.end) : a && a.end !== undefined ? a.end : this.end; return new Range(s, e); }
}
class Selection extends Range {
  constructor(a, b, c, d) { super(a, b, c, d); const an = typeof a === "number" ? new Position(a, b) : a, ac = typeof a === "number" ? new Position(c, d) : b; this.anchor = an; this.active = ac; }
  get isReversed() { return this.anchor.isAfter(this.active); }
}

class Uri {
  constructor(scheme, authority, p, query, fragment) { this.scheme = scheme || "file"; this.authority = authority || ""; this.path = p || ""; this.query = query || ""; this.fragment = fragment || ""; }
  static file(p) { p = String(p).replace(/\\/g, "/"); if (/^[A-Za-z]:/.test(p)) p = "/" + p; return new Uri("file", "", p); }
  static parse(s) {
    s = String(s); const m = /^([A-Za-z][A-Za-z0-9+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(s);
    if (!m) return Uri.file(s);
    if (m[1].length === 1) return Uri.file(s); // lettera di unita' Windows
    return new Uri(m[1], m[2], decodeURIComponent(m[3] || ""), m[4], m[5]);
  }
  static from(o) { return new Uri(o.scheme, o.authority, o.path, o.query, o.fragment); }
  static joinPath(base, ...parts) { return base.with({ path: path.posix.join(base.path || "/", ...parts) }); }
  get fsPath() { let p = this.path; if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1).replace(/\//g, "\\"); return p; }
  with(c) { return new Uri(c.scheme ?? this.scheme, c.authority ?? this.authority, c.path ?? this.path, c.query ?? this.query, c.fragment ?? this.fragment); }
  toString() { const enc = (x) => x.split("/").map(encodeURIComponent).join("/"); return `${this.scheme}:${this.authority || this.scheme === "file" ? "//" : ""}${this.authority}${enc(this.path)}${this.query ? "?" + this.query : ""}${this.fragment ? "#" + this.fragment : ""}`; }
  toJSON() { return { scheme: this.scheme, authority: this.authority, path: this.path, query: this.query, fragment: this.fragment, fsPath: this.fsPath, external: this.toString() }; }
}

class Location { constructor(uri, r) { this.uri = uri; this.range = r instanceof Position ? new Range(r, r) : r; } }
class Diagnostic { constructor(range, message, severity = 0) { this.range = range; this.message = message; this.severity = severity; } }
class DiagnosticRelatedInformation { constructor(location, message) { this.location = location; this.message = message; } }
class TextEdit {
  constructor(range, newText) { this.range = range; this.newText = newText; }
  static replace(r, t) { return new TextEdit(r, t); } static insert(p, t) { return new TextEdit(new Range(p, p), t); } static delete(r) { return new TextEdit(r, ""); }
  static setEndOfLine() { return new TextEdit(new Range(new Position(0, 0), new Position(0, 0)), ""); }
}
class WorkspaceEdit {
  constructor() { this._e = []; }
  get size() { return new Set(this._e.map((x) => x.uri.toString())).size; }
  replace(uri, r, t) { this._e.push({ uri, range: r, newText: t }); } insert(uri, p, t) { this.replace(uri, new Range(p, p), t); } delete(uri, r) { this.replace(uri, r, ""); }
  has(uri) { return this._e.some((x) => x.uri.toString() === uri.toString()); }
  set(uri, edits) { this._e = this._e.filter((x) => x.uri.toString() !== uri.toString()); for (const e of edits || []) this._e.push({ uri, range: e.range, newText: e.newText }); }
  get(uri) { return this._e.filter((x) => x.uri.toString() === uri.toString()).map((x) => new TextEdit(x.range, x.newText)); }
  entries() { const m = new Map(); for (const x of this._e) { const k = x.uri.toString(); if (!m.has(k)) m.set(k, [x.uri, []]); m.get(k)[1].push(new TextEdit(x.range, x.newText)); } return [...m.values()]; }
  createFile() {} deleteFile() {} renameFile() {}
}
class MarkdownString {
  constructor(value = "", supportThemeIcons = false) { this.value = value; this.supportThemeIcons = supportThemeIcons; this.isTrusted = false; this.supportHtml = false; }
  appendText(s) { this.value += String(s).replace(/[\\`*_{}[\]()#+\-.!]/g, "\\$&"); return this; } appendMarkdown(s) { this.value += s; return this; } appendCodeblock(code, lang = "") { this.value += "\n```" + lang + "\n" + code + "\n```\n"; return this; }
}
class SnippetString {
  constructor(value = "") { this.value = value; }
  appendText(s) { this.value += String(s).replace(/[$}\\]/g, "\\$&"); return this; } appendTabstop(n = 1) { this.value += "$" + n; return this; } appendPlaceholder(v, n = 1) { this.value += "${" + n + ":" + (typeof v === "function" ? (() => { const s = new SnippetString(); v(s); return s.value; })() : v) + "}"; return this; }
  appendChoice(vs, n = 1) { this.value += "${" + n + "|" + vs.join(",") + "|}"; return this; } appendVariable(name, d) { this.value += "${" + name + (d ? ":" + (typeof d === "function" ? "" : d) : "") + "}"; return this; }
}
class CompletionItem { constructor(label, kind) { this.label = label; this.kind = kind; } }
class CompletionList { constructor(items = [], isIncomplete = false) { this.items = items; this.isIncomplete = isIncomplete; } }
class Hover { constructor(contents, range) { this.contents = Array.isArray(contents) ? contents : [contents]; this.range = range; } }
class ThemeColor { constructor(id) { this.id = id; } }
class ThemeIcon { constructor(id, color) { this.id = id; this.color = color; } }
class RelativePattern { constructor(base, pattern) { this.base = typeof base === "string" ? base : base.uri ? base.uri.fsPath : base.fsPath; this.baseUri = Uri.file(this.base); this.pattern = pattern; } }
class TreeItem { constructor(label, state = 0) { this.label = label; this.collapsibleState = typeof label === "object" && !(typeof label === "string") && state === undefined ? 0 : state; } }
class CodeLens { constructor(range, command) { this.range = range; this.command = command; this.isResolved = !!command; } }
class FileSystemError extends Error {
  constructor(m) { super(typeof m === "string" ? m : "FileSystemError"); this.name = "FileSystemError"; }
  static FileNotFound(m) { const e = new FileSystemError(m); e.code = "FileNotFound"; return e; } static FileExists(m) { const e = new FileSystemError(m); e.code = "FileExists"; return e; }
  static FileNotADirectory(m) { const e = new FileSystemError(m); e.code = "FileNotADirectory"; return e; } static FileIsADirectory(m) { const e = new FileSystemError(m); e.code = "FileIsADirectory"; return e; }
  static NoPermissions(m) { const e = new FileSystemError(m); e.code = "NoPermissions"; return e; } static Unavailable(m) { const e = new FileSystemError(m); e.code = "Unavailable"; return e; }
}

const en = (names, start = 0) => { const o = {}; names.forEach((n, i) => { o[n] = i + start; o[i + start] = n; }); return o; };
const enums = {
  CompletionItemKind: en(["Text", "Method", "Function", "Constructor", "Field", "Variable", "Class", "Interface", "Module", "Property", "Unit", "Value", "Enum", "Keyword", "Snippet", "Color", "File", "Reference", "Folder", "EnumMember", "Constant", "Struct", "Event", "Operator", "TypeParameter", "User", "Issue"]),
  DiagnosticSeverity: en(["Error", "Warning", "Information", "Hint"]),
  DiagnosticTag: { Unnecessary: 1, Deprecated: 2 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  EndOfLine: { LF: 1, CRLF: 2 },
  ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 },
  TextEditorRevealType: { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 },
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  UIKind: { Desktop: 1, Web: 2 },
  FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  CompletionTriggerKind: { Invoke: 0, TriggerCharacter: 1, TriggerForIncompleteCompletions: 2 },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  SymbolKind: en(["File", "Module", "Namespace", "Package", "Class", "Method", "Property", "Field", "Constructor", "Enum", "Interface", "Function", "Variable", "Constant", "String", "Number", "Boolean", "Array", "Object", "Key", "Null", "EnumMember", "Struct", "Event", "Operator", "TypeParameter"]),
  DocumentHighlightKind: { Text: 0, Read: 1, Write: 2 },
  OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
  DecorationRangeBehavior: { OpenOpen: 0, ClosedClosed: 1, OpenClosed: 2, ClosedOpen: 3 },
  TextDocumentSaveReason: { Manual: 1, AfterDelay: 2, FocusOut: 3 },
  ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
};

const LANG_BY_EXT = { c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascriptreact", ts: "typescript", tsx: "typescriptreact", json: "json", jsonc: "jsonc", md: "markdown", py: "python", rs: "rust", go: "go", java: "java", cs: "csharp", sh: "shellscript", bash: "shellscript", yml: "yaml", yaml: "yaml", xml: "xml", html: "html", htm: "html", css: "css", scss: "scss", toml: "toml", ini: "ini", cmake: "cmake", s: "asm", asm: "asm", ld: "linkerscript", dts: "dts", dtsi: "dts", v: "verilog", sv: "systemverilog", vhd: "vhdl", vhdl: "vhdl", tcl: "tcl", txt: "plaintext", sql: "sql", lua: "lua", rb: "ruby", php: "php", swift: "swift", kt: "kotlin", bb: "bitbake", bbappend: "bitbake", bbclass: "bitbake", inc: "bitbake" };
const LANG_BY_NAME = { "CMakeLists.txt": "cmake", Makefile: "makefile", makefile: "makefile", Dockerfile: "dockerfile", ".gitignore": "ignore", Kconfig: "kconfig" };

module.exports = { Disposable, EventEmitter, CancellationTokenSource, NO_CANCEL, Position, Range, Selection, Uri, Location, Diagnostic, DiagnosticRelatedInformation, TextEdit, WorkspaceEdit, MarkdownString, SnippetString, CompletionItem, CompletionList, Hover, ThemeColor, ThemeIcon, RelativePattern, TreeItem, CodeLens, FileSystemError, enums, LANG_BY_EXT, LANG_BY_NAME, pathToFileURL, fileURLToPath };
