// Pannello inferiore: Problemi, Output, Terminale, Riferimenti.
import { h, clear, stripAnsi } from "./ui.js";
import { S, api, on, emit, registerCommand } from "./state.js";
import { relPath, basename, joinPath, dirname, groupProblems } from "./util.mjs";

let root, tabsEl, bodies = {}, current = "problems";
let outEl, conOut, conIn, probList, probFilter, refsList, refsTitle, dbgOut, dbgIn, dbgSubmit = null;
const history = [];
let histIdx = 0;
let conCwd = null;
let conProc = null;
const taskBuf = new Map();

export function showPanel(name) {
  current = name;
  root.classList.remove("collapsed");
  for (const [k, el] of Object.entries(bodies)) el.style.display = k === name ? "" : "none";
  for (const b of tabsEl.querySelectorAll(".ptab")) b.classList.toggle("active", b.dataset.name === name);
  if (name === "console") conIn.focus();
  if (name === "debug") dbgIn.focus();
}
export const togglePanel = () => root.classList.toggle("collapsed");

/** Schede aggiuntive nel pannello inferiore (pannelli di debug agganciati in basso). */
export function addDockTab(name, label, bodyEl) {
  if (!root || bodies[name]) return;
  bodyEl.classList.add("pbody", "dock-body");
  bodyEl.style.display = "none";
  bodies[name] = bodyEl;
  const tab = h("div", { class: "ptab dock-tab", dataset: { name, dock: "1" }, text: label, on: { click: () => showPanel(name) } });
  tabsEl.insertBefore(tab, tabsEl.querySelector(".spacer"));
  root.append(bodyEl);
  return tab;
}
export function removeDockTab(name) {
  if (!bodies[name]) return;
  const wasCurrent = current === name;
  bodies[name].remove(); delete bodies[name];
  const t = tabsEl.querySelector(`.ptab[data-name="${name}"]`); if (t) t.remove();
  if (wasCurrent) showPanel("problems");
}
export const dockTabEl = (name) => tabsEl && tabsEl.querySelector(`.ptab[data-name="${name}"]`);

// ---- output ----
export const output = {
  clear() { outEl.textContent = ""; },
  header(t) { this.append(`\n━━ ${t} ━━\n`); },
  append(text) { const near = outEl.scrollHeight - outEl.scrollTop - outEl.clientHeight < 40; outEl.append(document.createTextNode(stripAnsi(text))); if (near) outEl.scrollTop = outEl.scrollHeight; if (outEl.textContent.length > 600000) outEl.textContent = outEl.textContent.slice(-400000); },
};

// ---- problemi ----
export function setProblems(source, list) { if (list && list.length) S.problems.set(source, list); else S.problems.delete(source); renderProblems(); emit("problems", null); }
export const clearProblems = (source) => { if (source) S.problems.delete(source); else S.problems.clear(); renderProblems(); emit("problems", null); };
export function problemCounts() { let e = 0, w = 0, i = 0; for (const l of S.problems.values()) for (const p of l) p.severity === "error" ? e++ : p.severity === "warning" ? w++ : i++; return { e, w, i }; }
function renderProblems() {
  const c = problemCounts();
  const btn = tabsEl.querySelector('[data-name="problems"]');
  if (btn) btn.textContent = `Problemi (${c.e + c.w + c.i})`;
  if (!probList) return;
  clear(probList);
  const groups = groupProblems(S.problems, probFilter.value);
  if (!groups.length) probList.append(h("div", { class: "empty-panel", text: "Nessun problema rilevato" }));
  for (const [file, count, items] of groups) {
    probList.append(h("div", { class: "prob-file", text: `${relPath(S.root, file)}  (${count})` }));
    for (const p of items)
      probList.append(h("div", { class: "prob-row", dataset: { copy: p.message, loc: `${file}:${p.line}:${p.col}` }, on: { click: () => S.fn.openAt(file, p.line, p.col) } }, h("span", { class: "sev " + p.severity }), h("span", { class: "pm", text: p.message }), h("span", { class: "pl", text: `${p.source || ""} ${p.line}:${p.col}` })));
  }
}

