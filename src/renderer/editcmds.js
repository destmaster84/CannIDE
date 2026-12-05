// Comandi di modifica, segnalibri, visualizzazione, codifica e dispatcher delle scorciatoie (schema Visual Studio).
import { EditorSelection } from "@codemirror/state";
import { copyLineDown, deleteLine, moveLineUp, moveLineDown, insertBlankLine, cursorMatchingBracket, toggleComment, lineComment, lineUncomment, blockComment, blockUncomment } from "@codemirror/commands";
import { selectNextOccurrence, selectSelectionMatches, findNext, findPrevious, openSearchPanel, gotoLine } from "@codemirror/search";
import { foldAll, unfoldAll, toggleFold } from "@codemirror/language";
import { S, api, registerCommand, runCommand, commands, saveSettings, activeTab } from "./state.js";
import { toast, formDialog, choiceDialog, modal, h, clear, copyText } from "./ui.js";
import { setBookmarks, bookmarkLines, toggleBookmark, nextBookmarkLine, gotoLineNumber, boxMove, wsEffect, minimapEffect } from "./editorx.js";
import { showPanel, togglePanel } from "./panels.js";
import { basename, samePath } from "./util.mjs";
import keymapLib from "../../lib/keymap.js";

const view = () => S.fn.getView();
const withView = (fn) => () => { const t = activeTab(); const v = view(); if (!t || t.kind !== "file" || t.mode === "form" || !v) return; fn(v, t); v.focus(); };
const cmd = (c) => withView((v) => c(v));

// ---- codifica ----
const ENC_NAMES = { utf8: "UTF-8", utf8bom: "UTF-8 BOM", utf16le: "UTF-16 LE", utf16be: "UTF-16 BE" };
export const encLabel = (id) => ENC_NAMES[id] || String(id || "utf8").toUpperCase().replace(/^WINDOWS-?/i, "Windows-");

// ---- segnalibri ----
const bmStore = () => (S.settings.bookmarks || {})[S.root || ""] || {};
function persistBm(tab, v) {
  if (!tab || !tab.path) return;
  const lines = bookmarkLines(v ? v.state : tab.state);
  const prev = bmStore()[tab.path] || [];
  if (prev.length === lines.length && prev.every((x, i) => x === lines[i])) return;
  const all = { ...(S.settings.bookmarks || {}) }; const root = { ...(all[S.root || ""] || {}) };
  if (lines.length) root[tab.path] = lines; else delete root[tab.path];
  all[S.root || ""] = root; saveSettings({ bookmarks: all });
}
export function loadBookmarks(tab) {
  if (!tab.path) return;
  const store = bmStore(); const k = Object.keys(store).find((p) => samePath(p, tab.path));
  if (k) tab.state = tab.state.update({ effects: setBookmarks.of(store[k]) }).state;
}
export const persistBookmarksFor = persistBm;
async function bmList() {
  const store = bmStore(); const rows = [];
  for (const [file, lines] of Object.entries(store)) for (const l of lines) rows.push({ file, line: l });
  if (!rows.length) return toast("Nessun segnalibro", "info");
  const body = h("div", { class: "bm-list" }, ...rows.map((r) => h("div", { class: "frame-row", on: { click: () => { m.close(); S.fn.openAt(r.file, r.line, 1); } } }, h("span", { class: "fn", text: `${basename(r.file)}:${r.line}` }), h("span", { class: "fl", text: r.file }))));
  const m = modal({ title: "Segnalibri", body, width: 560, buttons: [{ label: "Chiudi", onClick: (c) => c(null) }] });
}
async function bmStep(dir) {
  const t = activeTab(); const v = view();
  const files = Object.keys(bmStore()).sort();
  if (t && t.kind === "file" && t.path && v) {
    const here = bookmarkLines(v.state), cur = v.state.doc.lineAt(v.state.selection.main.head).number;
    const inFile = dir > 0 ? here.find((l) => l > cur) : [...here].reverse().find((l) => l < cur);
    if (inFile) return gotoLineNumber(v, inFile);
  }
  // passa al file successivo/precedente che ha segnalibri
  const all = Object.entries(bmStore()).filter(([, l]) => l.length).sort((a, b) => a[0].localeCompare(b[0]));
  if (!all.length) return toast("Nessun segnalibro", "info");
  let idx = t && t.path ? all.findIndex(([f]) => samePath(f, t.path)) : -1;
  const n = all.length; idx = dir > 0 ? (idx + 1) % n : (idx - 1 + n) % n; if (idx < 0) idx = n - 1;
  const [f, ls] = all[idx]; S.fn.openAt(f, dir > 0 ? ls[0] : ls[ls.length - 1], 1);
}

