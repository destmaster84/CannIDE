// Collegamento tra l'extension host (processo separato) e l'interfaccia: comandi, messaggi, provider dell'editor, diagnostica, barra di stato.
import { extend } from "../../lib/i18n.js";
import { hoverTooltip } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { snippet } from "@codemirror/autocomplete";
import { h, toast, formDialog, choiceDialog, debounce } from "./ui.js";
import { S, apiT as api, on, registerCommand, runCommand, commands } from "./state.js";
import { output, setProblems } from "./panels.js";

const EX = {};
const T = (it, en) => { EX[it] = en; return it; };
T("Eseguire il codice dell'estensione «{}»?", "Run the code of extension “{}”?");
T("Le estensioni VS Code sono programmi: possono leggere e modificare i tuoi file e usare la rete, come in VS Code. Autorizza solo estensioni di cui ti fidi.", "VS Code extensions are programs: they can read and change your files and use the network, as in VS Code. Only allow extensions you trust.");
T("Autorizza", "Allow"); T("Non ora", "Not now"); T("Non autorizzare mai", "Never allow");
T("Extension host riavviato.", "Extension host restarted."); T("Extension host: riavvia", "Extension host: restart"); T("Extension host: mostra registro", "Extension host: show log");
T("Estensione {}: attivazione non riuscita", "Extension {}: activation failed");
T("Scegli…", "Choose…"); T("Elementi", "Items"); T("Valore", "Value"); T("Estensione", "Extension");
extend(EX);

const hostEvents = {};
let providers = [], hostCommands = new Set(), running = false, askedThisSession = new Set();
const L = { ext: "ext" };
const lineCol = (doc, off) => { const l = doc.lineAt(off); return { line: l.number - 1, character: off - l.from }; };
const offsetOf = (doc, p) => { const n = Math.min(Math.max(p.line + 1, 1), doc.lines); const l = doc.line(n); return l.from + Math.min(p.character, l.length); };
const docOfTab = (t) => (t.id === S.activeId && t.kind === "file" ? S.fn.getView().state.doc : t.state ? t.state.doc : null);
const has = (kind) => running && providers.some((p) => p.kind === kind);
const tabFor = (p) => S.tabs.find((t) => t.path && t.path === p);

// ---------- documenti ----------
const ver = new WeakMap();
const bump = (t) => { const v = (ver.get(t) || 0) + 1; ver.set(t, v); return v; };
const sendDoc = (op, t, extra = {}) => { if (!running || !t || t.kind !== "file" || !t.path) return; const d = docOfTab(t); api.invoke("exthost:send", { t: "doc", op, path: t.path, text: op === "close" || !d ? undefined : d.toString(), version: ver.get(t) || 1, dirty: !!t.dirty, ...extra }).catch(() => {}); };
const sendEditorSoon = debounce(() => { const t = S.fn.activeFileTab(); if (!running) return; if (!t || !t.path) return void api.invoke("exthost:send", { t: "editor", path: null, selections: [] }).catch(() => {}); const v = S.fn.getView(); const d = v.state.doc; api.invoke("exthost:send", { t: "editor", path: t.path, selections: v.state.selection.ranges.map((r) => ({ anchor: lineCol(d, r.anchor), active: lineCol(d, r.head) })) }).catch(() => {}); }, 120);
const changeSoon = new Map();
function docChanged(t) { if (!running || !t.path) return; bump(t); clearTimeout(changeSoon.get(t)); changeSoon.set(t, setTimeout(() => sendDoc("change", t), 250)); }
function extDoc(op, tab) {
  if (!running || !tab) return;
  if (op === "change") docChanged(tab); else if (op === "save") { bump(tab); sendDoc("save", tab); } else if (op === "close") sendDoc("close", tab); else if (op === "open") { sendDoc("open", tab); sendEditorSoon(); } else if (op === "selection") sendEditorSoon();
}
const flushDoc = async (t) => { if (changeSoon.has(t)) { clearTimeout(changeSoon.get(t)); changeSoon.delete(t); sendDoc("change", t); } };

