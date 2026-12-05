// CannIDE: interfaccia principale (layout, schede, comandi, palette, sessione).
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { h, clear, toast, choiceDialog, promptDialog, formDialog, infoDialog, debounce, contextMenu, copyText, $ } from "./ui.js";
import { S, api, on, emit, registerCommand, runCommand, commands, saveSettings, activeTab, isWin, clearDebugConfig, setDebugConfig } from "./state.js";
import { createState, createView, diffChange, wrapEffect, tabFacet, prefsEffects } from "./editor.js";
import { createLsp } from "./lspext.js";
import { initExplorer, setRoot as explorerSetRoot, refresh as explorerRefresh, reveal } from "./explorer.js";
import { initPanels, setProblems, showPanel, showResults, setConsoleCwd, problemCounts } from "./panels.js";
import { initSearch, focusSearch } from "./search.js";
import { renderXsa, renderDtsForm, reloadDts, renderKconfigForm, reloadKconfig } from "./views.js";
import { initContextMenus } from "./ctxmenu.js";
import { initHw } from "./hw.js";
import { initMemory } from "./memory.js";
import { initPicConfig } from "./picconfig.js";
import { initPins } from "./pins.js";
import { initClock } from "./clock.js";
import { initTests } from "./testpanel.js";
import { initCoverage } from "./coverage.js";
import { initDock, dockTo, getLayout, zoneOfPanel, revealPanel, resetDock } from "./dock.js";
import { P } from "./plot.js";
import { initTasks, refreshPresets, activateToolchain, cmakeConfigure, cmakeBuild, ctestRun } from "./tasks.js";
import { Y, runBitbake, initYocto, refreshYocto, renderRecipeForm, reloadRecipe, renderImageForm, reloadImage, renderBblForm, reloadBbl } from "./yocto.js";
import { initDebug, toggleBp, syncTab, adoptMarkerLines, loadBps, debugApi, D } from "./debug.js";
import { basename, dirname, extname, fuzzyScore, relPath, samePath, applyTextEdits, isCppFile, joinPath, offsetToLineCol } from "./util.mjs";
import { languageFor } from "./langs.js";
import { registerEditCommands, installKeys, encLabel, loadBookmarks, persistBookmarksFor, rebuildKeymap } from "./editcmds.js";
import { setDiagnostics } from "@codemirror/lint";
import { initI18n, tr } from "./i18n.js";
import { initMcu, sniffFolder } from "./mcu.js";
import { initZynq } from "./zynq.js";
import { initGit, onShowGit, onHideGit, gitInfo, gitRefresh } from "./git.js";
import { initAi, onShowAi } from "./ai.js";
import { initExtHost, startExtHost, extHostExtensions, extDefinition, extFormat, extHas, extStatusItems } from "./exthost.js";
import { initExtensions, onShowExtensions, installFromVsix, checkUpdates, loadExtTheme, refreshSnippets, expandSnippet } from "./extensions.js";
import { registerPrefs, openPreferences, applyAppearance, pref } from "./prefs.js";

let view, lsp, el = {};
let tabSeq = 0;
let fileCache = { root: null, list: [] };

// ====================== layout ======================
const svg = (d) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", "22"); s.setAttribute("height", "22"); s.innerHTML = `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`; return s; };
const ICONS = { git: "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9c0 6-12 3-12 6", ai: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z", extensions: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM15 13h5M17.5 10.5v5", yocto: "M12 3 3 8l9 5 9-5zM3 13l9 5 9-5M3 17l9 5 9-5", debug: "M9 7V5a3 3 0 0 1 6 0v2M7 9h10v5a5 5 0 0 1-10 0zM3 11h4M17 11h4M4 18l3-2M20 18l-3-2M12 9v10", explorer: "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4-4", tools: "M7 3v4M17 3v4M7 17v4M17 17v4M3 7h4M3 17h4M17 7h4M17 17h4M8 7h8v10H8z" };

function buildLayout() {
  const app = $("#app");
  clear(app);
  el.tcSel = h("select", { class: "tb-sel", title: "Toolchain", on: { change: onToolchainChange } });
  el.presetSel = h("select", { class: "tb-sel", title: "Preset CMake", on: { change: (e) => saveSettings({ preset: e.target.value }) } });
  el.taskInfo = h("span", { class: "task-info" });
  el.stopBtn = h("button", { class: "tb-btn", text: "■ Stop", disabled: true, on: { click: () => runCommand("cmake.stop") } });
  // un solo selettore di contesto (progetto · toolchain · preset); i due <select> restano come stato ma nascosti
  el.tcSel.hidden = true; el.presetSel.hidden = true;
  el.ctxBtn = h("button", { class: "tb-ctx", title: "Progetto, toolchain e preset di build", on: { click: (e) => openContextMenu(e.currentTarget) } });
  el.toolbar = h("div", { id: "toolbar" },
    h("div", { class: "brand" }, h("img", { src: "logo.svg", class: "brand-logo", alt: "" }), "CannIDE"), el.tcSel, el.presetSel, el.ctxBtn,
    h("button", { class: "tb-btn primary", text: "▶ Compila", title: "Compila (F7)", on: { click: () => runCommand("cmake.build") } }),
    h("button", { class: "tb-btn", text: "⬇ Programma", title: "Compila e scrive il firmware sul dispositivo (STM32, PIC, Zynq)", on: { click: () => runCommand("hw.flash") } }), el.stopBtn, el.taskInfo,
    h("div", { class: "spacer" }));
  // barra dei comandi di debug: riga dedicata sotto i menu, dockata in alto per impostazione predefinita
  el.dbgBarRow = h("div", { id: "dbgbar-row" }, (el.dbgBar = h("div", { class: "dbg-bar" })));

  const act = (id, title, icon) => h("button", { class: "act", title, dataset: { side: id }, on: { click: () => showSide(id) } }, svg(icon));
  el.activity = h("div", { id: "activity" }, act("explorer", "Esplora risorse", ICONS.explorer), act("search", "Cerca nei file (Ctrl+Shift+F)", ICONS.search), act("debug", "Debug (F5)", ICONS.debug), ...(S.info.platform === "linux" ? [act("yocto", "Yocto Project", ICONS.yocto)] : []), act("git", "Controllo sorgenti (Ctrl+Shift+G)", ICONS.git), act("ai", "Assistente AI (Ctrl+Alt+I)", ICONS.ai), act("extensions", "Estensioni (Ctrl+Shift+X)", ICONS.extensions), act("tools", "Strumenti", ICONS.tools));
  el.sideExplorer = h("div", { class: "side", id: "side-explorer" }, h("div", { class: "side-title", text: "ESPLORA RISORSE" }), h("div", { id: "tree" }));
  el.sideSearch = h("div", { class: "side", id: "side-search" });
  el.sideTools = h("div", { class: "side", id: "side-tools" });
  el.sideExt = h("div", { class: "side", id: "side-extensions" });
  el.sideDebug = h("div", { class: "side", id: "side-debug" });
  el.sideYocto = h("div", { class: "side", id: "side-yocto" });
  el.sideGit = h("div", { class: "side", id: "side-git" });
  el.sideAi = h("div", { class: "side", id: "side-ai" });
  el.sidebar = h("div", { id: "sidebar" }, el.sideExplorer, el.sideSearch, el.sideGit, el.sideAi, el.sideDebug, el.sideYocto, el.sideExt, el.sideTools);
  el.resV = h("div", { id: "res-v", class: "resizer v" });

  el.tabs = h("div", { id: "tabs" });
  el.cmHost = h("div", { id: "cm-host" });
  el.viewHost = h("div", { id: "view-host" });
  el.formBar = h("div", { id: "form-bar" });
  el.crumbs = h("div", { id: "crumbs" });
  el.editorArea = h("div", { id: "editor-area" }, el.formBar, el.crumbs, el.cmHost, el.viewHost);
  el.resH = h("div", { id: "res-h", class: "resizer h" });
  el.bottom = h("div", { id: "bottom" });
  el.center = h("div", { id: "center" }, el.tabs, el.editorArea, el.resH, el.bottom);
  el.main = h("div", { id: "main" }, el.activity, el.sidebar, el.resV, el.center);

  el.stLeft = h("div", { class: "st-group" });
  el.stRight = h("div", { class: "st-group" });
  el.status = h("div", { id: "statusbar" }, el.stLeft, h("div", { class: "spacer" }), el.stRight);
  app.append(el.toolbar, el.dbgBarRow, el.main, el.status);

  // ridimensionamento
  const drag = (handle, onMove) => handle.addEventListener("mousedown", (e) => { e.preventDefault(); const mv = (ev) => onMove(ev); const up = () => { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); document.body.classList.remove("dragging"); }; document.body.classList.add("dragging"); document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up); });
  drag(el.resV, (e) => { el.sidebar.style.width = Math.min(Math.max(e.clientX - 48, 160), 700) + "px"; });
  drag(el.resH, (e) => { const r = el.center.getBoundingClientRect(); el.bottom.style.height = Math.min(Math.max(r.bottom - e.clientY, 60), r.height - 120) + "px"; el.bottom.classList.remove("collapsed"); });

  // Layout adattivo: il pannello inferiore si chiude da solo se non c'e' un progetto o se l'editor resterebbe troppo basso
  // (finestre piccole) e si riapre quando c'e' spazio; una scelta manuale dell'utente (chiudi/apri/trascina) non viene mai scavalcata.
  const MIN_EDITOR = 260;
  const adapt = () => {
    const b = el.bottom, c = el.center;
    if (!b || !c || b.dataset.manual === "1") return;
    const want = S.root ? 230 : 0;
    const room = c.clientHeight - (el.tabs ? el.tabs.offsetHeight : 0) - (el.resH ? el.resH.offsetHeight : 6) - MIN_EDITOR;
    if (want === 0 || room < 90) { if (!b.classList.contains("collapsed")) { b.classList.add("collapsed"); b.dataset.auto = "1"; } return; }
    if (b.dataset.auto === "1") { b.classList.remove("collapsed"); delete b.dataset.auto; }
    const h = Math.min(parseInt(b.style.height, 10) || want, Math.max(90, room));
    b.style.height = h + "px";
  };
  let adaptT = 0; const adaptSoon = () => { clearTimeout(adaptT); adaptT = setTimeout(adapt, 80); };
  window.addEventListener("resize", adaptSoon);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(adaptSoon).observe(el.center);
  el.adaptLayout = adapt;
  // un gesto dell'utente sul pannello (tab, trascinamento, comando) lo rende "manuale" finche' non si riavvia
  el.resH.addEventListener("mousedown", () => { el.bottom.dataset.manual = "1"; delete el.bottom.dataset.auto; });
  el.bottom.addEventListener("click", (e) => { if (e.target.closest(".ptab") || e.target.closest(".pclose")) { el.bottom.dataset.manual = "1"; delete el.bottom.dataset.auto; } });

  view = createView(el.cmHost);
  initExplorer($("#tree"));
  initSearch(el.sideSearch);
  initPanels(el.bottom);
  buildToolsSide();
}