// ---- trasformazioni di testo ----
const mapSel = (v, fn) => v.dispatch(v.state.changeByRange((r) => { if (r.empty) return { range: r }; const t = fn(v.state.sliceDoc(r.from, r.to)); return { changes: { from: r.from, to: r.to, insert: t }, range: EditorSelection.range(r.from, r.from + t.length) }; }));
function selectedLinesRange(v) { const s = v.state, a = s.doc.lineAt(s.selection.main.from), b = s.doc.lineAt(s.selection.main.to); return { from: a.from, to: b.to, a, b }; }
function transformLines(v, fn) { const { from, to } = selectedLinesRange(v); const t = v.state.sliceDoc(from, to); const o = fn(t.split("\n")).join("\n"); v.dispatch({ changes: { from, to, insert: o }, selection: EditorSelection.range(from, from + o.length) }); }
const insertLine = (above) => (v) => { const l = v.state.doc.lineAt(v.state.selection.main.head); const ind = /^\s*/.exec(l.text)[0]; const pos = above ? l.from : l.to; v.dispatch({ changes: { from: pos, insert: above ? ind + "\n" : "\n" + ind }, selection: EditorSelection.cursor(above ? l.from + ind.length : l.to + 1 + ind.length), scrollIntoView: true }); };
const cutLine = (v) => { const l = v.state.doc.lineAt(v.state.selection.main.head); copyText(v.state.sliceDoc(l.from, l.to) + "\n"); deleteLine(v); };

/** Comandi che si possono usare dalla palette e dai menu. */
export function registerEditCommands() {
  const R = registerCommand;
  R("edit.duplicate", "Modifica: duplica riga o selezione", cmd(copyLineDown));
  R("edit.deleteLine", "Modifica: elimina riga", cmd(deleteLine));
  R("edit.cutLine", "Modifica: taglia riga", cmd(cutLine));
  R("edit.moveUp", "Modifica: sposta riga su", cmd(moveLineUp));
  R("edit.moveDown", "Modifica: sposta riga giù", cmd(moveLineDown));
  R("edit.comment", "Modifica: commenta la selezione", cmd((v) => (lineComment(v) || blockComment(v))));
  R("edit.uncomment", "Modifica: togli il commento dalla selezione", cmd((v) => (lineUncomment(v) || blockUncomment(v))));
  R("edit.toggleComment", "Modifica: commenta/decommenta", cmd(toggleComment));
  R("edit.format", "Modifica: formatta documento", () => runCommand("lsp.format"));
  R("edit.upper", "Modifica: MAIUSCOLO", cmd((v) => mapSel(v, (t) => t.toUpperCase())));
  R("edit.lower", "Modifica: minuscolo", cmd((v) => mapSel(v, (t) => t.toLowerCase())));
  R("edit.selectNext", "Modifica: aggiungi occorrenza successiva alla selezione", cmd(selectNextOccurrence));
  R("edit.selectAll", "Modifica: seleziona tutte le occorrenze", cmd(selectSelectionMatches));
  R("edit.lineAbove", "Modifica: inserisci riga sopra", cmd(insertLine(true)));
  R("edit.lineBelow", "Modifica: inserisci riga sotto", cmd(insertLine(false)));
  R("edit.gotoLine", "Vai alla riga…", cmd(gotoLine));
  R("edit.gotoBracket", "Vai alla parentesi corrispondente", cmd(cursorMatchingBracket));
  R("edit.find", "Trova nel file", cmd(openSearchPanel));
  R("edit.replace", "Sostituisci nel file", cmd(openSearchPanel));
  R("edit.findNext", "Trova successivo", cmd(findNext));
  R("edit.findPrev", "Trova precedente", cmd(findPrevious));
  R("edit.foldAll", "Codice: comprimi tutto", cmd(foldAll));
  R("edit.unfoldAll", "Codice: espandi tutto", cmd(unfoldAll));
  R("edit.toggleFold", "Codice: comprimi/espandi blocco corrente", cmd(toggleFold));
  R("edit.joinLines", "Modifica: unisci righe", cmd((v) => { const s = v.state.selection.main; const a = v.state.doc.lineAt(s.from); const b = v.state.doc.lineAt(Math.max(s.to, Math.min(v.state.doc.length, a.to + 1))); transformLines(v, (ls) => [ls.map((x, i) => (i ? x.trim() : x.replace(/\s+$/, ""))).join(" ")]); void b; }));
  R("edit.sortLines", "Modifica: ordina righe selezionate", cmd((v) => transformLines(v, (ls) => [...ls].sort((x, y) => x.localeCompare(y, undefined, { numeric: true })))));
  R("edit.definition", "Vai alla definizione", cmd((v) => S.fn.lspDefinition && S.fn.lspDefinition(v)));
  R("edit.references", "Trova riferimenti", cmd((v) => S.fn.lspReferences && S.fn.lspReferences(v)));
  R("edit.quickfix", "Azioni rapide (correzioni e refactoring)", cmd(() => S.fn.lspQuickFix && S.fn.lspQuickFix()));
  R("edit.callers", "Chiamanti della funzione", cmd((v) => S.fn.lspCallers && S.fn.lspCallers(v)));
  R("edit.callees", "Funzioni chiamate", cmd((v) => S.fn.lspCallees && S.fn.lspCallees(v)));
  R("edit.rename", "Rinomina simbolo", cmd((v) => S.fn.lspRename && S.fn.lspRename(v)));
  for (const [id, d, t] of [["boxUp", "up", "su"], ["boxDown", "down", "giù"], ["boxLeft", "left", "a sinistra"], ["boxRight", "right", "a destra"], ["boxWordLeft", "wordLeft", "parola a sinistra"], ["boxWordRight", "wordRight", "parola a destra"]]) R("edit." + id, "Selezione a blocco: estendi " + t, cmd((v) => boxMove(v, d)));
  R("bm.toggle", "Segnalibri: aggiungi/rimuovi nella riga corrente", withView((v, t) => { toggleBookmark(v); persistBm(t, v); }));
  R("bm.next", "Segnalibri: successivo", () => bmStep(1));
  R("bm.prev", "Segnalibri: precedente", () => bmStep(-1));
  R("bm.clear", "Segnalibri: rimuovi tutti", () => { const all = { ...(S.settings.bookmarks || {}) }; delete all[S.root || ""]; saveSettings({ bookmarks: all }); for (const t of S.tabs) if (t.kind === "file") S.fn.dispatchToTab(t, { effects: setBookmarks.of([]) }); toast("Segnalibri rimossi", "info"); });
  R("bm.list", "Segnalibri: elenco…", bmList);
  R("view.whitespace", "Visualizza: mostra spazi e tabulazioni", () => { const on = !S.settings.showWhitespace; saveSettings({ showWhitespace: on }); for (const t of S.tabs) if (t.kind === "file") S.fn.dispatchToTab(t, { effects: wsEffect(on) }); });
  R("view.minimap", "Visualizza: minimappa del codice", () => { const on = !S.settings.minimap; saveSettings({ minimap: on }); for (const t of S.tabs) if (t.kind === "file") S.fn.dispatchToTab(t, { effects: minimapEffect(on) }); setTimeout(() => { const v = view(); if (v) try { v.dispatch({}); } catch (e) { /* ignorato */ } }, 60); });
  R("view.fullscreen", "Visualizza: schermo intero", () => api.invoke("win:fullscreen"));
  R("view.devtools", "Sviluppo: strumenti per sviluppatori", () => api.invoke("win:devtools"));
  R("panel.toggle", "Visualizza: mostra/nascondi pannello inferiore", togglePanel);
  R("panel.problems", "Visualizza: pannello Problemi", () => showPanel("problems"));
  R("panel.output", "Visualizza: pannello Output", () => showPanel("output"));
  R("enc.menu", "Codifica: riapri o salva con codifica…", encMenu);
  R("keys.show", "Scorciatoie da tastiera…", keysDialog);
}

