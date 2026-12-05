// Parser di output di strumenti di analisi (cppcheck, Valgrind, sanitizer, CTest) e generatori di configurazione.
"use strict";
const path = require("path");

function parseCppcheck(text) {
  const out = [];
  for (const l of text.split(/\r?\n/)) {
    const m = /^(.+?)\|(\d+)\|(\d+)\|(\w+)\|([^|]+)\|(.*)$/.exec(l);
    if (m) out.push({ file: m[1], line: +m[2], col: +m[3], severity: m[4], id: m[5], message: m[6] });
  }
  return out;
}

const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tag = (b, n) => { const m = new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(b); return m ? decode(m[1].trim()) : ""; };

/** Ritorna [{kind, what, frames:[{fn,file,line}], aux:[]}] dal XML di Valgrind. Il percorso e' dir/file quando presente. */
function parseValgrindXml(xml) {
  const out = [];
  for (const m of xml.matchAll(/<error>([\s\S]*?)<\/error>/g)) {
    const b = m[1];
    const stack = /<stack>([\s\S]*?)<\/stack>/.exec(b);
    const frames = stack ? [...stack[1].matchAll(/<frame>([\s\S]*?)<\/frame>/g)].map((f) => {
      const file = tag(f[1], "file"), dir = tag(f[1], "dir");
      return { fn: tag(f[1], "fn"), file: file ? (dir ? path.join(dir, file) : file) : "", line: +tag(f[1], "line") || 0 };
    }) : [];
    out.push({ kind: tag(b, "kind"), what: tag(b, "what") || tag(b, "text"), frames, aux: [...b.matchAll(/<auxwhat>([\s\S]*?)<\/auxwhat>/g)].map((a) => decode(a[1].trim())) });
  }
  return out;
}

const FRAME = /^\s*#(\d+)\s+(?:0x[0-9a-fA-F]+\s+in\s+)?(\S+)\s+(.+?):(\d+)(?::(\d+))?(?:\s+\(.*\))?\s*$/;
const HEADER = /^(?:==\d+==)?\s*(?:ERROR|WARNING): (AddressSanitizer|LeakSanitizer|ThreadSanitizer|MemorySanitizer): (.+)$/;
const UBSAN = /^(.+?):(\d+):(\d+): runtime error: (.+)$/;

/** Report di ASan/LSan/TSan/MSan/UBSan: [{tool, message, frames:[{fn,file,line,col}]}]. */
function parseSanitizer(text) {
  const reports = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    let m = UBSAN.exec(raw);
    if (m) { reports.push({ tool: "UndefinedBehaviorSanitizer", message: m[4], frames: [{ fn: "", file: m[1], line: +m[2], col: +m[3] }] }); cur = null; continue; }
    m = HEADER.exec(raw);
    if (m) { cur = { tool: m[1], message: m[2].replace(/ on address.*$/, "").replace(/ \(pc .*$/, "").replace(/\s*\(pid=\d+\)/, ""), frames: [] }; reports.push(cur); continue; }
    if (/^SUMMARY:/.test(raw)) { cur = null; continue; }
    if (cur && cur.frames.length < 40 && (m = FRAME.exec(raw))) cur.frames.push({ fn: m[2], file: m[3], line: +m[4], col: m[5] ? +m[5] : 0 });
  }
  return reports;
}

/** Primo frame che sta dentro root (se dato), altrimenti il primo con file. */
function firstUserFrame(frames, root) {
  const inRoot = (f) => f.file && (!root || path.resolve(root, f.file).startsWith(path.resolve(root) + path.sep));
  return frames.find(inRoot) || null;
}

function parseCtestJson(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { return []; }
  return (j.tests || []).map((t) => t.name).filter(Boolean);
}

function clangdFile({ dbDir = "build/debug" } = {}) {
  return `# Generato da CannIDE
CompileFlags:
  CompilationDatabase: ${dbDir}
  Remove: [-specs=*, -fno-tree-loop-distribute-patterns, -mno-unaligned-access, -fstack-usage, -fanalyzer, -mlong-calls]
Diagnostics:
  ClangTidy:
    FastCheckFilter: Loose
    Add: [bugprone-*, clang-analyzer-*, cert-*, performance-*, portability-*, misc-*, readability-*]
    Remove: [readability-magic-numbers, readability-identifier-length, bugprone-easily-swappable-parameters, cert-dcl37-c, cert-dcl51-cpp, readability-braces-around-statements]
  UnusedIncludes: Strict
InlayHints:
  Enabled: true
  ParameterNames: true
  DeducedTypes: true
Completion:
  AllScopes: true
`;
}

const clangFormatFile = () => `# Generato da CannIDE
BasedOnStyle: LLVM
IndentWidth: 4
ColumnLimit: 100
AllowShortFunctionsOnASingleLine: None
BreakBeforeBraces: Linux
PointerAlignment: Right
`;

const CLANGD_ARGS = ["--background-index", "--clang-tidy", "--header-insertion=iwyu", "--completion-style=detailed", "--function-arg-placeholders", "--pch-storage=memory"];

/** Aggiorna l'elenco argomenti di clangd: rimuove i vecchi --query-driver e aggiunge quello nuovo, mantenendo gli altri. */
function mergeClangdArgs(existing, queryDriverValue) {
  const cur = Array.isArray(existing) && existing.length ? existing.filter((a) => !a.startsWith("--query-driver=")) : [...CLANGD_ARGS];
  if (queryDriverValue) cur.push(`--query-driver=${queryDriverValue}`);
  return cur;
}

const ARG_OK = /^--?[A-Za-z0-9_\-]+(=[A-Za-z0-9_.+\-=:,\/*{}|$ ]*)?$/;
const validArgs = (arr) => Array.isArray(arr) && arr.every((a) => typeof a === "string" && ARG_OK.test(a));

/** Argomenti di gcovr: ignora i file di prova del compilatore generati da CMake. */
function gcovrArgs(buildDir, htmlFile) {
  const a = ["--root", ".", "--object-directory", buildDir, "--exclude-directories", ".*CompilerId.*", "--filter", "src/", "--print-summary"];
  if (htmlFile) a.push("--html-details", htmlFile);
  return a;
}

/** Output di compilatori: GCC/Clang (file:riga:col: errore: msg) e MSVC (file(riga,col): error C1234: msg). */
function parseCompilerOutput(text) {
  const out = [];
  const gcc = /^(?:In file included from )?(.+?):(\d+):(?:(\d+):)? (fatal error|error|warning|note): (.*)$/;
  const msvc = /^(.+?)\((\d+)(?:,(\d+))?\): (error|warning) ([A-Z]+\d+): (.*)$/;
  for (const raw of text.split(/\r?\n/)) {
    let m = gcc.exec(raw);
    if (m && !/^\s/.test(raw)) { out.push({ file: m[1], line: +m[2], col: m[3] ? +m[3] : 1, severity: /error/.test(m[4]) ? "error" : m[4] === "note" ? "info" : "warning", message: m[5] }); continue; }
    m = msvc.exec(raw);
    if (m) out.push({ file: m[1], line: +m[2], col: m[3] ? +m[3] : 1, severity: m[4], message: `${m[5]}: ${m[6]}` });
  }
  return out;
}

module.exports = { parseCompilerOutput, gcovrArgs, parseCppcheck, parseValgrindXml, parseSanitizer, firstUserFrame, parseCtestJson, clangdFile, clangFormatFile, mergeClangdArgs, validArgs, CLANGD_ARGS };