// ---------- estensioni CodeMirror ----------
const toSnippet = (s) => s.replace(/\$\{(\d+)\|([^}|]*)\|\}/g, (m, n, c) => "${" + n + ":" + c.split(",")[0] + "}").replace(/\$(\d+)/g, (m, n) => "${" + (n === "0" ? "" : n) + "}").replace(/\$\{0\}/g, "${}");
const KIND = ["text", "method", "function", "function", "property", "variable", "class", "interface", "namespace", "property", "keyword", "constant", "enum", "keyword", "text", "constant", "text", "text", "text", "enum", "constant", "class", "event", "keyword", "type"];
async function completion(ctx, tab) {
  if (!has("completion") || !tab.path) return null;
  const word = ctx.matchBefore(/[\w$]*/); const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 1), ctx.pos);
  const trig = providers.filter((p) => p.kind === "completion").flatMap((p) => p.triggers || []);
  const isTrig = trig.includes(before);
  if (!ctx.explicit && !isTrig && (!word || word.from === word.to)) return null;
  await flushDoc(tab);
  const doc = ctx.state.doc;
  const items = await api.invoke("exthost:provide", { kind: "completion", params: { path: tab.path, text: doc.toString(), version: ver.get(tab) || 1, position: lineCol(doc, ctx.pos), trigger: isTrig ? before : "" } }).catch(() => []);
  if (!items.length || ctx.aborted) return null;
  const from = word ? word.from : ctx.pos;
  return { from, options: items.map((it) => {
    const o = { label: it.label, detail: it.detail || undefined, type: KIND[it.kind] || "text", boost: it.preselect ? 99 : 0, info: it.documentation ? () => { const d = document.createElement("div"); d.style.whiteSpace = "pre-wrap"; d.textContent = it.documentation; return d; } : undefined };
    const rg = it.range ? { from: offsetOf(doc, it.range.start), to: offsetOf(doc, it.range.end) } : null;
    const text = it.insertText !== undefined ? it.insertText : it.label;
    if (it.snippet) o.apply = (view, c, f, t) => { const a = rg ? rg.from : f, b = rg ? rg.to : t; view.dispatch({ changes: { from: a, to: b, insert: "" }, selection: { anchor: a } }); snippet(toSnippet(text))(view, c, a, a); };
    else if (rg || text !== it.label) o.apply = (view, c, f, t) => view.dispatch({ changes: { from: rg ? rg.from : f, to: rg ? rg.to : t, insert: text }, selection: { anchor: (rg ? rg.from : f) + text.length } });
    return o;
  }), validFor: /^[\w$]*$/ };
}
const plain = (md) => md.replace(/```[a-z+#-]*\n?/gi, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
export function extHostExtensions(tab) {
  return [
    // il completamento si aggiunge a quello dell'editor tramite i dati di linguaggio (con clangd attivo resta quello di clangd)
    EditorState.languageData.of(() => [{ autocomplete: (ctx) => completion(ctx, tab) }]),
    hoverTooltip(async (view, pos) => {
      if (!has("hover") || !tab.path) return null;
      await flushDoc(tab);
      const doc = view.state.doc;
      const r = await api.invoke("exthost:provide", { kind: "hover", params: { path: tab.path, text: doc.toString(), version: ver.get(tab) || 1, position: lineCol(doc, pos) } }).catch(() => []);
      if (!r.length) return null;
      return { pos, end: r[0].range ? offsetOf(doc, r[0].range.end) : pos, above: true, create: () => { const d = h("div", { class: "ext-hover" }); d.style.cssText = "padding:6px 8px;max-width:520px;white-space:pre-wrap;font-size:12px"; d.textContent = r.map((x) => plain(x.text)).join("\n\n"); return { dom: d }; } };
    }, { hoverTime: 350 }),
  ];
}

/** Definizione/riferimenti/formattazione tramite provider delle estensioni. Ritorna true se gestito. */
export async function extDefinition(view, tab) {
  if (!has("definition") || !tab || !tab.path) return false;
  await flushDoc(tab);
  const pos = view.state.selection.main.head;
  const r = await api.invoke("exthost:provide", { kind: "definition", params: { path: tab.path, text: view.state.doc.toString(), position: lineCol(view.state.doc, pos) } }).catch(() => []);
  if (!r.length) return false;
  const x = r[0]; await S.fn.openAt(x.path, x.range.start.line + 1, x.range.start.character + 1, 0); return true;
}
export async function extFormat(view, tab) {
  if (!has("formatting") || !tab || !tab.path) return false;
  await flushDoc(tab);
  const doc = view.state.doc;
  const r = await api.invoke("exthost:provide", { kind: "formatting", params: { path: tab.path, text: doc.toString(), tabSize: Number(S.settings.tabSize) || 4, insertSpaces: S.settings.insertSpaces !== false } }).catch(() => []);
  if (!r.length) return false;
  view.dispatch({ changes: r.map((e) => ({ from: offsetOf(doc, e.range.start), to: offsetOf(doc, e.range.end), insert: e.newText })) });
  return true;
}
export const extHas = has;

// ---------- richieste dall'host ----------
async function applyEdits(list) {
  const byFile = new Map(); for (const e of list) { if (!byFile.has(e.path)) byFile.set(e.path, []); byFile.get(e.path).push(e); }
  for (const [p, es] of byFile) {
    let t = tabFor(p); if (!t) { await S.fn.openFile(p); t = tabFor(p); } if (!t) return false;
    const d = docOfTab(t); if (!d) return false;
    S.fn.dispatchToTab(t, { changes: es.map((e) => ({ from: offsetOf(d, e.range.start), to: offsetOf(d, e.range.end), insert: e.newText })) });
  }
  return true;
}
const BUILTIN = { "workbench.action.showCommands": "palette", "workbench.action.files.save": "file.save", "workbench.action.files.saveAll": "file.saveAll", "editor.action.formatDocument": "lsp.format", "workbench.action.openSettings": "prefs.open", "workbench.action.reloadWindow": "exthost.restart" };
async function onRequest(kind, p) {
  if (kind === "message") {
    const level = p.level === "error" ? "error" : p.level === "warn" ? "warn" : "info";
    if (!p.items.length) { toast(p.text, level, 6000); return null; }
    const i = await choiceDialog(p.ext || "CannIDE", p.text, [...p.items, "Annulla"]); return i < 0 || i >= p.items.length ? null : i;
  }
  if (kind === "quickpick") {
    const labels = p.items.map((x) => x.label + (x.description ? "  —  " + x.description : ""));
    if (p.many) { const r = await formDialog({ title: p.title || p.placeHolder || "Elementi", fields: p.items.map((x, i) => ({ key: "k" + i, type: "check", label: labels[i], value: !!x.picked })) }); return r ? p.items.map((x, i) => (r["k" + i] ? x.i : -1)).filter((i) => i >= 0) : null; }
    const r = await formDialog({ title: p.title || "Scegli…", okLabel: "OK", fields: [{ key: "v", type: "select", label: p.placeHolder || "Elementi", value: "0", options: labels.map((l, i) => ({ value: String(i), label: l })) }] });
    return r ? p.items[Number(r.v)].i : null;
  }
  if (kind === "input") { const r = await formDialog({ title: p.title || "Valore", fields: [{ key: "v", label: p.prompt || p.placeHolder || "Valore", type: p.password ? "password" : "text", value: p.value || "", hint: p.placeHolder || "" }, ...(p.error ? [{ key: "e", type: "info", label: "⚠ " + p.error }] : [])] }); return r ? r.v : null; }
  if (kind === "openFile") { const s = p.selection; await S.fn.openAt(p.path, s ? s.start.line + 1 : undefined, s ? s.start.character + 1 : undefined, 0); return true; }
  if (kind === "applyEdit") return applyEdits(p.edits);
  if (kind === "saveDoc" || kind === "saveAll") { await S.fn.saveAll(); return true; }
  if (kind === "command") { const id = BUILTIN[p.id] || p.id; if (id === "palette") { runCommand("palette"); return null; } if (p.id === "vscode.open" && p.args && p.args[0]) { const u = p.args[0]; await S.fn.openFile(u.fsPath || u.path); return null; } if (commands.has(id)) return runCommand(id, ...(p.args || [])); if (/^setContext$|^workbench\.|^editor\./.test(p.id)) return null; throw new Error("comando sconosciuto: " + p.id); }
  return null;
}

// ---------- eventi dall'host ----------
const chans = new Map();
function onEvent({ name, payload: m }) {
  if (name === "providers") providers = m;
  else if (name === "commands") hostCommands = new Set(m);
  else if (name === "out") {
    if (m.op === "clear") { chans.set(m.name, ""); return; }
    if (m.op === "append") { const tag = `[${m.ext.split(".").pop()}:${m.name}] `; output.append((chans.get(m.name) === "mid" ? "" : tag) + m.text); chans.set(m.name, m.text.endsWith("\n") ? "" : "mid"); }
    if (m.op === "show") import("./panels.js").then((x) => x.showPanel("output"));
  } else if (name === "status") { S.extStatus = S.extStatus || new Map(); if (m.visible && m.text) S.extStatus.set(m.id, m); else S.extStatus.delete(m.id); S.fn.updateStatus(); }
  else if (name === "diag") {
    const list = []; for (const f of m.files) for (const d of f.diags) list.push({ file: f.path, line: d.range.start.line + 1, col: d.range.start.character + 1, severity: d.severity === 0 ? "error" : d.severity === 1 ? "warning" : "info", message: d.message + (d.code ? ` [${d.code}]` : ""), source: d.source || m.owner });
    setProblems("ext:" + m.owner, list);
  } else if (name === "activated" && !m.payload && m.ok === false) toast(`Estensione ${m.id}: attivazione non riuscita`, "error", 7000);
  else if (name === "reveal") { const r = m.range; S.fn.openAt(m.path, r.start.line + 1, r.start.character + 1, 0); }
}

// ---------- avvio, fiducia, comandi ----------
let cmdRegistered = [];
function registerExtCommands(list) {
  for (const id of cmdRegistered) commands.delete(id); cmdRegistered = [];
  for (const e of list) for (const c of e.cmds || []) {
    if (!e.hasCode || e.disabled) continue;
    const id = "ext:" + c.command; cmdRegistered.push(id);
    registerCommand(id, `${c.category ? c.category + ": " : ""}${c.title}`, async () => { try { await api.invoke("exthost:exec", { cmd: c.command, args: [] }); } catch (err) { toast(String(err.message || err).replace(/^Error invoking remote method '[^']*': (Error: )?/, ""), "error", 7000); } });
  }
}
export async function trustPrompts() {
  const list = await api.invoke("ext:list"); const st = await api.invoke("exthost:state");
  for (const e of list) {
    if (!e.hasCode || e.disabled || st.trusted.includes(e.id) || st.denied.includes(e.id) || askedThisSession.has(e.id)) continue;
    askedThisSession.add(e.id);
    await api.invoke("exthost:askTrust", { id: e.id }); // dialogo nativo: la fiducia non si concede dalla pagina
  }
  return list;
}
export async function startExtHost(root, { prompt = true } = {}) {
  try {
    const list = prompt ? await trustPrompts() : await api.invoke("ext:list");
    registerExtCommands(list);
    const r = await api.invoke("exthost:start", { root: root || "" });
    running = !!r.running;
    if (running) { for (const t of S.tabs) if (t.kind === "file" && t.path) sendDoc("open", t); sendEditorSoon(); }
  } catch (e) { running = false; toast("Extension host: " + String(e.message || e), "error", 7000); }
}
export async function reloadExtHost() { const list = await trustPrompts(); registerExtCommands(list); return restartExtHost(true); }
export async function restartExtHost(quiet) { try { const r = await api.invoke("exthost:restart", { root: S.root || "" }); running = !!r.running; providers = []; for (const t of S.tabs) sendDoc("open", t); if (!quiet) toast("Extension host riavviato.", "info"); } catch (e) { toast(String(e.message || e), "error"); } }
export const extHostRunning = () => running;
export function extStatusItems() { return S.extStatus ? [...S.extStatus.values()].sort((a, b) => b.priority - a.priority) : []; }

export function initExtHost() {
  api.on("exthost:event", onEvent);
  api.on("exthost:req", async ({ rid, kind, payload }) => { try { await api.invoke("exthost:reply", { rid, value: await onRequest(kind, payload) }); } catch (e) { await api.invoke("exthost:reply", { rid, error: String(e.message || e) }); } });
  S.fn.extDoc = extDoc;
  registerCommand("exthost.restart", "Extension host: riavvia", () => reloadExtHost());
  registerCommand("exthost.log", "Extension host: mostra registro", async () => { const st = await api.invoke("exthost:state"); output.header("Extension host"); for (const l of st.logs || []) output.append(`${l.level.toUpperCase().padEnd(5)} ${l.ext ? "[" + l.ext + "] " : ""}${l.msg}\n`); import("./panels.js").then((x) => x.showPanel("output")); });
}
