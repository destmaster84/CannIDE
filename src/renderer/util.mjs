// Funzioni pure usate dall'interfaccia (testabili con node:test).

export const isWin = (p) => /^[A-Za-z]:[\\/]/.test(p) || p.includes("\\");
export const sepOf = (p) => (isWin(p) ? "\\" : "/");
export const basename = (p) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
export const dirname = (p) => { const m = p.replace(/[\\/]+$/, ""); const i = Math.max(m.lastIndexOf("/"), m.lastIndexOf("\\")); return i <= 0 ? m.slice(0, i + 1) || "/" : m.slice(0, i); };
export const joinPath = (base, ...parts) => { const s = sepOf(base); return [base.replace(/[\\/]+$/, ""), ...parts].join(s); };
export const extname = (p) => { const b = basename(p); const i = b.lastIndexOf("."); return i <= 0 ? "" : b.slice(i + 1).toLowerCase(); };
export const relPath = (root, p) => (root && p.toLowerCase().startsWith(root.toLowerCase()) ? p.slice(root.length).replace(/^[\\/]+/, "") : p);
export const samePath = (a, b) => (isWin(a) || isWin(b) ? a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase() : a === b);

export function pathToUri(p) {
  const s = p.replace(/\\/g, "/");
  const enc = s.split("/").map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join("/");
  return /^[A-Za-z]:/.test(s) ? "file:///" + enc : "file://" + enc;
}
export function uriToPath(u, win) {
  let p = decodeURIComponent(u.replace(/^file:\/\//, ""));
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
  return win || /^[A-Za-z]:/.test(p) ? p.replace(/\//g, "\\") : p;
}

/** Punteggio fuzzy (0 = nessuna corrispondenza). Premia inizio parola, consecutivi e nome file. */
export function fuzzyScore(query, text) {
  if (!query) return 1;
  const q = query.toLowerCase(), t = text.toLowerCase();
  let ti = 0, score = 0, prev = -2;
  const base = Math.max(t.lastIndexOf("/"), t.lastIndexOf("\\")) + 1;
  for (let qi = 0; qi < q.length; qi++) {
    const f = t.indexOf(q[qi], ti);
    if (f < 0) return 0;
    let s = 1;
    if (f === prev + 1) s += 4;
    if (f === 0 || /[\\/_.\- ]/.test(t[f - 1])) s += 3;
    if (f >= base) s += 2;
    score += s;
    prev = f; ti = f + 1;
  }
  return score + (t.slice(base).includes(q) ? 10 : 0) - t.length * 0.01;
}

export function lineColToOffset(text, line, character) {
  let off = 0;
  for (let i = 0; i < line; i++) { const n = text.indexOf("\n", off); if (n < 0) return text.length; off = n + 1; }
  const end = text.indexOf("\n", off);
  const lineLen = (end < 0 ? text.length : end) - off;
  return off + Math.min(character, lineLen);
}
export function offsetToLineCol(text, offset) {
  let line = 0, last = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < offset; i = text.indexOf("\n", i + 1)) { line++; last = i + 1; }
  return { line, character: offset - last };
}

/** Applica TextEdit LSP (range + newText) a un testo. */
export function applyTextEdits(text, edits) {
  const withOff = edits.map((e) => ({ from: lineColToOffset(text, e.range.start.line, e.range.start.character), to: lineColToOffset(text, e.range.end.line, e.range.end.character), insert: e.newText }));
  withOff.sort((a, b) => b.from - a.from || b.to - a.to);
  let out = text;
  for (const e of withOff) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/** WorkspaceEdit -> Map(uri -> TextEdit[]). */
export function workspaceEditChanges(we) {
  const m = new Map();
  if (!we) return m;
  for (const [uri, edits] of Object.entries(we.changes || {})) m.set(uri, edits);
  for (const dc of we.documentChanges || []) if (dc.textDocument && dc.edits) m.set(dc.textDocument.uri, [...(m.get(dc.textDocument.uri) || []), ...dc.edits]);
  return m;
}

/** Snippet LSP -> snippet CodeMirror ($1 -> ${1}, ${1:x} resta, $0 rimosso). */
export function lspSnippetToCm(s) {
  return s.replace(/\\\$/g, "\u0000").replace(/\$\{(\d+)\|([^}|]*)[^}]*\}/g, "${$1:$2}").replace(/\$(\d+)/g, (_, n) => (n === "0" ? "" : "${" + n + "}")).replace(/\$\{0\}/g, "").replace(/\u0000/g, "\\$");
}

const KIND = { 1: "text", 2: "method", 3: "function", 4: "function", 5: "property", 6: "variable", 7: "class", 8: "interface", 9: "namespace", 10: "property", 11: "keyword", 12: "constant", 13: "enum", 14: "keyword", 15: "text", 16: "constant", 17: "text", 18: "text", 19: "namespace", 20: "enum", 21: "constant", 22: "type", 23: "keyword", 24: "keyword", 25: "type" };
export const completionType = (k) => KIND[k] || "text";

export const LANG_ID = { c: "c", h: "cpp", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", ino: "cpp" };
export const isCppFile = (p) => extname(p) in LANG_ID;
export const lspLanguageId = (p) => LANG_ID[extname(p)] || "cpp";

/** Elenco semplice di markdown di hover -> blocchi [{code:boolean, text}] */
export function hoverBlocks(contents) {
  let text = "";
  const one = (c) => (typeof c === "string" ? c : c && c.value ? (c.language ? "```" + c.language + "\n" + c.value + "\n```" : c.value) : "");
  text = Array.isArray(contents) ? contents.map(one).join("\n\n") : one(contents);
  const blocks = [];
  const re = /```[a-z+]*\n([\s\S]*?)```/g;
  let last = 0, m;
  while ((m = re.exec(text))) { if (m.index > last) blocks.push({ code: false, text: text.slice(last, m.index).trim() }); blocks.push({ code: true, text: m[1].trimEnd() }); last = re.lastIndex; }
  if (last < text.length) blocks.push({ code: false, text: text.slice(last).trim() });
  return blocks.filter((b) => b.text);
}

const SEVERITY_RANK = { error: 0, warning: 1, info: 2 };
/** Raggruppa le diagnostiche per file: file in ordine alfabetico, dentro ogni file prima gli errori poi per riga.
 *  `byFile` e' una Map<file, diagnostiche[]> (come S.problems); `query` filtra su messaggio e percorso. */
export function groupProblems(byFile, query = "", limit = 500) {
  const q = String(query || "").toLowerCase();
  const groups = new Map();
  for (const list of byFile.values()) for (const p of list) {
    if (q && !(p.message + p.file).toLowerCase().includes(q)) continue;
    if (!groups.has(p.file)) groups.set(p.file, []);
    groups.get(p.file).push(p);
  }
  return [...groups]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([file, items]) => [file, items.length, [...items].sort((a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3) || a.line - b.line).slice(0, limit)]);
}