async function encMenu() {
  const t = activeTab(); if (!t || t.kind !== "file") return;
  const list = await api.invoke("enc:list");
  const opts = (list || []).map((e) => ({ value: e.id, label: e.label || e.id }));
  const r = await formDialog({ title: "Codifica del file", fields: [
    { key: "mode", label: "Azione", type: "select", options: [{ value: "reopen", label: "Riapri il file con la codifica scelta" }, { value: "save", label: "Salva con la codifica scelta" }], value: t.path ? "reopen" : "save" },
    { key: "enc", label: "Codifica", type: "select", options: opts, value: t.enc || "utf8" },
    { key: "i", type: "info", label: `Codifica attuale: ${encLabel(t.enc)}. «Riapri» rilegge i byte dal disco (scartando le modifiche non salvate); «Salva» converte il testo attuale.` }] });
  if (!r) return;
  if (r.mode === "reopen") { if (!t.path) return toast("Il file non è ancora su disco", "warn"); if (t.dirty && (await choiceDialog("Riapri con codifica", "Le modifiche non salvate andranno perse.", ["Continua", "Annulla"])) !== 0) return; await S.fn.reopenWithEncoding(t, r.enc); }
  else { t.enc = r.enc; t.bom = r.enc === "utf8bom"; t.dirty = true; t.eolChanged = true; S.fn.refreshTabs(); S.fn.updateStatus(); toast("Codifica impostata: " + encLabel(r.enc) + " (salva per applicarla)", "info"); }
}

