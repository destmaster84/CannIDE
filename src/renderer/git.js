// Pannello Source Control: stato, stage/unstage, commit, diff, log, branch, fetch/pull/push (usa il `git` di sistema).
import { extend } from "../../lib/i18n.js";
import { tr } from "./i18n.js";
import { h, clear, toast, modal, choiceDialog, formDialog, promptDialog } from "./ui.js";
import { setGitLines } from "./editorx.js";
import { S, apiT as api, registerCommand, runCommand, on } from "./state.js";
import { joinPath } from "./util.mjs";

const EX = {};
const T = (it, en) => { EX[it] = en; return it; };
const L = {
  title: T("CONTROLLO DEL CODICE SORGENTE", "SOURCE CONTROL"), noRepo: T("La cartella non è un repository Git.", "This folder is not a Git repository."), init: T("Inizializza repository", "Initialize repository"),
  noGit: T("Git non è installato o non è nel PATH.", "Git is not installed or not in PATH."), noFolder: T("Apri una cartella per usare Git.", "Open a folder to use Git."),
  msg: T("Messaggio di commit (Ctrl+Invio)", "Commit message (Ctrl+Enter)"), commit: T("Commit", "Commit"), amend: T("Modifica l'ultimo commit", "Amend last commit"),
  staged: T("Modifiche in stage", "Staged changes"), changes: T("Modifiche", "Changes"), history: T("Cronologia", "History"), clean: T("Nessuna modifica.", "No changes."), noCommits: T("Nessun commit.", "No commits."),
  stageAll: T("Aggiungi tutto allo stage", "Stage all"), unstageAll: T("Rimuovi tutto dallo stage", "Unstage all"),
};
T("Aggiorna", "Refresh"); T("Scarica (fetch)", "Fetch"); T("Pull (solo fast-forward)", "Pull (fast-forward only)"); T("Push", "Push"); T("Cambia branch…", "Switch branch…"); T("Nuovo branch…", "New branch…");
T("Stash modifiche", "Stash changes"); T("Ripristina stash", "Pop stash"); T("Aggiungi allo stage", "Stage"); T("Rimuovi dallo stage", "Unstage"); T("Annulla le modifiche", "Discard changes"); T("Apri file", "Open file");
T("Annullare le modifiche a «{}»? L'operazione non si può ripristinare.", "Discard changes to “{}”? This cannot be undone."); T("Annulla modifiche", "Discard"); T("Annulla", "Cancel");
T("Nome del nuovo branch", "New branch name"); T("nome non valido", "invalid name"); T("Commit creato: {}", "Commit created: {}"); T("Operazione Git non riuscita", "Git operation failed");
T("Controllo sorgenti: apri il pannello", "Source control: open panel"); T("Git: aggiorna", "Git: refresh"); T("Git: commit", "Git: commit"); T("Git: push", "Git: push"); T("Git: pull", "Git: pull"); T("Git: fetch", "Git: fetch"); T("Git: cambia branch…", "Git: switch branch…"); T("Git: nuovo branch…", "Git: new branch…");
T("Git: inizializza repository", "Git: initialize repository"); T("Git: stash", "Git: stash"); T("Git: ripristina stash", "Git: pop stash"); T("Chiudi", "Close"); T("Git: clona repository…", "Git: clone repository…"); T("Clona repository Git…", "Clone Git repository…"); T("Clona", "Clone"); T("URL del repository", "Repository URL"); T("obbligatorio", "required"); T("Poi scegli la cartella in cui creare il progetto.", "Then choose the folder where the project will be created."); T("Clonazione in corso…", "Cloning…"); T("Repository clonato: {}", "Repository cloned: {}"); T("Nessuna differenza.", "No differences.");
T("Il remoto richiede credenziali: configura un credential helper o una chiave SSH (CannIDE non può chiedere la password).", "The remote needs credentials: set up a credential helper or an SSH key (CannIDE cannot prompt for a password).");
T("Push", "Push"); T("Rami locali", "Local branches"); T("Rami remoti", "Remote branches"); T("Passa al branch", "Switch to branch");
extend(EX);