function buildToolsSide() {
  const btn = (label, cmd) => h("button", { class: "side-btn", text: label, on: { click: () => runCommand(cmd) } });
  const group = (t, ...b) => h("div", { class: "side-group" }, h("div", { class: "side-sub", text: t }), ...b);
  clear(el.sideTools);
  el.sideTools.append(h("div", { class: "side-title", text: "STRUMENTI" }),
    group("Nuovo progetto", btn("Nuovo progetto…", "proj.new")),
    group("Importa", btn("Importa progetto…", "proj.import")),
    group("Dispositivo", btn("Compila e programma", "hw.flash"), btn("Programma dispositivo…", "hw.program"), btn("Analizza uso memoria", "mem.analyze"), btn("Avvia il debug (F5)", "debug.start")),
    group("Analisi", btn("cppcheck (statica)", "analysis.cppcheck"), btn("Valgrind (dinamica)", "analysis.valgrind"), btn("Sanitizer ASan/UBSan/TSan", "analysis.sanitizer"), btn("Copertura del codice", "analysis.coverage")),
    group("Ambiente", btn("Verifica ambiente di sviluppo…", "env.doctor"), btn("Percorsi degli strumenti…", "tools.detect"), btn("Seleziona toolchain…", "tc.select"), btn("Editor grafico Device Tree / Kconfig", "view.toggleForm")));
}

export function showSide(id) {
  for (const [k, e] of Object.entries({ explorer: el.sideExplorer, search: el.sideSearch, debug: el.sideDebug, yocto: el.sideYocto, extensions: el.sideExt, tools: el.sideTools, git: el.sideGit, ai: el.sideAi })) e.style.display = k === id ? "" : "none";
  for (const b of el.activity.querySelectorAll(".act")) b.classList.toggle("active", b.dataset.side === id);
  el.sidebar.style.display = ""; el.resV.style.display = "";
  S.side = id;
  if (id === "extensions") onShowExtensions();
  if (id === "git") onShowGit(); else onHideGit();
  if (id === "ai") onShowAi();
}
const toggleSide = () => { const hidden = el.sidebar.style.display === "none"; el.sidebar.style.display = hidden ? "" : "none"; el.resV.style.display = hidden ? "" : "none"; };

// ====================== toolbar ======================
function fillToolbar() {
  clear(el.tcSel);
  el.tcSel.append(h("option", { value: "", text: "Toolchain: sistema" }), ...(S.settings.toolchains || []).map((p) => h("option", { value: p.name, text: "Toolchain: " + p.name, selected: p.name === S.settings.activeToolchain })), h("option", { value: "__add", text: "＋ Aggiungi da script…" }));
  el.tcSel.value = S.settings.activeToolchain || "";
  clear(el.presetSel);
  if (!S.presets.configure.length) el.presetSel.append(h("option", { value: "", text: "(nessun preset)" }));
  for (const p of S.presets.configure) el.presetSel.append(h("option", { value: p, text: "Preset: " + p, selected: p === S.settings.preset }));
  el.presetSel.value = S.settings.preset || "";
  refreshCtx();
}
function refreshCtx() {
  if (!el.ctxBtn) return;
  const proj = S.root ? basename(S.root) : tr("Nessun progetto");
  const kind = S.project && S.project.familyLabel ? S.project.familyLabel : "";
  const tc = S.settings.activeToolchain || tr("toolchain di sistema");
  const pr = S.settings.preset && S.presets.configure.includes(S.settings.preset) ? S.settings.preset : "";
  clear(el.ctxBtn);
  el.ctxBtn.append(h("span", { class: "ctx-proj", text: proj }), h("span", { class: "ctx-meta", text: [kind, tc, pr].filter(Boolean).join(" · ") }), h("span", { class: "ctx-caret", text: "▾" }));
}
function openContextMenu(anchor) {
  const r = anchor.getBoundingClientRect();
  const items = [];
  if (S.presets.configure.length) { for (const p of S.presets.configure) items.push({ label: (p === S.settings.preset ? "✔ " : "    ") + tr("Preset: ") + p, run: () => { el.presetSel.value = p; saveSettings({ preset: p }); refreshCtx(); } }); items.push("-"); }
  items.push({ label: (S.settings.activeToolchain ? "    " : "✔ ") + tr("Toolchain: sistema"), run: () => { el.tcSel.value = ""; activateToolchain("").then(refreshCtx); } });
  for (const t of S.settings.toolchains || []) items.push({ label: (t.name === S.settings.activeToolchain ? "✔ " : "    ") + tr("Toolchain: ") + t.name, run: () => { el.tcSel.value = t.name; activateToolchain(t.name).then(refreshCtx); } });
  items.push({ label: tr("Aggiungi toolchain…"), run: () => runCommand("tc.add") }, "-", { label: tr("Configura (CMake)"), run: () => runCommand("cmake.configure") }, { label: tr("Esegui i test"), run: () => runCommand("cmake.test") });
  contextMenu(r.left, r.bottom + 2, items);
}
async function onToolchainChange(e) {
  const v = e.target.value;
  if (v === "__add") { e.target.value = S.settings.activeToolchain || ""; return runCommand("tc.add"); }
  await activateToolchain(v);
}

// ====================== schede ======================
const tabById = (id) => S.tabs.find((t) => t.id === id);
const findTabByPath = (p) => S.tabs.find((t) => t.path && samePath(t.path, p));
const docOf = (tab) => (tab.id === S.activeId && tab.kind === "file" ? view.state.doc : tab.state ? tab.state.doc : null);
const textOf = (tab) => { const d = docOf(tab); return d ? d.toString() : ""; };
const isForm = (tab) => tab && tab.mode === "form";