// ---- scorciatoie ----
let dispatcher = null, kmap = null;
export const currentKeymap = () => kmap;
export function rebuildKeymap() { kmap = keymapLib.effective(S.settings.keybindings || {}); if (dispatcher) dispatcher.setMap(kmap); else dispatcher = new keymapLib.Dispatcher(kmap); for (const [id, c] of commands) c.keys = keymapLib.labelFor(kmap, id); api.invoke("keys:set", kmap); }
const FORM_OK = /^(file\.|folder\.|tab\.|palette|quickopen|sidebar|panel\.|debug\.|cmake\.|search\.|app\.|view\.|build\.|hw\.|tools\.|keys\.)/;
export function installKeys(setStatus) {
  rebuildKeymap();
  window.addEventListener("keydown", (e) => {
    const chord = keymapLib.chordFromEvent(e);
    if (!chord) return;
    const tg = e.target, inField = tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.tagName === "SELECT");
    const r = dispatcher.feed(chord);
    if (!r) return;
    if (r.pending) { e.preventDefault(); e.stopPropagation(); setStatus && setStatus(r.pending + " premuto — attendo il secondo tasto…"); return; }
    setStatus && setStatus("");
    if (r.cancelled) { e.preventDefault(); e.stopPropagation(); return; }
    if (inField && !FORM_OK.test(r.cmd)) return;
    if (!commands.has(r.cmd)) return;
    e.preventDefault(); e.stopPropagation(); runCommand(r.cmd);
  }, true);
}

async function keysDialog() {
  const map = currentKeymap();
  const ids = [...commands.keys()].sort((a, b) => commands.get(a).title.localeCompare(commands.get(b).title));
  const filter = h("input", { class: "filter", placeholder: "Filtra per nome o scorciatoia…" });
  const list = h("div", { class: "keys-list" });
  const info = h("div", { class: "form-info", text: "Clic su una scorciatoia per cambiarla: premi la combinazione (anche due accordi, es. Ctrl+K poi Ctrl+C); Esc annulla, Canc la rimuove." });
  const ov = { ...(S.settings.keybindings || {}) };
  const conf = () => keymapLib.conflicts(keymapLib.effective(ov));
  const draw = () => {
    clear(list); const q = filter.value.toLowerCase(); const cf = new Set(conf().flatMap((c) => c.cmds)); const eff = keymapLib.effective(ov);
    for (const id of ids) {
      const c = commands.get(id); const keys = eff[id] || [];
      if (q && !(c.title + " " + id + " " + keys.join(" ")).toLowerCase().includes(q)) continue;
      const cell = h("button", { class: "key-cell" + (cf.has(id) ? " conflict" : ""), text: keys.join("  ·  ") || "—", title: cf.has(id) ? "Conflitto con un altro comando" : id, on: { click: () => capture(id, cell) } });
      list.append(h("div", { class: "key-row" }, h("span", { class: "key-title", text: c.title }), cell, h("span", { class: "x", text: "↺", title: "Ripristina il valore predefinito", on: { click: () => { delete ov[id]; draw(); } } })));
    }
  };
  const capture = (id, cell) => {
    cell.textContent = "premi i tasti…"; const seq = [];
    const onKey = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape") return stop();
      if ((e.key === "Delete" || e.key === "Backspace") && !e.ctrlKey && !e.altKey) { ov[id] = []; return stop(); }
      const ch = keymapLib.chordFromEvent(e); if (!ch) return;
      seq.push(ch); cell.textContent = seq.join(" ") + (seq.length < 2 ? " …(altro accordo o attendi)" : "");
      clearTimeout(onKey.t);
      if (seq.length === 2) { ov[id] = [seq.join(" ")]; return stop(); }
      onKey.t = setTimeout(() => { ov[id] = [seq.join(" ")]; stop(); }, 1200);
    };
    const stop = () => { clearTimeout(onKey.t); window.removeEventListener("keydown", onKey, true); draw(); };
    window.addEventListener("keydown", onKey, true);
  };
  filter.addEventListener("input", draw); draw();
  const body = h("div", { class: "form" }, info, filter, list, h("div", { class: "form-err", id: "keys-err" }));
  modal({ title: "Scorciatoie da tastiera", body, width: 720, buttons: [
    { label: "Ripristina tutte", onClick: () => { for (const k of Object.keys(ov)) delete ov[k]; draw(); } },
    { label: "Annulla", onClick: (c) => c(null) },
    { label: "Salva", primary: true, onClick: async (c) => { const cf = conf(); if (cf.length && (await choiceDialog("Conflitti", "Ci sono scorciatoie in conflitto:\n" + cf.slice(0, 8).map((x) => `${x.keys}: ${x.cmds.join(", ")}`).join("\n"), ["Salva comunque", "Torna indietro"])) !== 0) return; await saveSettings({ keybindings: ov }); rebuildKeymap(); toast("Scorciatoie salvate", "info"); c(true); } }] });
}