const G = { root: null, st: null, log: [], branches: [], busy: false, msg: "", amend: false, err: "", gitOk: true, loaded: false };
let el = null, timer = null;
const call = (op, a = {}) => api.invoke("git:call", { op, root: G.root, ...a });
const clean = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
const fail = (e) => { const m = clean(e); toast(/Authentication|could not read Username|terminal prompts disabled|Permission denied \(publickey\)/i.test(m) ? "Il remoto richiede credenziali: configura un credential helper o una chiave SSH (CannIDE non può chiedere la password)." : m, "error", 9000); };
const LETTER = { modified: "M", added: "A", deleted: "D", renamed: "R", copied: "C", typechange: "T", conflict: "!", untracked: "U" };
const split = (p) => { const i = p.lastIndexOf("/"); return i < 0 ? ["", p] : [p.slice(0, i + 1), p.slice(i + 1)]; };
export const gitInfo = () => (G.st ? { branch: G.st.branch.head, ahead: G.st.branch.ahead, behind: G.st.branch.behind, dirty: G.st.files.length } : null);

const gutterTimer = new Map();
/** Aggiorna i segni nel margine dell'editor (righe cambiate rispetto a HEAD) per una scheda. */
async function gutterFor(tab) {
  if (!tab || tab.kind !== "file" || !tab.path || !G.root) return;
  try { const list = await api.invoke("git:call", { op: "lineChanges", root: G.root, file: tab.path }); S.fn.dispatchToTab(tab, { effects: setGitLines.of(Array.isArray(list) ? list : []) }); }
  catch (e) { /* file fuori dal repository o non tracciato */ }
}
S.fn.gitGutter = (tab) => { clearTimeout(gutterTimer.get(tab.id)); gutterTimer.set(tab.id, setTimeout(() => gutterFor(tab), 150)); };
async function blameLine() {
  const t = S.fn.activeFileTab && S.fn.activeFileTab(), v = S.fn.getView && S.fn.getView();
  if (!t || !t.path || !v) return;
  await refresh({ log: false }); if (!G.root) return toast("Il progetto non è in un repository Git", "info");
  const line = v.state.doc.lineAt(v.state.selection.main.head).number;
  try {
    const b = await api.invoke("git:call", { op: "blame", root: G.root, file: t.path, line });
    toast(!b ? "Nessuna informazione: il file non è ancora nel repository" : b.uncommitted ? "Riga non ancora salvata in un commit" : `${b.short} — ${b.author}, ${b.date}: ${b.summary}`, "info", 8000);
  } catch (e) { fail(e); }
}
async function fileHistory() {
  const t = S.fn.activeFileTab && S.fn.activeFileTab();
  if (!t || !t.path) return;
  await refresh({ log: false }); if (!G.root) return toast("Il progetto non è in un repository Git", "info");
  try {
    const list = await call("log", { limit: 60, file: t.path });
    modal({ title: tr("Cronologia di") + " " + t.title, width: 760, body: h("div", { class: "git-log" }, ...(list.length ? list.map((c) => h("div", { class: "frame-row", on: { click: () => showCommit(c) } }, h("span", { class: "fn", text: c.short }), h("span", { class: "fl", text: `${c.subject} — ${c.author}, ${c.when}` }))) : [h("div", { class: "empty-panel", text: tr("Nessun commit per questo file") })])), buttons: [{ label: tr("Chiudi"), onClick: (c) => c(null) }] });
  } catch (e) { fail(e); }
}

async function refresh({ log = true } = {}) {
  if (!S.root) { G.root = null; G.st = null; draw(); return; }
  try {
    if (!(await api.invoke("git:call", { op: "version" }))) { G.gitOk = false; G.root = null; G.st = null; draw(); S.fn.updateStatus(); return; }
    G.gitOk = true; G.root = await api.invoke("git:call", { op: "root", dir: S.root });
    if (!G.root) { G.st = null; draw(); S.fn.updateStatus(); return; }
    G.st = await call("status");
    { const t = S.fn.activeFileTab && S.fn.activeFileTab(); if (t) gutterFor(t); }
    if (log) { G.log = await call("log", { limit: 30 }); G.branches = await call("branches"); }
  } catch (e) { G.err = clean(e); }
  draw(); S.fn.updateStatus();
}
async function act(fn, ok) { if (G.busy) return; G.busy = true; draw(); try { const r = await fn(); if (ok) toast(typeof ok === "function" ? ok(r) : ok, "info"); } catch (e) { fail(e); } G.busy = false; await refresh(); }