// ---- riferimenti / risultati ----
export function showResults(title, items, lineTexts = {}) {
  refsTitle.textContent = title;
  clear(refsList);
  const byFile = new Map();
  for (const it of items) { if (!byFile.has(it.file)) byFile.set(it.file, []); byFile.get(it.file).push(it); }
  if (!items.length) refsList.append(h("div", { class: "empty-panel", text: "Nessun risultato" }));
  for (const [file, list] of byFile) {
    refsList.append(h("div", { class: "prob-file", text: `${relPath(S.root, file)}  (${list.length})` }));
    for (const it of list.slice(0, 500)) refsList.append(h("div", { class: "prob-row", dataset: { copy: it.text || "", loc: `${it.file}:${it.line}:${it.col}` }, on: { click: () => S.fn.openAt(it.file, it.line, it.col, it.len) } }, h("span", { class: "pm mono", text: it.text || lineTexts[`${it.file}:${it.line}`] || "" }), h("span", { class: "pl", text: `${it.line}:${it.col}` })));
  }
  showPanel("results");
}

// ---- console di debug ----
export const dbgConsole = {
  append(text, stream = "gdb") { const near = dbgOut.scrollHeight - dbgOut.scrollTop - dbgOut.clientHeight < 40; dbgOut.append(h("span", { class: "dbg-" + stream, text: stripAnsi(text) })); if (near) dbgOut.scrollTop = dbgOut.scrollHeight; if (dbgOut.childNodes.length > 5000) dbgOut.removeChild(dbgOut.firstChild); },
  clear() { dbgOut.textContent = ""; },
  onSubmit(fn) { dbgSubmit = fn; },
};
export const taskText = (id) => { const b = taskBuf.get(id); return b ? b.out + b.err : ""; };
export function trackExternal(id, title) { taskBuf.set(id, { out: "", err: "" }); showPanel("output"); output.header(title); }

// ---- processi in background (usati da build/analisi) ----
let taskSeq = 0;
export function runTask({ title, cmd, args = [], cwd, shell = false, quiet = false }) {
  const id = "task-" + ++taskSeq;
  taskBuf.set(id, { out: "", err: "" });
  if (!quiet) { showPanel("output"); output.header(`${title}  ($ ${[cmd, ...args].join(" ")})`); }
  emit("task", { id, title, running: true });
  return api.invoke("proc:exec", { id, cmd, args, cwd, shell }).then((r) => { emit("task", { id, title, running: false, code: r.code }); return { ...r, id, all: (taskBuf.get(id) || {}).out + (taskBuf.get(id) || {}).err, buf: taskBuf.get(id) }; });
}
export const killTask = (id) => api.invoke("proc:kill", id);

function onData({ id, stream, data }) {
  if (id === conProc) { appendCon(data, stream === "err"); return; }
  const b = taskBuf.get(id);
  if (b) { b[stream === "err" ? "err" : "out"] += data; output.append(data); }
}

// ---- terminale (console semplificata) ----
function appendCon(text, err) {
  const near = conOut.scrollHeight - conOut.scrollTop - conOut.clientHeight < 40;
  const span = h("span", { class: err ? "con-err" : "", text: stripAnsi(text) });
  conOut.append(span);
  if (near) conOut.scrollTop = conOut.scrollHeight;
}
async function conSubmit(line) {
  if (conProc) { appendCon(line + "\n"); api.invoke("proc:write", { id: conProc, data: line + "\n" }); return; }
  appendCon(`${conCwd}> ${line}\n`);
  const cd = /^cd\s+(.+)$/i.exec(line.trim());
  if (cd) {
    let target = cd[1].replace(/^"|"$/g, "");
    if (target === "..") target = dirname(conCwd);
    else if (!/^([A-Za-z]:|\/|\\)/.test(target)) target = joinPath(conCwd, target);
    const st = await api.invoke("fs:stat", target);
    if (st && st.isDir) conCwd = target; else appendCon("cartella non trovata\n", true);
    updateConPrompt();
    return;
  }
  if (!line.trim()) return;
  const id = "con-" + ++taskSeq;
  conProc = id;
  api.invoke("proc:exec", { id, cmd: line, args: [], cwd: conCwd, shell: true }).then((r) => { appendCon(`[uscito con codice ${r.code}]\n`); conProc = null; updateConPrompt(); });
  updateConPrompt();
}
function updateConPrompt() { conIn.placeholder = conProc ? "(processo in esecuzione: invio per inviare testo, Ctrl+C per interrompere)" : `${conCwd} >`; }