const handlers = {
  expandSnippet: (v, tab) => expandSnippet(v, tab),
  save: () => { const t = activeTab(); if (t) saveTab(t); },
  onUpdate: (u) => {
    const t = activeTab();
    if (!t || t.kind !== "file") return;
    if (u.docChanged) {
      if (t.path) { adoptMarkerLines(t, u.state); persistBookmarksFor(t, u.view); }
      const dirty = !u.state.doc.eq(t.savedDoc) || t.eolChanged;
      if (dirty !== t.dirty) { t.dirty = dirty; renderTabs(); }
      if (isForm(t)) formRefresh();
      S.fn.extDoc && S.fn.extDoc("change", t);
      sessionSave(); autoSaveSoon();
    }
    if (u.selectionSet || u.docChanged) S.fn.extDoc && S.fn.extDoc("selection", t);
    updateStatus();
  },
  definition: async (v) => { const t = activeTab(); if (t && !(t.path && isCppFile(t.path) && S.lspStatus.state === "ready") && (await extDefinition(v, t))) return; return lsp.definition(v); },
  references: (v) => lsp.references(v),
  rename: (v) => doRename(v),
  format: async (v) => { const t = activeTab(); if (t && extHas("formatting") && (await extFormat(v, t))) return; const ok = await lsp.format(v); if (!ok) toast("Formattazione non disponibile (clangd attivo?)", "warn"); },
  zoom: (d) => zoom(d),
  debug: { onToggle: (v, line) => { const t = v.state.facet(tabFacet); if (t && t.path) toggleBp(t.path, line); else toast("Salva il file per usare i breakpoint", "warn"); }, isStopped: () => debugApi.isStopped(), evaluate: (x) => debugApi.evaluate(x) },
  lspEnabled: (tab) => !!tab.path && isCppFile(tab.path),
  lspExt: () => lsp.extension(),
};

const formRefresh = debounce(() => { const t = activeTab(); if (!isForm(t)) return; ({ dts: reloadDts, kconfig: reloadKconfig, recipe: reloadRecipe, yimage: reloadImage, bbl: reloadBbl })[t.formKind]?.(); }, 150);

function makeTab(o) {
  const tab = { id: ++tabSeq, kind: "file", path: null, title: "senza-nome", dirty: false, eol: "lf", bom: false, enc: "utf8", mtime: 0, state: null, savedDoc: null, mode: "text", eolChanged: false, ...o };
  return tab;
}
function initTabState(tab, text) {
  tab.state = createState({ tab, text, settings: S.settings, handlers, extra: extHostExtensions(tab) });
  tab.savedDoc = tab.state.doc;
  loadBookmarks(tab);
  syncTab(tab);
  if (S.fn.gitGutter) S.fn.gitGutter(tab);
  if (S.fn.covGutter) S.fn.covGutter(tab);
}

export async function openFile(path, pos = {}) {
  if (/\.xsa$/i.test(path)) return openXsa(path);
  let tab = findTabByPath(path);
  if (!tab) {
    const r = await api.invoke("fs:read", path);
    if (r.error) return toast("Impossibile aprire il file: " + r.error, "error");
    if (r.binary) { const c = await choiceDialog("File binario", `«${basename(path)}» sembra un file binario (${r.size} byte). Aprirlo con il programma predefinito?`, ["Apri esternamente", "Annulla"]); if (c === 0) api.invoke("shell:open", path); return; }
    if (r.tooLarge) return toast("File troppo grande per l'editor (> 30 MB)", "warn");
    tab = makeTab({ path, title: basename(path), eol: r.eol, bom: r.bom, enc: r.enc || "utf8", mtime: r.mtime });
    initTabState(tab, r.text);
    S.tabs.push(tab);
    pushRecentFile(path);
  }
  activate(tab.id);
  if (pos.line) gotoPos(pos.line, pos.col || 1, pos.len || 0);
  if (isCppFile(path) && S.root) ensureLsp();
}
S.fn.openFile = openFile;