const diffBody = (text) => { const pre = h("pre", { class: "git-diff" }); for (const l of text.split("\n")) pre.append(h("div", { class: l.startsWith("+") && !l.startsWith("+++") ? "add" : l.startsWith("-") && !l.startsWith("---") ? "del" : l.startsWith("@@") ? "hunk" : /^(diff |index |\+\+\+|---)/.test(l) ? "meta" : "", text: l || " " })); return pre; };
async function showDiff(f) {
  try { const t = await call("diff", { file: f.path, staged: f.staged && !f.changed }); modal({ title: f.path, width: 900, body: t.trim() ? diffBody(t) : h("div", { class: "form-info", text: "Nessuna differenza." }), buttons: [{ label: "Apri file", onClick: (c) => { c(true); S.fn.openFile(joinPath(G.root, f.path)); } }, { label: "Chiudi", primary: true, onClick: (c) => c(true) }] }); } catch (e) { fail(e); }
}
async function showCommit(c) { try { const t = await call("diff", { commit: c.hash }); modal({ title: `${c.short} — ${c.subject}`, width: 900, body: diffBody(t), buttons: [{ label: "Chiudi", primary: true, onClick: (x) => x(true) }] }); } catch (e) { fail(e); } }

async function doCommit() {
  const msg = G.msg.trim(); const staged = G.st.files.filter((f) => f.staged);
  if (!G.amend && !msg) return toast("messaggio di commit vuoto", "warn");
  let all = false;
  if (!G.amend && !staged.length) { if (!G.st.files.length) return toast("Nessuna modifica.", "info"); const c = await choiceDialog("Commit", "Nessun file in stage: eseguo il commit di tutte le modifiche ai file tracciati?", ["Commit di tutto", "Annulla"]); if (c !== 0) return; all = true; }
  await act(async () => { const r = await call("commit", { message: msg, amend: G.amend, all }); G.msg = ""; G.amend = false; return r; }, (r) => `Commit creato: ${r}`);
  if (S.fn.refreshExplorer) S.fn.refreshExplorer();
}
async function pickBranch() {
  const local = G.branches.filter((b) => !b.remote), rem = G.branches.filter((b) => b.remote);
  const all = [...local, ...rem];
  const r = await formDialog({ title: "Cambia branch…", okLabel: "Passa al branch", fields: [{ key: "b", type: "select", label: "Branch", value: G.st.branch.head, options: all.map((b) => ({ value: b.name, label: (b.remote ? "↗ " : b.current ? "● " : "") + b.name })) }] });
  if (!r || r.b === G.st.branch.head) return;
  let name = r.b; const b = all.find((x) => x.name === name);
  await act(async () => { if (b && b.remote) { const short = name.replace(/^[^/]+\//, ""); if (local.some((x) => x.name === short)) name = short; else { await call("checkout", { name: short, create: true }); return; } } await call("checkout", { name }); });
  await reloadOpenTabs();
}
async function newBranch() {
  const n = await promptDialog("Nuovo branch…", "Nome del nuovo branch", "", (v) => (/^[A-Za-z0-9][A-Za-z0-9._/#@+-]*$/.test(v) && !v.includes("..") ? null : "nome non valido"));
  if (n) await act(() => call("checkout", { name: n, create: true }));
}
const reloadOpenTabs = async () => { for (const t of S.tabs) if (t.path && !t.dirty) S.fn.reloadFile(t.path); };

function row(f, staged) {
  const [dir, name] = split(f.path); const lab = f.label;
  const btn = (txt, title, fn) => h("button", { class: "git-act", text: txt, title, on: { click: (e) => { e.stopPropagation(); fn(); } } });
  return h("div", { class: "git-row", title: f.path + (f.orig ? "  ←  " + f.orig : ""), on: { click: () => showDiff({ ...f, staged }), dblclick: () => S.fn.openFile(joinPath(G.root, f.path)) } },
    h("span", { class: "git-st " + lab, text: LETTER[lab] || "M" }), h("span", { class: "git-name", text: name }), h("span", { class: "git-dir", text: dir }),
    h("span", { class: "git-btns" },
      btn("↗", "Apri file", () => S.fn.openFile(joinPath(G.root, f.path))),
      ...(staged ? [btn("−", "Rimuovi dallo stage", () => act(() => call("unstage", { paths: [f.path] })))] : [btn("↶", "Annulla le modifiche", async () => { const c = await choiceDialog("Annulla modifiche", `Annullare le modifiche a «${f.path}»? L'operazione non si può ripristinare.`, ["Annulla modifiche", "Annulla"]); if (c === 0) { await act(() => call("discard", { paths: [f.path] })); await reloadOpenTabs(); } }), btn("+", "Aggiungi allo stage", () => act(() => call("stage", { paths: [f.path] })))])));
}
function draw() {
  if (!el) return; const keep = el.querySelector("textarea"); const sel = keep ? [keep.selectionStart, keep.selectionEnd] : null; clear(el);
  el.append(h("div", { class: "side-title", text: L.title }));
  if (!S.root) return el.append(h("div", { class: "ext-note", text: L.noFolder }));
  if (!G.gitOk) return el.append(h("div", { class: "ext-note", text: L.noGit }));
  if (!G.root) return el.append(h("div", { class: "ext-note", text: L.noRepo }), h("div", { class: "ext-actions" }, h("button", { text: L.init, on: { click: async () => { try { await api.invoke("git:call", { op: "init", dir: S.root }); } catch (e) { fail(e); } refresh(); } } })));
  const b = G.st.branch; const files = G.st.files;
  const tb = (t, title, fn, dis) => h("button", { class: "git-tb", text: t, title, disabled: G.busy || !!dis, on: { click: fn } });
  el.append(h("div", { class: "git-head" }, h("button", { class: "git-branch", title: "Cambia branch…", text: "⎇ " + (b.head === "(detached)" ? b.oid.slice(0, 7) + " (detached)" : b.head), on: { click: pickBranch } }),
    h("span", { class: "git-sync", text: (b.ahead ? `↑${b.ahead} ` : "") + (b.behind ? `↓${b.behind}` : "") }), h("span", { class: "spacer" }),
    tb("⟳", "Aggiorna", () => refresh()), tb("⤓", "Scarica (fetch)", () => act(() => call("fetch"), "Fetch")), tb("↓", "Pull (solo fast-forward)", () => act(() => call("pull"), (r) => "Pull: " + String(r).split("\n")[0])), tb("↑", "Push", () => act(() => call("push"), "Push"), false),
    tb("⋯", "Altro", async () => { const c = await choiceDialog("Git", "", ["Nuovo branch…", "Stash modifiche", "Ripristina stash", "Annulla"]); if (c === 0) newBranch(); else if (c === 1) act(() => call("stash"), "Stash"); else if (c === 2) act(() => call("stash", { pop: true }), "Stash pop"); })));
  const ta = h("textarea", { class: "git-msg", rows: 3, placeholder: L.msg, spellcheck: false }); ta.value = G.msg; ta.addEventListener("input", () => { G.msg = ta.value; });
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doCommit(); } });
  const am = h("input", { type: "checkbox" }); am.checked = G.amend; am.addEventListener("change", () => { G.amend = am.checked; });
  el.append(ta, h("div", { class: "git-commitbar" }, h("button", { class: "git-commit", text: L.commit, disabled: G.busy, on: { click: doCommit } }), h("label", { class: "git-amend" }, am, h("span", { text: L.amend }))));
  const staged = files.filter((f) => f.staged), ch = files.filter((f) => f.changed);
  const sec = (title, list, staged_, allFn, allTitle, allTxt) => h("div", { class: "git-sec" }, h("div", { class: "ext-sec git-sech" }, h("span", { text: title }), h("span", { class: "git-count", text: String(list.length) }), h("span", { class: "spacer" }), list.length ? h("button", { class: "git-act", title: allTitle, text: allTxt, on: { click: allFn } }) : null), ...list.map((f) => row(f, staged_)));
  if (G.err) el.append(h("div", { class: "ext-warn", text: G.err }));
  if (staged.length) el.append(sec(L.staged, staged, true, () => act(() => call("unstage", { paths: staged.map((f) => f.path) })), L.unstageAll, "−"));
  el.append(sec(L.changes, ch, false, () => act(() => call("stage", { paths: ch.map((f) => f.path) })), L.stageAll, "+"));
  if (!files.length) el.append(h("div", { class: "ext-note", text: L.clean }));
  el.append(h("div", { class: "ext-sec", text: L.history }), ...(G.log.length ? G.log.map((c) => h("div", { class: "git-commitrow", title: c.hash, on: { click: () => showCommit(c) } }, h("span", { class: "git-subj", text: c.subject }), c.refs ? h("span", { class: "git-refs", text: c.refs.replace(/HEAD -> /, "") }) : null, h("span", { class: "git-meta", text: `${c.short} · ${c.author} · ${c.when}` }))) : [h("div", { class: "ext-note", text: L.noCommits })]));
  const nta = el.querySelector("textarea"); if (nta && sel && keep) { try { nta.setSelectionRange(sel[0], sel[1]); } catch (e) { /* nessuna selezione */ } }
}
export function onShowGit() { refresh(); clearInterval(timer); timer = setInterval(() => { if (S.side === "git" && !document.hidden && !G.busy) refresh({ log: false }); }, 6000); }
export function onHideGit() { clearInterval(timer); timer = null; }
export function initGit(root) {
  el = root; draw();
  on("saved", () => refresh({ log: false }));
  window.addEventListener("focus", () => { if (S.root) refresh({ log: false }); });
  const R = (id, t, f, k) => registerCommand(id, t, f, k || "");
  R("git.open", "Controllo sorgenti: apri il pannello", () => S.fn.showSide("git"), "Ctrl+Shift+G");
  R("git.refresh", "Git: aggiorna", () => refresh()); R("git.commit", "Git: commit", async () => { await refresh({ log: false }); if (G.st) { S.fn.showSide("git"); const t = el.querySelector("textarea"); t && t.focus(); } });
  R("git.push", "Git: push", () => act(() => call("push"), "Push")); R("git.pull", "Git: pull", () => act(() => call("pull"), "Pull")); R("git.fetch", "Git: fetch", () => act(() => call("fetch"), "Fetch"));
  R("git.branch", "Git: cambia branch…", async () => { await refresh(); if (G.st) pickBranch(); }); R("git.newBranch", "Git: nuovo branch…", async () => { await refresh({ log: false }); if (G.st) newBranch(); });
  R("git.init", "Git: inizializza repository", async () => { if (!S.root) return; try { await api.invoke("git:call", { op: "init", dir: S.root }); } catch (e) { fail(e); } refresh(); });
  R("git.clone", "Git: clona repository…", async () => {
    const r = await formDialog({ title: "Clona repository Git…", okLabel: "Clona", fields: [{ key: "url", label: "URL del repository", value: "", hint: "https://github.com/utente/progetto.git", validate: (v) => (v.trim() ? null : "obbligatorio") }, { key: "i", type: "info", label: "Poi scegli la cartella in cui creare il progetto." }] });
    if (!r) return; const parent = await api.invoke("dlg:openFolder"); if (!parent) return;
    toast("Clonazione in corso…", "info", 3000);
    try { const dest = await api.invoke("git:call", { op: "clone", url: r.url.trim(), parent }); toast("Repository clonato: " + dest, "info"); S.fn.openFolder(dest); } catch (e) { fail(e); }
  });
  R("git.blame", "Git: chi ha modificato questa riga", blameLine); R("git.history", "Git: cronologia del file", fileHistory);
  R("git.stash", "Git: stash", () => act(() => call("stash"), "Stash")); R("git.stashPop", "Git: ripristina stash", () => act(() => call("stash", { pop: true }), "Stash pop"));
}
export const gitRefresh = () => refresh();
