import { S } from "./state.js";
// Collegamento di clangd (LSP) all'editor: completamento, diagnostica, hover, definizione, riferimenti, rinomina, formattazione.
import { autocompletion, snippet } from "@codemirror/autocomplete";
import { hoverTooltip, EditorView } from "@codemirror/view";
import { setDiagnostics } from "@codemirror/lint";
import { ViewPlugin } from "@codemirror/view";
import { tabFacet, flags } from "./facets.js";
import { pathToUri, uriToPath, isCppFile, lspLanguageId, completionType, lspSnippetToCm, hoverBlocks, workspaceEditChanges, offsetToLineCol } from "./util.mjs";
import { h } from "./ui.js";

export function createLsp({ api, isWin, openAt, findTabByPath, onDiagnostics, onReferences, applyEditsToPath }) {
  const docs = new Map(); // uri -> {version}
  const timers = new Map();
  const pendingText = new Map();
  let ready = false;

  const uriOf = (tab) => pathToUri(tab.path);
  const posOf = (state, offset) => { const l = state.doc.lineAt(offset); return { line: l.number - 1, character: offset - l.from }; };
  const offsetOf = (doc, pos) => { const ln = Math.min(Math.max(pos.line + 1, 1), doc.lines); const l = doc.line(ln); return l.from + Math.min(pos.character, l.length); };
  const req = async (method, params) => { const r = await api.invoke("lsp:request", { method, params }); return r && r.error ? null : r && r.result; };
  const enabled = (tab) => tab && tab.path && isCppFile(tab.path);

  function open(tab, text) {
    if (!ready || !enabled(tab)) return;
    const uri = uriOf(tab);
    if (docs.has(uri)) return;
    docs.set(uri, { version: 1 });
    api.invoke("lsp:notify", { method: "textDocument/didOpen", params: { textDocument: { uri, languageId: lspLanguageId(tab.path), version: 1, text } } });
  }
  function flush(uri) {
    clearTimeout(timers.get(uri)); timers.delete(uri);
    const text = pendingText.get(uri);
    if (text === undefined) return;
    pendingText.delete(uri);
    const d = docs.get(uri);
    if (!d) return;
    d.version++;
    api.invoke("lsp:notify", { method: "textDocument/didChange", params: { textDocument: { uri, version: d.version }, contentChanges: [{ text }] } });
  }
  function change(tab, doc) {
    if (!ready || !enabled(tab)) return;
    const uri = uriOf(tab);
    if (!docs.has(uri)) return open(tab, doc.toString());
    pendingText.set(uri, doc);
    clearTimeout(timers.get(uri));
    timers.set(uri, setTimeout(() => { const d = pendingText.get(uri); if (d !== undefined) pendingText.set(uri, d.toString()); flush(uri); }, 250));
  }
  // flush sincrono dell'eventuale testo in sospeso (Text -> string)
  const flushNow = (tab) => { const uri = uriOf(tab); const d = pendingText.get(uri); if (d !== undefined) { pendingText.set(uri, typeof d === "string" ? d : d.toString()); flush(uri); } };
  function close(tab) {
    if (!enabled(tab)) return;
    const uri = uriOf(tab);
    if (docs.delete(uri)) api.invoke("lsp:notify", { method: "textDocument/didClose", params: { textDocument: { uri } } });
    pendingText.delete(uri); clearTimeout(timers.get(uri));
  }
  function saved(tab) { if (ready && enabled(tab) && docs.has(uriOf(tab))) api.invoke("lsp:notify", { method: "textDocument/didSave", params: { textDocument: { uri: uriOf(tab) } } }); }
  function reset() { docs.clear(); pendingText.clear(); for (const t of timers.values()) clearTimeout(t); timers.clear(); }

  function diagnosticsFor(state, list) {
    const doc = state.doc;
    return (list || []).map((d) => {
      const from = offsetOf(doc, d.range.start);
      let to = offsetOf(doc, d.range.end);
      if (to <= from) to = Math.min(doc.length, from + 1);
      return { from, to, severity: d.severity === 1 ? "error" : d.severity === 2 ? "warning" : "info", message: d.message, source: d.source || "clangd" };
    });
  }

  function onNotification({ method, params }) {
    if (method === "textDocument/publishDiagnostics") {
      const path = uriToPath(params.uri, isWin);
      const tab = findTabByPath(path);
      if (tab) tab.rawDiags = params.diagnostics || [];
      onDiagnostics(path, params.diagnostics || [], tab);
    } else if (method === "workspace/applyEdit") {
      for (const [uri, edits] of workspaceEditChanges(params && params.edit)) applyEditsToPath(uriToPath(uri, isWin), edits);
    }
  }

  const completionSource = async (ctx) => {
    const tab = ctx.state.facet(tabFacet);
    if (!ready || !enabled(tab)) return null;
    const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 2), ctx.pos);
    const trigger = /(\.|->|::)$/.test(before);
    const word = ctx.matchBefore(/\w*/);
    if (!ctx.explicit && !trigger && (!word || word.from === word.to)) return null;
    change(tab, ctx.state.doc); flushNow(tab);
    const res = await req("textDocument/completion", { textDocument: { uri: uriOf(tab) }, position: posOf(ctx.state, ctx.pos), context: { triggerKind: ctx.explicit ? 1 : trigger ? 2 : 1, ...(trigger ? { triggerCharacter: before.slice(-1) === ">" ? ">" : before.slice(-1) } : {}) } });
    if (!res || ctx.aborted) return null;
    const items = Array.isArray(res) ? res : res.items || [];
    const options = items.slice(0, 400).map((it) => {
      const label = (it.filterText || it.label || "").trim();
      const insert = (it.textEdit && it.textEdit.newText) || it.insertText || label;
      const o = { label, type: completionType(it.kind), detail: (it.labelDetails && (it.labelDetails.detail || "")) || it.detail || "", boost: it.sortText ? -it.sortText.charCodeAt(0) / 255 : 0 };
      if (it.documentation) { const doc = typeof it.documentation === "string" ? it.documentation : it.documentation.value; if (doc) o.info = () => h("div", { class: "cm-doc", text: doc.slice(0, 800) }); }
      o.apply = it.insertTextFormat === 2 && /\$/.test(insert) ? snippet(lspSnippetToCm(insert)) : insert;
      return o;
    });
    return { from: trigger ? ctx.pos : word.from, options, validFor: /^\w*$/ };
  };

  const hover = hoverTooltip(async (view, pos) => {
    const tab = view.state.facet(tabFacet);
    if (!ready || !enabled(tab) || flags.debugStopped) return null;
    change(tab, view.state.doc); flushNow(tab);
    const res = await req("textDocument/hover", { textDocument: { uri: uriOf(tab) }, position: posOf(view.state, pos) });
    if (!res || !res.contents) return null;
    const blocks = hoverBlocks(res.contents);
    if (!blocks.length) return null;
    return { pos, above: true, create: () => ({ dom: h("div", { class: "cm-hover" }, ...blocks.map((b) => h(b.code ? "pre" : "div", { text: b.text }))) }) };
  }, { hideOnChange: true, hoverTime: 350 });

  const syncPlugin = ViewPlugin.fromClass(class {
    constructor(view) { const tab = view.state.facet(tabFacet); if (enabled(tab)) open(tab, view.state.doc.toString()); }
    update(u) { if (u.docChanged) { const tab = u.state.facet(tabFacet); if (enabled(tab)) change(tab, u.state.doc); } }
  });

  const extension = () => [autocompletion({ override: [completionSource], activateOnTyping: true, icons: false, maxRenderedOptions: 60 }), hover, syncPlugin];

  async function definition(view) {
    const tab = view.state.facet(tabFacet);
    if (!ready || !enabled(tab)) return;
    flushNow(tab);
    const res = await req("textDocument/definition", { textDocument: { uri: uriOf(tab) }, position: posOf(view.state, view.state.selection.main.head) });
    const loc = Array.isArray(res) ? res[0] : res;
    if (!loc) return;
    const uri = loc.targetUri || loc.uri, range = loc.targetSelectionRange || loc.targetRange || loc.range;
    openAt(uriToPath(uri, isWin), range.start.line + 1, range.start.character + 1);
  }

  async function references(view) {
    const tab = view.state.facet(tabFacet);
    if (!ready || !enabled(tab)) return;
    flushNow(tab);
    const res = await req("textDocument/references", { textDocument: { uri: uriOf(tab) }, position: posOf(view.state, view.state.selection.main.head), context: { includeDeclaration: true } });
    await onReferences((res || []).map((r) => ({ file: uriToPath(r.uri, isWin), line: r.range.start.line + 1, col: r.range.start.character + 1, len: r.range.end.character - r.range.start.character })));
  }

  /** Rinomina con anteprima: confirm({files:[{path, count}]}) deve risolvere true per applicare. */
  async function rename(view, newName, confirm) {
    const tab = view.state.facet(tabFacet);
    if (!ready || !enabled(tab) || !newName) return 0;
    flushNow(tab);
    const res = await req("textDocument/rename", { textDocument: { uri: uriOf(tab) }, position: posOf(view.state, view.state.selection.main.head), newName });
    const changes = workspaceEditChanges(res);
    if (!changes.size) return 0;
    if (confirm && !(await confirm({ files: [...changes].map(([uri, edits]) => ({ path: uriToPath(uri, isWin), count: edits.length })) }))) return -1;
    let files = 0;
    for (const [uri, edits] of changes) { await applyEditsToPath(uriToPath(uri, isWin), edits); files++; }
    return files;
  }

  /** Gerarchia delle chiamate: dir "in" = chi chiama il simbolo, "out" = cosa chiama. Mostra le posizioni nel pannello Risultati. */
  async function callHierarchy(view, dir) {
    const tab = view.state.facet(tabFacet);
    if (!ready || !enabled(tab)) return null;
    flushNow(tab);
    const roots = await req("textDocument/prepareCallHierarchy", { textDocument: { uri: uriOf(tab) }, position: posOf(view.state, view.state.selection.main.head) });
    if (!roots || !roots.length) return { name: "", items: [] };
    const item = roots[0];
    const calls = (await req(dir === "out" ? "callHierarchy/outgoingCalls" : "callHierarchy/incomingCalls", { item })) || [];
    const items = [];
    for (const c of calls) {
      const target = dir === "out" ? c.to : c.from;
      for (const r of (dir === "out" ? [{ start: target.selectionRange.start, end: target.selectionRange.end }] : c.fromRanges)) items.push({ file: uriToPath(target.uri, isWin), line: r.start.line + 1, col: r.start.character + 1, len: Math.max(r.end.character - r.start.character, 1), fn: target.name });
    }
    return { name: item.name, items };
  }

  /** Azioni rapide (correzioni e refactoring) disponibili nella posizione del cursore: [{title, kind, run()}]. */
  async function codeActions(view) {
    const tab = view.state.facet(tabFacet);
    if (!ready || !enabled(tab)) return [];
    flushNow(tab);
    const sel = view.state.selection.main;
    const start = posOf(view.state, sel.from), end = posOf(view.state, sel.to);
    const diags = (tab.rawDiags || []).filter((d) => d.range && d.range.start.line <= end.line && d.range.end.line >= start.line);
    const res = await req("textDocument/codeAction", { textDocument: { uri: uriOf(tab) }, range: { start, end }, context: { diagnostics: diags, only: ["quickfix", "refactor", "source"] } });
    return (res || []).filter((a) => a && a.title).map((a) => ({
      title: a.title, kind: a.kind || "", preferred: !!a.isPreferred,
      run: async () => {
        let act = a;
        if (!act.edit && !act.command) { try { act = (await req("codeAction/resolve", a)) || a; } catch (e) { /* senza resolve */ } }
        if (act.edit) for (const [uri, edits] of workspaceEditChanges(act.edit)) await applyEditsToPath(uriToPath(uri, isWin), edits);
        const cmd = act.command && typeof act.command === "object" ? act.command : typeof act.command === "string" ? { command: act.command, arguments: act.arguments } : null;
        if (cmd) await req("workspace/executeCommand", { command: cmd.command, arguments: cmd.arguments || [] });
      },
    }));
  }

  async function format(view) {
    const tab = view.state.facet(tabFacet);
    if (!ready || !enabled(tab)) return false;
    flushNow(tab);
    const res = await req("textDocument/formatting", { textDocument: { uri: uriOf(tab) }, options: { tabSize: Number(S.settings.tabSize) || 4, insertSpaces: S.settings.insertSpaces !== false } });
    if (!res || !res.length) return false;
    const doc = view.state.doc;
    view.dispatch({ changes: res.map((e) => ({ from: offsetOf(doc, e.range.start), to: offsetOf(doc, e.range.end), insert: e.newText })) });
    return true;
  }

  const wordAt = (view) => { const r = view.state.wordAt(view.state.selection.main.head); return r ? view.state.sliceDoc(r.from, r.to) : ""; };

  return { extension, open, change, close, saved, reset, onNotification, diagnosticsFor, definition, references, rename, callHierarchy, codeActions, format, wordAt, setReady: (v) => { ready = v; if (!v) reset(); }, isReady: () => ready, flushNow, setDiagnosticsFor: (state, list) => setDiagnostics(state, diagnosticsFor(state, list)) };
}