export function setConsoleCwd(dir) { conCwd = dir; if (conIn) updateConPrompt(); }

function clearCurrent() {
  if (current === "output") output.clear();
  else if (current === "debug") dbgConsole.clear();
  else if (current === "console") conOut.textContent = "";
  else if (current === "problems") clearProblems();
  else if (current === "results") { clear(refsList); refsTitle.textContent = ""; }
}

export function initPanels(container) {
  root = container;
  clear(root);
  tabsEl = h("div", { class: "ptabs" });
  const mk = (name, label) => h("div", { class: "ptab", dataset: { name }, text: label, on: { click: () => showPanel(name) } });
  tabsEl.append(mk("problems", "Problemi (0)"), mk("output", "Output"), mk("bitbake", "Bitbake"), mk("debug", "Console debug"), mk("console", "Terminale"), mk("results", "Risultati"),
    h("div", { class: "spacer" }), h("button", { class: "mini", text: "Pulisci", on: { click: () => clearCurrent() } }),
    h("button", { class: "mini", text: "▾", title: "Comprimi pannello", on: { click: togglePanel } }));
  outEl = h("pre", { class: "out mono" });
  conOut = h("pre", { class: "out mono" });
  conIn = h("input", { class: "con-in mono", spellcheck: false });
  conIn.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { const v = conIn.value; conIn.value = ""; if (v.trim()) { history.push(v); histIdx = history.length; } conSubmit(v); }
    else if (e.key === "ArrowUp") { if (histIdx > 0) conIn.value = history[--histIdx]; e.preventDefault(); }
    else if (e.key === "ArrowDown") { conIn.value = histIdx < history.length - 1 ? history[++histIdx] : ""; histIdx = Math.min(histIdx + 1, history.length); e.preventDefault(); }
    else if (e.key === "c" && e.ctrlKey && conProc) { api.invoke("proc:kill", conProc); e.preventDefault(); }
  });
  dbgOut = h("pre", { class: "out mono" });
  dbgIn = h("input", { class: "con-in mono", spellcheck: false, placeholder: "comando gdb (es. info locals, p variabile, monitor reset halt)" });
  dbgIn.addEventListener("keydown", (e) => { if (e.key === "Enter" && dbgIn.value.trim()) { const v = dbgIn.value; dbgIn.value = ""; dbgConsole.append("(gdb) " + v + "\n", "cmd"); if (dbgSubmit) dbgSubmit(v); } });
  probFilter = h("input", { class: "filter", placeholder: "Filtra problemi…", on: { input: renderProblems } });
  probList = h("div", { class: "plist" });
  refsTitle = h("div", { class: "ptitle" });
  refsList = h("div", { class: "plist" });
  bodies = {
    problems: h("div", { class: "pbody" }, probFilter, probList),
    output: h("div", { class: "pbody" }, outEl),
    console: h("div", { class: "pbody" }, conOut, conIn),
    results: h("div", { class: "pbody" }, refsTitle, refsList),
    bitbake: h("div", { class: "pbody" }, h("div", { class: "form-info", id: "bb-note" }), h("div", { id: "bb-body" })),
    debug: h("div", { class: "pbody" }, dbgOut, dbgIn),
  };
  root.append(tabsEl, ...Object.values(bodies));
  conCwd = S.root || S.info.home || ".";
  updateConPrompt();
  renderProblems();
  api.on("proc:data", onData);
  showPanel("problems");
  registerCommand("panel.toggle", "Mostra/nascondi pannello inferiore", togglePanel);
  registerCommand("panel.clear", "Pulisci il pannello inferiore corrente", clearCurrent);
  registerCommand("panel.problems", "Mostra Problemi", () => showPanel("problems"));
  registerCommand("panel.output", "Mostra Output", () => showPanel("output"));
  registerCommand("panel.console", "Mostra Terminale", () => showPanel("console"));
  registerCommand("panel.debug", "Mostra Console debug (gdb)", () => showPanel("debug"));
  registerCommand("panel.results", "Mostra Risultati (riferimenti)", () => showPanel("results"));
  registerCommand("panel.bitbake", "Mostra Bitbake", () => showPanel("bitbake"));
}