function gotoPos(line, col, len = 0) {
  const doc = view.state.doc;
  const ln = Math.min(Math.max(line, 1), doc.lines);
  const l = doc.line(ln);
  const from = Math.min(l.from + Math.max(col - 1, 0), l.to);
  view.dispatch({ selection: { anchor: from, head: Math.min(from + len, l.to) }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
  view.focus();
}
export async function openAt(path, line, col, len) { await openFile(path, { line, col, len }); }
S.fn.openAt = openAt;
S.fn.getView = () => view;
S.fn.openForm = async (path) => { await openFile(path); const t = findTabByPath(path); if (t) { t.mode = "form"; t.formKind = formKindOf(t); activate(t.id); } };
S.fn.openRecipe = (path) => S.fn.openForm(path);
S.fn.activeFileTab = () => { const t = activeTab(); return t && t.kind === "file" ? t : null; };
S.fn.dispatchToTab = (tab, spec) => { if (tab.id === S.activeId && tab.kind === "file") view.dispatch(spec); else if (tab.state) tab.state = tab.state.update(spec).state; };

function openUntitled(title, text) {
  const tab = makeTab({ title });
  tab.state = createState({ tab, text, settings: S.settings, handlers, extra: extHostExtensions(tab) });
  tab.savedDoc = EditorState.create({ doc: "" }).doc;
  tab.dirty = text.length > 0;
  S.tabs.push(tab);
  activate(tab.id);
}

async function openXsa(path) {
  let tab = findTabByPath(path);
  if (!tab) {
    const res = await api.invoke("xsa:load", { file: path });
    if (res.error) return toast("XSA non valido: " + res.error, "error");
    tab = makeTab({ kind: "xsa", path, title: basename(path) });
    tab.xsa = res;
    S.tabs.push(tab);
    pushRecentFile(path);
  }
  activate(tab.id);
}

function activate(id) {
  const prev = activeTab();
  if (prev && prev.kind === "file" && prev.state) prev.state = view.state; // conserva sempre lo stato vivo (anche se si riattiva la stessa scheda)
  S.activeId = id;
  const tab = tabById(id);
  if (!tab) { showWelcome(); renderTabs(); updateStatus(); return; }
  el.viewHost.style.display = "none"; el.cmHost.style.display = "none"; el.formBar.style.display = "none";
  if (tab.kind === "xsa") {
    el.viewHost.style.display = ""; el.viewHost.className = "";
    renderXsa(el.viewHost, tab.xsa, { name: tab.title, onOpenText: openUntitled });
  } else {
    if (view.state !== tab.state) { view.setState(tab.state); if (S.settings.minimap) requestAnimationFrame(() => { try { view.dispatch({}); } catch (e) { /* vista sostituita */ } }); }
    if (tab.diags) view.dispatch(lsp.setDiagnosticsFor(view.state, tab.diags));
    if (S.fn.gitGutter) S.fn.gitGutter(tab);
    if (S.fn.covGutter) S.fn.covGutter(tab);
    const formKind = formKindOf(tab);
    if (formKind) { el.formBar.style.display = ""; drawFormBar(tab, formKind); }
    if (isForm(tab)) { el.viewHost.style.display = ""; el.viewHost.className = "form-host"; startForm(tab); }
    else { el.cmHost.style.display = ""; view.focus(); }
  }
  renderTabs(); updateStatus();
  if (tab.kind === "file") S.fn.extDoc && S.fn.extDoc("open", tab);
  if (tab.path) reveal(tab.path);
  sessionSave();
}

function formKindOf(tab) {
  if (tab.kind !== "file") return null;
  const n = (tab.path || tab.title).toLowerCase();
  if (S.info.platform === "linux") {
    if (/\.(bb|bbappend)$/.test(n)) return "recipe";
    if (basename(n) === "local.conf" && /[\\/]conf$/.test(dirname(n))) return "yimage";
    if (basename(n) === "bblayers.conf") return "bbl";
  }
  if (/\.(dts|dtsi|overlay)$/.test(n)) return "dts";
  if (basename(n) === ".config" || /\.config$/.test(n) || /defconfig$/.test(n)) return "kconfig";
  return null;
}
function drawFormBar(tab, kind) {
  clear(el.formBar);
  const set = (m) => () => { tab.mode = m; tab.formKind = kind; activate(tab.id); };
  const label = { dts: "Editor grafico Device Tree", kconfig: "Editor grafico Kconfig", recipe: "Editor ricetta", yimage: "Editor immagine", bbl: "Editor layer" }[kind];
  el.formBar.append(h("button", { class: "seg" + (!isForm(tab) ? " on" : ""), text: "Testo", on: { click: set("text") } }), h("button", { class: "seg" + (isForm(tab) ? " on" : ""), text: label, on: { click: set("form") } }));
}
function startForm(tab) {
  const ctx = { getText: () => textOf(tab), setText: (t) => setTabText(tab, t), path: tab.path || tab.title };
  tab.formKind = formKindOf(tab);
  clear(el.viewHost);
  if (tab.formKind === "dts") renderDtsForm(el.viewHost, ctx);
  else if (tab.formKind === "recipe") renderRecipeForm(el.viewHost, ctx);
  else if (tab.formKind === "yimage") renderImageForm(el.viewHost, ctx);
  else if (tab.formKind === "bbl") renderBblForm(el.viewHost, ctx);
  else renderKconfigForm(el.viewHost, ctx, tab.path || "");
}
function setTabText(tab, text) {
  const cur = textOf(tab);
  if (cur === text) return;
  const ch = diffChange(cur, text);
  if (tab.id === S.activeId && tab.kind === "file") view.dispatch({ changes: ch });
  else tab.state = tab.state.update({ changes: ch }).state;
}

async function closeTab(id, { force = false } = {}) {
  const tab = tabById(id);
  if (!tab) return true;
  if (tab.id === S.activeId && tab.kind === "file") tab.state = view.state;
  if (tab.dirty && !force) {
    const c = await choiceDialog("Modifiche non salvate", `Salvare le modifiche a «${tab.title}»?`, ["Salva", "Non salvare", "Annulla"]);
    if (c === 2 || c === -1) return false;
    if (c === 0 && !(await saveTab(tab))) return false;
  }
  lsp.close(tab); S.fn.extDoc && S.fn.extDoc("close", tab);
  const idx = S.tabs.indexOf(tab);
  S.tabs.splice(idx, 1);
  if (S.activeId === id) { const next = S.tabs[Math.min(idx, S.tabs.length - 1)]; activate(next ? next.id : null); } else renderTabs();
  sessionSave();
  return true;
}

function tabMenu(e, t) {
  contextMenu(e.clientX, e.clientY, [
    { label: "Salva", keys: "Ctrl+S", disabled: t.kind !== "file" || !t.dirty, run: () => saveTab(t) },
    { label: "Chiudi", keys: "Ctrl+W", run: () => closeTab(t.id) },
    { label: "Chiudi le altre", run: async () => { for (const x of [...S.tabs]) if (x.id !== t.id) await closeTab(x.id); } },
    { label: "Chiudi tutte", run: async () => { for (const x of [...S.tabs]) if (!(await closeTab(x.id))) break; } },
    "-",
    t.path ? { label: "Copia percorso", run: () => copyText(t.path) } : null,
    t.path ? { label: "Mostra nella cartella", run: () => api.invoke("shell:reveal", t.path) } : null,
  ]);
}

function renderTabs() {
  clear(el.tabs);
  for (const t of S.tabs) {
    el.tabs.append(h("div", { class: "tab" + (t.id === S.activeId ? " active" : "") + (t.dirty ? " dirty" : ""), title: t.path || t.title, on: { click: () => activate(t.id), auxclick: (e) => { if (e.button === 1) closeTab(t.id); }, contextmenu: (e) => { e.preventDefault(); tabMenu(e, t); } } },
      h("span", { class: "ico ico-" + (t.kind === "xsa" ? "xsa" : "file") }), h("span", { class: "tt", text: t.title }), h("span", { class: "tx", text: t.dirty ? "●" : "✕", title: "Chiudi", on: { click: (e) => { e.stopPropagation(); closeTab(t.id); } } })));
  }
  const a = el.tabs.querySelector(".tab.active");
  if (a) a.scrollIntoView({ block: "nearest", inline: "nearest" });
}

// ====================== salvataggio ======================
/** Applica al testo le preferenze di salvataggio (spazi a fine riga, riga vuota finale). */
function prepareForSave(tab) {
  if (!pref("trimTrailingWhitespace") && !pref("insertFinalNewline")) return;
  const txt = textOf(tab); let out = txt;
  if (pref("trimTrailingWhitespace")) out = out.replace(/[ \t]+$/gm, "");
  if (pref("insertFinalNewline") && out.length && !out.endsWith("\n")) out += "\n";
  if (out !== txt) S.fn.dispatchToTab(tab, { changes: diffChange(txt, out) });
}
let autoSaveTimer = null;
function autoSaveSoon() {
  clearTimeout(autoSaveTimer);
  if (pref("autoSave") !== "afterDelay") return;
  autoSaveTimer = setTimeout(() => { const t = activeTab(); if (t && t.kind === "file" && t.path && t.dirty) saveTab(t); }, Number(pref("autoSaveDelay")) || 1000);
}
window.addEventListener("blur", () => { if (pref("autoSave") === "onFocusChange") saveAll(true); });
async function saveTab(tab) {
  if (tab.kind !== "file") return true;
  if (!tab.path) return saveAs(tab);
  prepareForSave(tab);
  const text = textOf(tab);
  const r = await api.invoke("fs:write", { file: tab.path, text, eol: tab.eol, bom: tab.bom, enc: tab.enc });
  if (r.error) { toast("Salvataggio non riuscito: " + r.error, "error"); return false; }
  tab.savedDoc = docOf(tab); tab.mtime = r.mtime; tab.dirty = false; tab.eolChanged = false;
  renderTabs(); lsp.saved(tab); S.fn.extDoc && S.fn.extDoc("save", tab); emit("saved", tab);
  return true;
}
async function saveAs(tab) {
  const dir = S.root || S.info.home;
  const p = await api.invoke("dlg:saveAs", tab.path || joinPath(dir, tab.title));
  if (!p) return false;
  const text = textOf(tab);
  tab.path = p; tab.title = basename(p);
  tab.state = createState({ tab, text, settings: S.settings, handlers, extra: extHostExtensions(tab) });
  const r = await api.invoke("fs:write", { file: p, text, eol: tab.eol, bom: tab.bom, enc: tab.enc });
  if (r.error) { toast("Salvataggio non riuscito: " + r.error, "error"); return false; }
  tab.savedDoc = tab.state.doc; tab.mtime = r.mtime; tab.dirty = false;
  activate(tab.id);
  explorerRefresh();
  return true;
}
async function saveAll(onlyFiles = false) { for (const t of S.tabs.filter((x) => x.dirty && x.kind === "file" && (!onlyFiles || x.path))) if (!(await saveTab(t))) return false; return true; }
// build, debug e bitbake salvano solo i file esistenti: i buffer senza nome non devono aprire finestre di dialogo
S.fn.saveAll = () => saveAll(true);

async function reloadFromDisk(tab, quiet) {
  const r = await api.invoke("fs:read", tab.path);
  if (r.error || r.binary) return;
  const cur = textOf(tab);
  if (cur !== r.text) setTabText(tab, r.text);
  tab.savedDoc = docOf(tab); tab.mtime = r.mtime; tab.eol = r.eol; tab.dirty = false; tab.conflict = false;
  renderTabs();
  if (!quiet) toast(`«${tab.title}» ricaricato dal disco`, "info");
}
S.fn.reloadFile = (p) => { const t = findTabByPath(p); if (t && !t.dirty) reloadFromDisk(t, true); };

async function checkExternalChanges() {
  for (const t of S.tabs) {
    if (t.kind !== "file" || !t.path) continue;
    const st = await api.invoke("fs:stat", t.path);
    if (!st || st.error || st.mtime <= t.mtime + 1) continue;
    if (!t.dirty) await reloadFromDisk(t, false);
    else if (!t.conflict) { t.conflict = true; toast(`«${t.title}» è stato modificato su disco; hai modifiche non salvate`, "warn", 7000); }
  }
}

// ====================== LSP ======================
async function ensureLsp() { if (!S.root || ["starting", "ready"].includes(S.lspStatus.state)) return; await api.invoke("lsp:start", { root: S.root }); }
async function restartLsp() { lsp.setReady(false); await api.invoke("lsp:stop"); S.lspStatus = { state: "off", message: "" }; updateStatus(); if (S.tabs.some((t) => t.path && isCppFile(t.path)) && S.root) ensureLsp(); }
S.fn.restartLsp = restartLsp;

function onLspStatus(st) {
  S.lspStatus = st;
  lsp.setReady(st.state === "ready");
  if (st.state === "ready") for (const t of S.tabs) if (t.kind === "file" && t.path && isCppFile(t.path)) lsp.open(t, textOf(t));
  if (st.state === "missing") toast(st.message, "warn", 8000);
  updateStatus();
}

function onDiagnostics(path, list, tab) {
  const sev = { 1: "error", 2: "warning" };
  setProblems("lsp:" + path, list.map((d) => ({ file: path, line: d.range.start.line + 1, col: d.range.start.character + 1, severity: sev[d.severity] || "info", message: d.message, source: d.source || "clangd" })));
  if (!tab || tab.kind !== "file") return;
  tab.diags = list;
  if (tab.id === S.activeId) view.dispatch(lsp.setDiagnosticsFor(view.state, list));
  else tab.state = tab.state.update(lsp.setDiagnosticsFor(tab.state, list)).state;
}

async function onReferences(items, title) {
  const cache = new Map();
  for (const it of items) {
    if (!cache.has(it.file)) { const t = findTabByPath(it.file); cache.set(it.file, t ? textOf(t).split("\n") : ((await api.invoke("fs:read", it.file)).text || "").split("\n")); }
    it.text = (cache.get(it.file)[it.line - 1] || "").trim().slice(0, 300);
  }
  showResults(title || `Riferimenti: ${items.length}`, items);
}

async function applyEditsToPath(path, edits) {
  const tab = findTabByPath(path);
  if (tab && tab.kind === "file") {
    const doc = docOf(tab);
    const ch = edits.map((e) => { const f = (p) => { const ln = Math.min(Math.max(p.line + 1, 1), doc.lines); const l = doc.line(ln); return l.from + Math.min(p.character, l.length); }; return { from: f(e.range.start), to: f(e.range.end), insert: e.newText }; });
    if (tab.id === S.activeId) view.dispatch({ changes: ch }); else tab.state = tab.state.update({ changes: ch }).state;
    return;
  }
  const info = await api.invoke("fs:read", path);
  if (info.error || !info.text) return;
  await api.invoke("fs:write", { file: path, text: applyTextEdits(info.text, edits), eol: info.eol, bom: info.bom, enc: info.enc });
}

async function quickFix() {
  const v = view, t = activeTab();
  if (!v || !t || t.kind !== "file") return;
  if (!lsp.isReady()) return toast("clangd non attivo", "warn");
  let list = [];
  try { list = await lsp.codeActions(v); } catch (e) { return toast("Azioni rapide non disponibili: " + String((e && e.message) || e), "warn"); }
  if (!list.length) return toast("Nessuna azione rapida in questa posizione", "info");
  list.sort((a, b) => Number(b.preferred) - Number(a.preferred) || (a.kind.startsWith("quickfix") ? -1 : 1) - (b.kind.startsWith("quickfix") ? -1 : 1));
  const c = v.coordsAtPos(v.state.selection.main.head) || { left: 300, bottom: 200 };
  contextMenu(c.left, c.bottom + 4, list.map((a) => ({ label: (a.kind.startsWith("quickfix") ? "💡 " : "🔧 ") + a.title, run: async () => { try { await a.run(); toast("Modifica applicata (salva per confermare)", "info"); } catch (e) { toast(String((e && e.message) || e), "error"); } } })));
}
async function doRename(v) {
  const word = lsp.wordAt(v);
  if (!word) return;
  if (!lsp.isReady()) return toast("clangd non attivo", "warn");
  const name = await promptDialog("Rinomina simbolo", "Nuovo nome", word, (x) => (/^[A-Za-z_]\w*$/.test(x) ? null : "identificatore non valido"));
  if (!name || name === word) return;
  const n = await lsp.rename(v, name, async ({ files }) => {
    const total = files.reduce((a, f) => a + f.count, 0);
    const lines = files.map((f) => `${relPath(S.root, f.path)}: ${f.count}`).join("\n");
    return (await choiceDialog(tr("Rinomina simbolo"), `${tr("Verranno modificate")} ${total} ${tr("occorrenze in")} ${files.length} ${tr("file")}:\n${lines}`, [tr("Applica"), tr("Annulla")])) === 0;
  });
  if (n === -1) return;
  toast(n ? `Rinominato in ${n} file (salva per confermare)` : "Nessuna modifica prodotta", n ? "info" : "warn");
}

async function doCallHierarchy(v, dir) {
  if (!lsp.isReady()) return toast("clangd non attivo", "warn");
  const r = await lsp.callHierarchy(v, dir);
  if (!r || !r.name) return toast(tr("Nessuna funzione sotto il cursore"), "warn");
  await onReferences(r.items, `${dir === "out" ? tr("Chiamate da") : tr("Chiamanti di")} ${r.name}: ${r.items.length}`);
}
S.fn.lspCallers = (v) => doCallHierarchy(v, "in");
S.fn.lspCallees = (v) => doCallHierarchy(v, "out");

// ====================== stato / tema ======================
function updateStatus() {
  const t = activeTab();
  if (el.crumbs) {
    const parts = t && t.path ? (S.root && t.path.startsWith(S.root) ? t.path.slice(S.root.length).replace(/^[\\/]+/, "") : t.path).split(/[\\/]/).filter(Boolean) : t ? [t.title] : [];
    const txt = parts.join("\u2009›\u2009");
    if (el.crumbs.dataset.txt !== txt) { el.crumbs.dataset.txt = txt; clear(el.crumbs); parts.forEach((p, i) => el.crumbs.append(h("span", { class: "crumb" + (i === parts.length - 1 ? " last" : ""), text: p }), ...(i < parts.length - 1 ? [h("span", { class: "crumb-sep", text: "›" })] : []))); }
    el.crumbs.style.display = parts.length ? "" : "none";
  }
  clear(el.stLeft); clear(el.stRight);
  const c = problemCounts();
  const seg = (txt, cls, fn, title) => h("span", { class: "seg-st " + (cls || ""), text: txt, title, on: fn ? { click: fn } : undefined });
  const tcName = S.settings.activeToolchain || "sistema";
  const pj = S.project;
  const ls = S.lspStatus;
  const lspTxt = ls.state === "ready" ? "clangd ✓" : ls.state === "starting" ? "clangd ..." : ls.state === "missing" ? "clangd mancante" : ls.state === "error" ? "clangd errore" : "clangd spento";
  el.stLeft.append(seg(`⚠ ${c.e} errori  ${c.w} avvisi`, c.e ? "bad" : "", () => showPanel("problems")), seg("Toolchain: " + tcName, "", () => runCommand("tc.select")), ...(pj && pj.kindLabel ? [seg("Progetto: " + pj.kindLabel, "", () => runCommand("proj.info"), pj.familyLabel || "")] : []), seg(lspTxt, ls.state === "ready" ? "ok" : "", () => (ls.state === "missing" ? runCommand("settings.clangd") : runCommand("lsp.restart")), ls.message));
  for (const it of extStatusItems()) (it.alignment === 2 ? el.stRight : el.stLeft).append(seg(it.text.replace(/\$\([\w~-]+\)\s*/g, ""), "", it.command ? () => api.invoke("exthost:exec", { cmd: it.command, args: it.args || [] }).catch((e) => toast(String(e.message || e), "error")) : null, it.tooltip || it.ext));
  const gi = gitInfo(); if (gi) el.stLeft.prepend(seg("⎇ " + gi.branch + (gi.dirty ? "*" : "") + (gi.ahead ? " ↑" + gi.ahead : "") + (gi.behind ? " ↓" + gi.behind : ""), "", () => showSide("git"), "Git"));
  if (t && t.kind === "file") {
    const sel = view.state.selection.main;
    const l = view.state.doc.lineAt(sel.head);
    const nsel = view.state.selection.ranges.length;
    el.stRight.append(seg(`Riga ${l.number}, col ${sel.head - l.from + 1}${nsel > 1 ? `  (${nsel} cursori)` : sel.empty ? "" : `  (${Math.abs(sel.to - sel.from)} sel.)`}`), seg(t.langName || "Testo"), seg(t.eol === "crlf" ? "CRLF" : "LF", "", () => runCommand("eol.toggle"), "Clic per cambiare fine riga"), seg(encLabel(t.enc), "", () => runCommand("enc.menu"), "Clic: riapri o salva con un'altra codifica"), seg(S.settings.insertSpaces === false ? `Tabulazioni: ${S.settings.tabSize || 4}` : `Spazi: ${S.settings.tabSize || 4}`, "", () => openPreferences("editor"), "Clic: preferenze dell'editor"));
  }
  document.title = (t ? t.title + (t.dirty ? " ●" : "") + " — " : "") + (S.root ? basename(S.root) + " — " : "") + "CannIDE";
}
const applyTheme = () => { document.body.className = "theme-" + (S.extTheme ? S.extTheme.base : (S.settings.theme || "dark")); api.invoke("win:theme", S.settings.theme || "dark").catch(() => {}); applyAppearance(); };
function applyPrefs() {
  applyTheme();
  const eff = prefsEffects(S.settings);
  for (const t of S.tabs) if (t.kind === "file") S.fn.dispatchToTab(t, { effects: eff });
  if (S.settings.minimap) requestAnimationFrame(() => { try { view.dispatch({}); } catch (e) { /* vista sostituita */ } });
  updateStatus(); fillToolbar();
}
S.fn.applyPrefs = applyPrefs;
function zoom(d) { const n = Math.min(Math.max((S.settings.fontSize || 14) + d, 8), 36); saveSettings({ fontSize: n }); applyTheme(); }
function setWrap(on) { saveSettings({ wordWrap: on }); view.dispatch({ effects: wrapEffect(on) }); for (const t of S.tabs) if (t.state && t.id !== S.activeId && t.kind === "file") t.state = t.state.update({ effects: wrapEffect(on) }).state; }

// ====================== palette ======================
function openPalette(mode) {
  const ov = $("#overlay");
  const input = h("input", { class: "pal-in", placeholder: mode === "files" ? "Cerca file per nome…" : "Digita un comando…", spellcheck: false });
  const list = h("div", { class: "pal-list" });
  const box = h("div", { class: "palette" }, input, list);
  const back = h("div", { class: "modal-back top" }, box);
  let items = [], sel = 0;
  const close = () => { back.remove(); document.removeEventListener("keydown", key, true); if (activeTab() && activeTab().kind === "file" && !isForm(activeTab())) view.focus(); };
  const draw = () => {
    clear(list);
    items.forEach((it, i) => list.append(h("div", { class: "pal-item" + (i === sel ? " sel" : ""), on: { click: () => { close(); it.run(); }, mousemove: () => { sel = i; draw(); } } }, h("span", { text: it.label }), h("span", { class: "pal-key", text: it.hint || "" }))));
    const s = list.querySelector(".sel"); if (s) s.scrollIntoView({ block: "nearest" });
  };
  const compute = async () => {
    const q = input.value;
    if (mode === "files") {
      if (fileCache.root !== S.root) { const l = S.root ? await api.invoke("fs:list", S.root) : []; fileCache = { root: S.root, list: Array.isArray(l) ? l.map((p) => ({ p, rel: relPath(S.root, p) })) : [] }; }
      items = fileCache.list.map((f) => ({ f, s: fuzzyScore(q, f.rel) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 80).map((x) => ({ label: x.f.rel, hint: "", run: () => openFile(x.f.p) }));
    } else {
      items = [...commands.values()].map((c) => ({ c, s: fuzzyScore(q, c.title) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.c.title.localeCompare(b.c.title)).slice(0, 80).map((x) => ({ label: x.c.title, hint: x.c.keys, run: () => x.c.run() }));
    }
    sel = 0; draw();
  };
  const key = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(sel + 1, items.length - 1); draw(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
    else if (e.key === "Enter") { e.preventDefault(); const it = items[sel]; close(); if (it) it.run(); }
  };
  input.addEventListener("input", compute);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  document.addEventListener("keydown", key, true);
  ov.append(back); input.focus(); compute();
}

// ====================== cartelle, sessione ======================
async function openFolder(path) {
  const p = path || (await api.invoke("dlg:openFolder"));
  if (!p) return;
  if (S.tabs.some((t) => t.dirty)) { const c = await choiceDialog("Modifiche non salvate", "Ci sono schede con modifiche non salvate. Salvarle prima di cambiare cartella?", ["Salva tutto", "Scarta", "Annulla"]); if (c === 2 || c === -1) return; if (c === 0 && !(await saveAll())) return; }
  for (const t of [...S.tabs]) await closeTab(t.id, { force: true });
  await setWorkspace(p);
}
S.fn.openFolder = openFolder;

/** Chiude il progetto aperto: ferma il debug, azzera toolchain e stato, dimentica la configurazione di debug della cartella. */
async function closeProject() {
  if (!S.root) return toast("Nessun progetto aperto.", "warn");
  if (S.tabs.some((t) => t.dirty)) { const c = await choiceDialog("Modifiche non salvate", "Ci sono schede con modifiche non salvate. Salvarle prima di chiudere il progetto?", ["Salva tutto", "Scarta", "Annulla"]); if (c === 2 || c === -1) return; if (c === 0 && !(await saveAll())) return; }
  const root = S.root;
  for (const t of [...S.tabs]) await closeTab(t.id, { force: true });
  try { await api.invoke("dbg:ctl", { action: "stop" }); } catch (e) { /* nessuna sessione */ }
  await clearDebugConfig(root);
  await api.invoke("proj:close");
  D.active = false; D.state = "idle"; D.config = null; D.frames = []; D.watches = []; D.live = null;
  S.root = ""; S.project = null; S.projSettings = {}; S.problems.clear(); setTimeout(() => el.adaptLayout && el.adaptLayout(), 0);
  await explorerSetRoot("");
  await refreshPresets();
  fillToolbar(); updateStatus(); showWelcome(); sessionSave();
  toast("Progetto chiuso.", "info");
}
S.fn.closeProject = closeProject;
registerCommand("proj.close", "Progetto: chiudi progetto", closeProject);

async function setWorkspace(p) {
  // ricaricamento da pulito: la sessione di debug e la toolchain del progetto precedente non devono sopravvivere
  if (S.root && S.root !== p) { try { await api.invoke("proj:close"); } catch (e) { /* nessuno stato da azzerare */ } D.active = false; D.state = "idle"; D.config = null; D.frames = []; D.watches = []; D.live = null; }
  S.root = p;
  S.project = null;
  S.projSettings = {};
  S.problems.clear();
  const recent = [p, ...(S.settings.recent || []).filter((x) => x !== p)].slice(0, 10);
  await saveSettings({ recent });
  await explorerSetRoot(p);
  setConsoleCwd(p);
  await refreshPresets();
  await loadProjectDescriptor(p);
  loadBps();
  refreshYocto(true);
  fileCache = { root: null, list: [] };
  fillToolbar();
  await restartLsp();
  showWelcome();
  sniffFolder(p); startExtHost(p); gitRefresh();
  updateStatus();
  sessionSave();
  el.adaptLayout && el.adaptLayout();
}

/** Carica .cannide/project.json, riconosce il tipo di progetto e attiva la toolchain scelta per il progetto. */
async function loadProjectDescriptor(root) {
  S.project = null;
  S.projSettings = {};
  if (!root) return;
  try {
    const d = await api.invoke("proj:load", { root });
    S.project = d;
    S.projSettings = (d && d.settings) || {};
    if (d && d.toolchain && d.toolchain !== S.settings.activeToolchain) await activateToolchain(d.toolchain);
  } catch (e) { S.project = null; S.projSettings = {}; }
  fillToolbar(); updateStatus();
}
S.fn.loadProjectDescriptor = loadProjectDescriptor;

async function projectInfoDialog() {
  if (!S.root) return toast("Nessuna cartella aperta.", "warn");
  const d = S.project || (await api.invoke("proj:load", { root: S.root }));
  const tcs = (S.settings.toolchains || []).map((p) => ({ value: p.name, label: p.name + (p.prefix ? ` (${p.prefix})` : "") }));
  const r = await formDialog({ title: "Progetto", width: 560, okLabel: "Salva", fields: [
    { key: "i0", type: "info", label: `Tipo: ${d.kindLabel}${d.familyLabel ? " — " + d.familyLabel : ""}\nDescrittore: .cannide/project.json${d.exists ? "" : " (non ancora creato)"}` },
    { key: "toolchain", label: "Toolchain del progetto", type: "select", value: d.toolchain || "", options: [{ value: "", label: "sistema (PATH)" }, ...tcs] },
    { key: "device", label: "Dispositivo / MCU", value: (d.descriptor && d.descriptor.device) || "" },
    { key: "notes", label: "Note", value: ((d.descriptor && d.descriptor.notes) || []).join("\n"), hint: "una per riga" },
  ] });
  if (!r) return;
  await api.invoke("proj:save", { root: S.root, data: { kind: d.kind, family: d.family, toolchain: r.toolchain, device: r.device.trim(), notes: String(r.notes || "").split("\n").map((s) => s.trim()).filter(Boolean) } });
  if (r.toolchain !== S.settings.activeToolchain) await activateToolchain(r.toolchain);
  await loadProjectDescriptor(S.root);
  toast("Progetto aggiornato.", "info");
}
const chooseAndRun = async (title, msg, items) => {
  const i = await choiceDialog(title, msg, [...items.map((x) => x[0]), "Annulla"]);
  if (i === null || i === undefined || i < 0 || i >= items.length) return;
  const c = items[i][1];
  return typeof c === "function" ? c() : runCommand(c);
};
registerCommand("proj.new", "Progetto: nuovo…", () => chooseAndRun("Nuovo progetto", "Che tipo di progetto vuoi creare?", [["STM32 (scheda o microcontrollore)", "mcu.newStm32"], ["PIC Microchip (CMake)", "mcu.newPic"], ["PIC Microchip (MPLAB X nativo)", "mcu.newMplabX"], ["Firmware / host / Zynq (CMake)", "fw.new"]]));
registerCommand("proj.import", "Progetto: importa…", () => chooseAndRun("Importa progetto", "Da dove importo?", [["Cartella esistente (CMake, Makefile, Yocto…)", () => openFolder()], ["STM32CubeIDE", "cube.import"], ["MPLAB X (PIC)", "mcu.importPic"], ["Workspace Vitis", "hw.import"], ["File XSA (hardware Xilinx)", "xsa.open"]]));
registerCommand("proj.info", "Progetto: tipo, toolchain e note...", projectInfoDialog);

function pushRecentFile(p) { const rf = [p, ...(S.settings.recentFiles || []).filter((x) => x !== p)].slice(0, 15); S.settings.recentFiles = rf; saveSettings({ recentFiles: rf }); }

const sessionSave = debounce(() => saveSettings({ session: { root: S.root, tabs: S.tabs.filter((t) => t.path).map((t) => t.path), active: (activeTab() || {}).path || null } }), 800);

function showWelcome() {
  if (S.tabs.length) return;
  el.cmHost.style.display = "none"; el.formBar.style.display = "none"; el.viewHost.style.display = ""; el.viewHost.className = "welcome";
  clear(el.viewHost);
  if (S.settings.showWelcome === false) return; // pagina iniziale disattivata nelle preferenze
  const sc = (k, d) => h("div", { class: "sc" }, h("kbd", { text: k }), h("span", { text: d }));
  const dirOf = (p) => p.replace(/[\\/][^\\/]*$/, "");
  const forget = (key, p) => { const l = (S.settings[key] || []).filter((x) => x !== p); S.settings[key] = l; saveSettings({ [key]: l }); S.tabs.length || (el.viewHost.className = "welcome", showWelcome()); };
  const entry = (p, open, key) => h("div", { class: "recent2", title: p, on: { click: open } }, h("span", { class: "r-name", text: basename(p) || p }), h("span", { class: "r-path", text: dirOf(p) }), h("button", { class: "r-x", title: "Rimuovi dall'elenco", text: "✕", on: { click: (e) => { e.stopPropagation(); forget(key, p); } } }));
  const recent = (S.settings.recent || []).slice(0, 8), files = (S.settings.recentFiles || []).slice(0, 8);
  const act = (label, cmd, primary) => h("button", { class: primary ? "primary" : "", text: label, on: { click: () => (typeof cmd === "function" ? cmd() : runCommand(cmd)) } });
  const dis = h("input", { type: "checkbox" }); dis.checked = S.settings.showWelcome !== false; dis.addEventListener("change", () => { saveSettings({ showWelcome: dis.checked }); });
  el.viewHost.append(h("div", { class: "welcome-in" }, h("img", { src: "logo.svg", class: "welcome-logo", alt: "" }),
    h("h1", { text: "CannIDE" }), h("p", { class: "sub", text: "IDE per sviluppo embedded: C/C++, STM32, Microchip PIC, Xilinx XSA, device tree, Kconfig, Yocto" }),
    h("div", { class: "btnrow" }, act("Nuovo progetto…", "proj.new", true), act("Importa progetto…", "proj.import"), act("Apri cartella…", () => openFolder()), act("Apri file…", "file.open"), act("Clona repository Git…", "git.clone")),
    h("div", { class: "welcome-cols" },
      h("div", {}, h("h3", { text: "Progetti recenti" }), ...(recent.length ? recent.map((r) => entry(r, () => openFolder(r), "recent")) : [h("div", { class: "r-empty", text: "Nessun progetto recente" })])),
      h("div", {}, h("h3", { text: "File recenti" }), ...(files.length ? files.map((f) => entry(f, () => openFile(f), "recentFiles")) : [h("div", { class: "r-empty", text: "Nessun file recente" })]))),
    h("h3", { text: "Scorciatoie" }), h("div", { class: "sc-grid" }, sc("Ctrl+P", "Apri file per nome"), sc("Ctrl+Shift+P", "Tutti i comandi"), sc("Ctrl+Shift+F", "Trova nei file"), sc("Ctrl+Shift+G", "Controllo sorgenti (Git)"), sc("Ctrl+Alt+I", "Assistente AI"), sc("Ctrl+Shift+X", "Estensioni"), sc("F12 / Ctrl+clic", "Vai alla definizione"), sc("Shift+Alt+F", "Formatta documento"), sc("F7", "Compila")),
    h("label", { class: "welcome-opt" }, dis, h("span", { text: "Mostra questa pagina quando nessun file è aperto" }))));
}

// ====================== comandi ======================
function registerAll() {
  registerCommand("file.new", "File: nuovo", () => openUntitled("senza-nome-" + (S.tabs.length + 1) + ".txt", ""), "Ctrl+N");
  registerCommand("file.open", "File: apri…", async () => { const fs = await api.invoke("dlg:openFile", {}); for (const f of fs) await openFile(f); }, "Ctrl+O");
  registerCommand("folder.open", "File: apri cartella…", () => openFolder(), "Ctrl+Shift+O");
  registerCommand("file.save", "File: salva", () => { const t = activeTab(); if (t) saveTab(t); }, "Ctrl+S");
  registerCommand("file.saveAs", "File: salva con nome…", () => { const t = activeTab(); if (t && t.kind === "file") saveAs(t); }, "Ctrl+Alt+S");
  registerCommand("file.saveAll", "File: salva tutto", () => saveAll(false), "Ctrl+Shift+S");
  registerCommand("tab.close", "Scheda: chiudi", () => { const t = activeTab(); if (t) closeTab(t.id); }, "Ctrl+W");
  registerCommand("tab.closeOthers", "Scheda: chiudi le altre", async () => { const keep = S.activeId; for (const t of [...S.tabs]) if (t.id !== keep) await closeTab(t.id); });
  registerCommand("tab.closeAll", "Scheda: chiudi tutte", async () => { for (const t of [...S.tabs]) if (!(await closeTab(t.id))) break; });
  registerCommand("tab.next", "Scheda: successiva", () => cycleTab(1), "Ctrl+Tab");
  registerCommand("tab.prev", "Scheda: precedente", () => cycleTab(-1), "Ctrl+Shift+Tab");
  registerCommand("quickopen", "Vai a file…", () => openPalette("files"), "Ctrl+P");
  registerCommand("palette", "Mostra tutti i comandi", () => openPalette("commands"), "Ctrl+Shift+P");
  registerCommand("theme.toggle", "Tema: chiaro/scuro", () => { saveSettings({ theme: S.settings.theme === "dark" ? "light" : "dark" }); applyTheme(); });
  registerCommand("wrap.toggle", "Visualizza: a capo automatico", () => setWrap(!S.settings.wordWrap));
  registerCommand("zoom.in", "Visualizza: ingrandisci testo", () => zoom(1), "Ctrl+rotella");
  registerCommand("zoom.out", "Visualizza: riduci testo", () => zoom(-1));
  registerCommand("zoom.reset", "Visualizza: dimensione testo predefinita", () => { saveSettings({ fontSize: 14 }); applyTheme(); });
  registerCommand("sidebar.toggle", "Visualizza: mostra/nascondi barra laterale", toggleSide, "Ctrl+B");
  registerCommand("view.toggleForm", "Editor grafico (Device Tree / Kconfig) per la scheda corrente", () => { const t = activeTab(); const k = formKindOf(t); if (!k) return toast("Disponibile per file .dts/.dtsi/.overlay e .config", "info"); t.mode = isForm(t) ? "text" : "form"; t.formKind = k; activate(t.id); });
  registerCommand("eol.toggle", "Fine riga: passa tra LF e CRLF", () => { const t = activeTab(); if (t && t.kind === "file") { t.eol = t.eol === "crlf" ? "lf" : "crlf"; t.eolChanged = true; t.dirty = true; renderTabs(); updateStatus(); } });
  registerCommand("lsp.restart", "clangd: riavvia", restartLsp);
  registerCommand("problems.clear", "Problemi: cancella tutti", () => { for (const k of [...S.problems.keys()]) if (!k.startsWith("lsp:")) S.problems.delete(k); setProblems("__", []); });
  registerCommand("xsa.open", "Hardware: apri file XSA…", async () => { const p = await api.invoke("dlg:pickFile", { title: "File XSA", filters: [{ name: "Xilinx XSA", extensions: ["xsa"] }] }); if (p) openXsa(p); });
  registerCommand("tc.select", "Toolchain: seleziona…", async () => { const names = (S.settings.toolchains || []).map((p) => p.name); if (!names.length) return runCommand("tc.add"); const r = await formDialog({ title: "Toolchain attiva", fields: [{ key: "n", label: "Profilo", type: "select", options: [{ value: "", label: "Ambiente di sistema" }, ...names.map((n) => ({ value: n, label: n }))], value: S.settings.activeToolchain || "" }] }); if (r) await activateToolchain(r.n); });
  registerCommand("about", "Informazioni su CannIDE", () => infoDialog("CannIDE", `Versione ${S.info.version}\n\nIDE per sviluppo embedded.\nEditor: CodeMirror 6 · C/C++: clangd · Piattaforma: ${S.info.platform}\nDati utente: ${S.info.userData}`));
  registerCommand("app.quit", "Esci", () => beforeClose());
}
function cycleTab(d) { if (S.tabs.length < 2) return; const i = S.tabs.findIndex((t) => t.id === S.activeId); activate(S.tabs[(i + d + S.tabs.length) % S.tabs.length].id); }

async function reopenWithEncoding(tab, enc) {
  const r = await api.invoke("fs:read", { file: tab.path, encoding: enc });
  if (r.error) return toast("Impossibile rileggere: " + r.error, "error");
  tab.enc = enc; tab.bom = enc === "utf8bom"; tab.eol = r.eol || tab.eol; tab.mtime = r.mtime;
  initTabState(tab, r.text); tab.dirty = false; tab.eolChanged = false;
  if (tab.id === S.activeId) activate(tab.id); else renderTabs();
}
S.fn.reopenWithEncoding = reopenWithEncoding;
S.fn.refreshTabs = () => renderTabs();
S.fn.updateStatus = () => updateStatus();
S.fn.lspDefinition = (v) => lsp.definition(v);
S.fn.lspReferences = (v) => lsp.references(v);
S.fn.lspRename = (v) => doRename(v);
S.fn.lspQuickFix = () => quickFix();

async function beforeClose() {
  const dirty = S.tabs.filter((t) => t.dirty);
  if (dirty.length) {
    const c = await choiceDialog("Esci", `${dirty.length} schede hanno modifiche non salvate.`, ["Salva tutto ed esci", "Esci senza salvare", "Annulla"]);
    if (c === 2 || c === -1) return;
    if (c === 0 && !(await saveAll())) return;
  }
  await saveSettings({ session: { root: S.root, tabs: S.tabs.filter((t) => t.path).map((t) => t.path), active: (activeTab() || {}).path || null } });
  api.invoke("app:quit");
}

// ====================== avvio ======================
async function main() {
  initI18n();
  S.settings = await api.invoke("settings:get");
  S.info = await api.invoke("app:info");
  applyTheme();
  buildLayout();
  lsp = createLsp({ api, isWin: isWin(), openAt, findTabByPath, onDiagnostics, onReferences, applyEditsToPath });
  S.fn.showSide = showSide;
  S.fn.refreshExplorer = explorerRefresh;
  initContextMenus({ getView: () => view, activeTab, editor: { definition: (v) => lsp.definition(v), references: (v) => lsp.references(v), rename: (v) => doRename(v), format: (v) => handlers.format(v), toggleBp: (v, line) => handlers.debug.onToggle(v, line) } });
  initTasks();
  initHw();
  initMemory();
  initPicConfig();
  initPins();
  initClock();
  initTests();
  initCoverage();
  initMcu(); initZynq(); initExtHost();
  initDock({ side: el.sideDebug, sidebar: el.sidebar, main: el.main, bottom: el.bottom });
  initDebug({ sideEl: el.sideDebug, barEl: el.dbgBar });
  initYocto({ sideEl: el.sideYocto });
  initExtensions(el.sideExt); initGit(el.sideGit); initAi(el.sideAi);
  refreshSnippets(); loadExtTheme(applyPrefs); setTimeout(() => checkUpdates(true), 8000);
  registerAll();
  registerEditCommands();
  registerPrefs();
  registerCommand("ext.open", "Estensioni: apri il pannello", () => showSide("extensions"), "Ctrl+Shift+X");
  registerCommand("ext.vsix", "Estensioni: installa da VSIX…", installFromVsix);
  registerCommand("ext.check", "Estensioni: controlla aggiornamenti", () => checkUpdates(false));
  registerCommand("lsp.format", "Formatta documento (clangd)", () => { const v = view; if (v) handlers.format(v); });
  showSide("explorer");
  installKeys((t) => { if (t) toast(t, "info", 1800); });
  window.addEventListener("focus", () => { checkExternalChanges(); explorerRefresh(); });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); for (const f of e.dataTransfer.files) { const p = api.pathOf(f); if (p) openFile(p); } });
  api.on("menu:cmd", (id) => runCommand(id));
  api.on("app:before-close", () => beforeClose());
  api.on("lsp:status", onLspStatus);
  api.on("lsp:notify", (m) => lsp.onNotification(m));
  on("problems", updateStatus);
  on("presets", fillToolbar);
  on("toolchain", () => { fillToolbar(); updateStatus(); });
  on("task", (t) => { el.stopBtn.disabled = !t.running; el.taskInfo.textContent = t.running ? "⏳ " + t.title : ""; });
  on("path-renamed", ({ from, to }) => { for (const t of S.tabs) if (t.path && samePath(t.path, from)) { t.path = to; t.title = basename(to); } renderTabs(); });
  on("path-deleted", ({ path }) => { for (const t of [...S.tabs]) if (t.path && samePath(t.path, path)) closeTab(t.id, { force: true }); });
  const ses = S.settings.session; const startup = S.settings.startup || "session";
  if (startup !== "none" && ses && ses.root) {
    await setWorkspace(ses.root).catch(() => {});
    if (startup === "session") for (const p of ses.tabs || []) await openFile(p).catch(() => {});
    const a = S.tabs.find((t) => t.path === ses.active);
    if (a) activate(a.id);
  } else { await refreshPresets(); fillToolbar(); showWelcome(); }
  fillToolbar();
  updateStatus();
  el.adaptLayout();
  api.invoke("app:ready").catch(() => {});
  window.__cannide = { setDebugConfig, openFolder: (p) => openFolder(p), openFile: (p) => openFile(p), showWelcome, S, D, Y, plot: P, tr, commands, dock: { dockTo, getLayout, zoneOfPanel, revealPanel, resetDock }, setProblems, runBitbake, toggleBp, view: () => view, openFile, openAt, runCommand, activate, setWorkspace, lsp: () => lsp }; // usato dall'auto-test
}

main().catch((e) => { document.body.append(h("pre", { style: { color: "#f55", padding: "20px" }, text: "Errore di avvio: " + (e && e.stack || e) })); });
