// Yocto (solo Linux): layer, ricette, editor immagine (local.conf), bblayers.conf, esecuzione bitbake e vista dei task.
import { h, clear, toast, promptDialog, formDialog, choiceDialog } from "./ui.js";
import { S, api, on, emit, registerCommand, runCommand, saveSettings } from "./state.js";
import { showPanel, trackExternal, taskText, setProblems } from "./panels.js";
import { basename, dirname, joinPath, relPath } from "./util.mjs";
import { graphModal } from "./graph.js";

export const Y = { info: null, recipes: [], catalog: null, bb: null, filter: "", cap: null };
let side, bbBody;

/** Capacita' di bitbake (linux nativo, WSL su Windows, altrimenti sola lettura). */
async function capabilities(refresh = false) {
  if (Y.cap && !refresh) return Y.cap;
  const c = await api.invoke("yo:capabilities", { refresh });
  Y.cap = c && !c.error ? c : { canRun: false, mode: "none", reason: "capacita' non rilevate" };
  return Y.cap;
}

// ============ dati ============
export async function refreshYocto(refresh = true) {
  if (!S.root) return;
  await capabilities();
  const info = await api.invoke("yo:info", { root: S.root, refresh });
  Y.info = info && !info.error ? info : { buildDir: null, layers: [], warnings: [info && info.error ? info.error : "errore"] };
  if (Y.info.buildDir) {
    const [r, c] = await Promise.all([api.invoke("yo:recipes"), api.invoke("yo:catalog")]);
    Y.recipes = Array.isArray(r) ? r : []; Y.catalog = c && !c.error ? c : null;
  } else { Y.recipes = []; Y.catalog = null; }
  drawSide();
}
const needBuild = () => { if (!Y.info || !Y.info.buildDir) { toast("Nessuna cartella di build Yocto trovata nel progetto (cerco conf/local.conf)", "warn"); return false; } return true; };

// ============ bitbake ============
export async function runBitbake(args) {
  if (!needBuild()) return;
  const cap = await capabilities();
  if (!cap.canRun) return toast(cap.reason, "warn", 9000);
  if (!Y.info.init) return toast("oe-init-build-env non trovato: imposta la cartella di poky (Yocto → Imposta cartella poky)", "error", 7000);
  await S.fn.saveAll();
  trackExternal("bitbake", `bitbake ${args}`);
  showPanel("bitbake");
  const r = await api.invoke("yo:run", { args });
  if (r && r.error) toast("Bitbake: " + r.error, "error");
}
const stopBitbake = () => api.invoke("yo:stop");

function drawBb(s) {
  if (!bbBody) return;
  clear(bbBody);
  if (!s) return bbBody.append(h("div", { class: "empty-panel", text: "Nessuna build bitbake: usa il pannello Yocto per avviarla" }));
  const pct = s.total ? Math.round((100 * s.n) / s.total) : 0;
  const state = s.running ? "in esecuzione" : s.code === 0 ? "completata" : `terminata con errori (codice ${s.code})`;
  bbBody.append(h("div", { class: "bb-head" }, h("span", { class: "bb-cmd mono", text: "bitbake " + s.label }), h("span", { class: "bb-state " + (s.running ? "run" : s.code === 0 ? "ok" : "bad"), text: state }),
    h("div", { class: "bb-bar" }, h("div", { class: "bb-fill", style: { width: pct + "%" } })), h("span", { class: "bb-n", text: s.total ? `${s.n}/${s.total} (${pct}%)` : "…" }),
    h("span", { class: "bb-cnt", text: `${s.errors} errori · ${s.warnings} avvisi` }), s.running ? h("button", { class: "mini", text: "■ Interrompi", on: { click: stopBitbake } }) : null));
  const icons = { running: "⏳", failed: "✖", done: "✔", stopped: "■" };
  const rows = s.tasks.map((t) => h("div", { class: "bb-row " + t.status }, h("span", { class: "bb-ic", text: icons[t.status] || "·" }), h("span", { class: "bb-rn", text: t.recipe }), h("span", { class: "bb-tk mono", text: t.task + (t.setscene ? " (sstate)" : "") }), h("span", { class: "bb-st", text: t.status })));
  bbBody.append(h("div", { class: "bb-list" }, ...(rows.length ? rows : [h("div", { class: "empty-panel", text: "In attesa dei primi task…" })])));
  if (s.summary) bbBody.append(h("div", { class: "form-info", text: s.summary }));
}
async function onBbExit() {
  const text = taskText("bitbake");
  const list = await api.invoke("analysis:parse", { tool: "compiler", text, root: S.root, bases: [Y.info && Y.info.buildDir, S.root].filter(Boolean) });
  setProblems("bitbake", Array.isArray(list) ? list : []);
  if (S.fn.refreshExplorer) S.fn.refreshExplorer();
}

// ============ barra laterale ============
const ROW = (label, sub, onClick, extra) => h("div", { class: "frame-row", on: { click: onClick } }, h("span", { class: "fn", text: label }), h("span", { class: "fl", text: sub || "" }), extra || null);

function drawSide() {
  if (!side) return;
  clear(side);
  const I = Y.info;
  side.append(h("div", { class: "side-title", text: "YOCTO PROJECT" }));
  if (!I || !I.buildDir) {
    side.append(h("div", { class: "side-group" }, h("div", { class: "form-info", text: S.root ? "Nessuna cartella di build trovata. Apri la cartella che contiene la build (con conf/local.conf) o il progetto poky." : "Apri una cartella di progetto." }), h("div", { class: "btnrow" }, h("button", { text: "Aggiorna", on: { click: () => refreshYocto(true) } }))));
    return;
  }
  const img = (S.settings.yoImage || (Y.catalog && Y.catalog.images[0]) || "");
  const cap = Y.cap || { canRun: false, mode: "none", reason: "" };
  const roNote = cap.canRun ? null : h("div", { class: "warn-box", text: "Sola lettura: " + cap.reason });
  const sel = h("select", { class: "tb-sel", disabled: !cap.canRun, on: { change: (e) => saveSettings({ yoImage: e.target.value }) } }, ...(Y.catalog ? Y.catalog.images : []).map((i) => h("option", { value: i, text: i, selected: i === img })));
  const custom = h("input", { placeholder: cap.canRun ? "bitbake ... (es. -c cleansstate busybox)" : "bitbake non disponibile su questo sistema", spellcheck: false, disabled: !cap.canRun, on: { keydown: (e) => { if (e.key === "Enter" && e.target.value.trim()) runBitbake(e.target.value.trim()); } } });
  side.append(
    h("div", { class: "side-group" }, h("div", { class: "form-info", text: `Build: ${relPath(S.root, I.buildDir) || "."}\n${I.init ? "poky: " + relPath(S.root, I.init) : "⚠ oe-init-build-env non trovato"}` }),
      roNote,
      h("div", { class: "side-sub", text: "COMPILA" }), sel,
      h("div", { class: "btnrow" }, h("button", { class: "primary", text: "▶ Build immagine", disabled: !cap.canRun, on: { click: () => img ? runBitbake(img) : toast("Nessuna immagine disponibile", "warn") } }), h("button", { text: "■ Stop", disabled: !cap.canRun, on: { click: stopBitbake } })), custom,
      h("div", { class: "btnrow" }, h("button", { text: "Editor immagine (local.conf)", on: { click: () => runCommand("yocto.openLocalConf") } }), h("button", { text: "Imposta cartella poky…", on: { click: () => runCommand("yocto.setRoot") } }), h("button", { text: "Aggiorna", on: { click: () => refreshYocto(true) } }))),
    h("details", { open: true }, h("summary", { text: `LAYER (${I.layers.length})` }), h("div", { class: "sec-body" },
      ...I.layers.map((l) => ROW(l.collection || basename(l.raw), l.missing ? "non trovato" : `${l.recipes} ricette`, () => runCommand("yocto.openBblayers"))),
      ...I.warnings.map((w) => h("div", { class: "form-info warn-line", text: "⚠ " + w })),
      h("div", { class: "btnrow", style: { padding: "4px 12px" } }, h("button", { text: "Editor bblayers.conf", on: { click: () => runCommand("yocto.openBblayers") } })))),
    recipesSection());
}

function recipesSection() {
  const q = (Y.filter || "").toLowerCase();
  const list = h("div", { class: "sec-body" });
  const matches = Y.recipes.filter((r) => !q || r.name.toLowerCase().includes(q)).slice(0, 150);
  for (const r of matches) list.append(ROW(r.name + (r.version ? "_" + r.version : ""), r.append ? "append · " + r.layer : r.layer, () => S.fn.openRecipe(r.file), h("span", { class: "x", text: "▶", title: `bitbake ${r.name}`, on: { click: (e) => { e.stopPropagation(); runBitbake(r.name); } } })));
  if (!matches.length) list.append(h("div", { class: "empty-panel", text: "Nessuna ricetta" }));
  const filter = h("input", { class: "filter", placeholder: `Cerca tra ${Y.recipes.length} ricette…`, value: Y.filter, on: { input: (e) => { Y.filter = e.target.value; const pos = e.target.selectionStart; drawSide(); const i = side.querySelector(".filter"); if (i) { i.focus(); i.setSelectionRange(pos, pos); } } } });
  return h("details", { open: true }, h("summary", { text: "RICETTE" }), filter, list, h("div", { class: "btnrow", style: { padding: "4px 12px" } }, h("button", { text: "Nuova ricetta…", on: { click: () => runCommand("yocto.newRecipe") } }), h("button", { text: "Nuovo bbappend…", on: { click: () => runCommand("yocto.newBbappend") } })));
}

// ============ editor ricetta ============
const rf = { host: null, ctx: null };
const wordsOf = (s) => s.split(/\s+/).filter(Boolean);
export async function renderRecipeForm(host, ctx) { rf.host = host; rf.ctx = ctx; await reloadRecipe(); }
export async function reloadRecipe() {
  const { host, ctx } = rf; if (!host) return;
  const m = await api.invoke("yo:recipe:parse", { text: ctx.getText() });
  clear(host);
  if (m.error) return host.append(h("div", { class: "view-pad" }, h("div", { class: "warn-box", text: m.error })));
  const op = async (o) => { const r = await api.invoke("yo:recipe:op", { text: ctx.getText(), ...o }); if (r.error) return toast(r.error, "error"); ctx.setText(r.text); reloadRecipe(); };
  const recipeName = basename(ctx.path).replace(/\.(bb|bbappend)$/, "").split("_")[0];
  const vars = m.vars.map((v, i) => { const ta = h("textarea", { class: "mono", rows: Math.min(Math.max(v.words.length, 1), 8), value: v.words.join("\n"), title: "una voce per riga", on: { change: (e) => op({ op: "setVar", idx: i, words: wordsOf(e.target.value) }) } }); return h("div", { class: "rv-box" }, h("div", { class: "row" }, h("b", { class: "mono", text: v.name }), h("span", { class: "form-info", text: v.op }), h("div", { class: "spacer" }), h("button", { class: "d", text: "✕", title: "Elimina variabile", on: { click: () => op({ op: "delVar", idx: i }) } })), ta); });
  const nn = h("input", { class: "k mono", placeholder: "NOME (es. DEPENDS)" }), no = h("select", {}, ...["=", "+=", ":append", "?=", ":="].map((x) => h("option", { value: x, text: x }))), nv = h("input", { class: "mono", placeholder: "valori separati da spazio" });
  const inh = h("input", { class: "mono", value: m.inherits.join(" "), placeholder: "cmake systemd", on: { change: (e) => op({ op: "setInherit", names: wordsOf(e.target.value) }) } });
  host.append(h("div", { class: "view-pad" }, h("div", { class: "row" }, h("h2", { text: basename(ctx.path) }), h("button", { class: "mini", text: "Grafo dipendenze", title: "DEPENDS, RDEPENDS, inherit e include", on: { click: async () => { const g = await api.invoke("yocto:recipeGraph", { path: ctx.path }); if (g.error) return toast(g.error, "error"); await graphModal("Ricetta " + basename(ctx.path) + ": dipendenze", g); } } })), m.includes.length ? h("div", { class: "form-info mono", text: m.includes.join("   ") }) : null,
    h("h3", { text: "Variabili" }), ...vars,
    h("h3", { text: "Aggiungi variabile" }), h("div", { class: "row" }, nn, no, nv, h("button", { text: "Aggiungi", on: { click: () => { if (nn.value.trim()) op({ op: "addVar", name: nn.value.trim(), opr: no.value, words: wordsOf(nv.value) }); } } })),
    h("h3", { text: "inherit" }), h("div", { class: "row" }, inh),
    h("h3", { text: "Task e funzioni" }), ...(m.functions.length ? m.functions.map((f) => h("div", { class: "row" }, h("span", { class: "mono", text: f.name + (f.python ? " (python)" : "") }), /^do_\w+$/.test(f.name) ? h("button", { text: "Esegui task", disabled: !(Y.cap && Y.cap.canRun), on: { click: () => runBitbake(`-c ${f.name.replace(/^do_/, "")} ${recipeName}`) } }) : null)) : [h("div", { class: "form-info", text: "Nessuna funzione definita" })]),
    h("div", { class: "btnrow" }, h("button", { class: "primary", text: `▶ Build ${recipeName}`, disabled: !(Y.cap && Y.cap.canRun), on: { click: () => runBitbake(recipeName) } }), h("button", { text: "cleansstate", disabled: !(Y.cap && Y.cap.canRun), on: { click: () => runBitbake(`-c cleansstate ${recipeName}`) } }), h("button", { text: "devshell… (terminale)", on: { click: () => toast("Esegui «bitbake -c devshell " + recipeName + "» in un terminale esterno", "info") } }))));
}

// ============ editor immagine (local.conf) ============
const FEATURES = ["ssh-server-openssh", "ssh-server-dropbear", "debug-tweaks", "package-management", "tools-debug", "tools-sdk", "dev-pkgs", "tools-profile", "splash"];
const imf = { host: null, ctx: null, search: "" };
export async function renderImageForm(host, ctx) { imf.host = host; imf.ctx = ctx; if (!Y.catalog) await refreshYocto(false); await reloadImage(); }
export async function reloadImage() {
  const { host, ctx } = imf; if (!host) return;
  const s = await api.invoke("yo:image:parse", { text: ctx.getText() });
  if (s.error) return;
  const cat = Y.catalog || { machines: [], distros: [], images: [], recipes: [] };
  const apply = async (patch) => { const next = { ...s, ...patch }; const r = await api.invoke("yo:image:apply", { text: ctx.getText(), settings: next }); if (r.error) return toast(r.error, "error"); ctx.setText(r.text); reloadImage(); };
  const field = (label, value, list, key, ph) => { const id = "dl-" + key; return h("label", {}, h("span", { text: label }), h("input", { class: "mono", value, list: id, placeholder: ph || "", spellcheck: false, on: { change: (e) => apply({ [key]: e.target.value.trim() }) } }), h("datalist", { id }, ...list.map((x) => h("option", { value: x })))); };
  const imgSel = h("label", {}, h("span", { text: "Ricetta immagine" }), h("select", { on: { change: (e) => apply({ image: e.target.value }) } }, ...[...new Set(["", ...cat.images, s.image])].map((i) => h("option", { value: i, text: i || "(nessuna)", selected: i === s.image }))));
  const search = h("input", { class: "filter", placeholder: "Cerca ricetta da aggiungere all'immagine…", value: imf.search, on: { input: (e) => { imf.search = e.target.value; const p = e.target.selectionStart; reloadImage().then(() => { const i = host.querySelector(".filter"); if (i) { i.focus(); i.setSelectionRange(p, p); } }); } } });
  const q = imf.search.trim().toLowerCase();
  const results = q ? cat.recipes.filter((n) => n.toLowerCase().includes(q) && !s.install.includes(n)).slice(0, 40).map((n) => h("span", { class: "chip res", text: n, on: { click: () => apply({ install: [...s.install, n] }) } })) : [];
  clear(host);
  host.append(h("div", { class: "view-pad" }, h("h2", { text: "Immagine (local.conf)" }), h("div", { class: "form-info", text: "Le impostazioni sono scritte in un blocco gestito da CannIDE dentro local.conf; il resto del file non viene toccato." }),
    h("div", { class: "form" }, imgSel, field("Machine", s.machine, cat.machines, "machine", "es. zcu102-zynqmp"), field("Distro", s.distro, cat.distros, "distro", "es. poky"),
      h("label", {}, h("span", { text: "Formati (IMAGE_FSTYPES)" }), h("input", { class: "mono", value: s.fstypes.join(" "), placeholder: "wic tar.gz", on: { change: (e) => apply({ fstypes: wordsOf(e.target.value) }) } }))),
    h("h3", { text: "Funzionalità (EXTRA_IMAGE_FEATURES)" }), h("div", { class: "feat" }, ...FEATURES.map((f) => h("label", { class: "chk" }, h("input", { type: "checkbox", checked: s.features.includes(f), on: { change: (e) => apply({ features: e.target.checked ? [...s.features, f] : s.features.filter((x) => x !== f) }) } }), h("span", { text: f })))),
    h("h3", { text: "Pacchetti aggiunti (IMAGE_INSTALL)" }), search, h("div", { class: "chips" }, ...results), h("div", { class: "chips" }, ...s.install.map((p) => h("span", { class: "chip", title: "Rimuovi", text: p + " ✕", on: { click: () => apply({ install: s.install.filter((x) => x !== p) }) } }))),
    h("div", { class: "btnrow" }, h("button", { class: "primary", text: s.image ? `▶ Build ${s.image}` : "▶ Build", disabled: !(Y.cap && Y.cap.canRun), on: { click: () => (s.image ? runBitbake(s.image) : toast("Scegli prima una ricetta immagine", "warn")) } }))));
}

// ============ editor bblayers.conf ============
const bf = { host: null, ctx: null };
export async function renderBblForm(host, ctx) { bf.host = host; bf.ctx = ctx; if (!Y.info) await refreshYocto(false); await reloadBbl(); }
export async function reloadBbl() {
  const { host, ctx } = bf; if (!host) return;
  const r = await api.invoke("yo:bbl:parse", { text: ctx.getText() });
  clear(host);
  if (r.error) return host.append(h("div", { class: "view-pad" }, h("div", { class: "warn-box", text: r.error })));
  const op = async (o) => { const x = await api.invoke("yo:bbl:op", { text: ctx.getText(), ...o }); if (x.error) return toast(x.error, "error"); ctx.setText(x.text); reloadBbl(); refreshYocto(true); };
  const add = async () => {
    const dir = await api.invoke("dlg:openFolder");
    if (!dir) return;
    const st = await api.invoke("fs:stat", joinPath(dir, "conf", "layer.conf"));
    if (!st || st.error) return toast("Non è un layer: manca conf/layer.conf", "error");
    op({ op: "add", path: dir });
  };
  host.append(h("div", { class: "view-pad" }, h("h2", { text: "Layer (bblayers.conf)" }), h("div", { class: "form-info", text: "L'ordine conta: i layer successivi possono sovrascrivere i precedenti." }),
    h("div", { class: "btnrow" }, h("button", { class: "primary", text: "Aggiungi layer…", on: { click: add } })),
    ...r.warnings.map((w) => h("div", { class: "warn-box", text: "⚠ " + w })),
    ...r.layers.map((l) => h("div", { class: "layer-row" + (l.missing ? " bad" : "") }, h("div", { class: "lp" }, h("div", { class: "lc", text: l.collection || "(layer non trovato)" }), h("div", { class: "ls", text: l.raw + (l.series.length ? "   [" + l.series.join(", ") + "]" : "") + (l.recipes ? `   ${l.recipes} ricette` : "") })),
      h("button", { text: "↑", on: { click: () => op({ op: "move", path: l.raw, dir: -1 }) } }), h("button", { text: "↓", on: { click: () => op({ op: "move", path: l.raw, dir: 1 }) } }), h("button", { class: "d", text: "Rimuovi", on: { click: () => op({ op: "remove", path: l.raw }) } })))));
}

// ============ comandi ============
export function initYocto({ sideEl }) {
  side = sideEl;
  bbBody = document.getElementById("bb-body");
  drawBb(null);
  capabilities().then((cap) => { const n = document.getElementById("bb-note"); if (n) n.textContent = cap.canRun ? (cap.mode === "wsl" ? `bitbake tramite WSL${cap.distro ? " (" + cap.distro + ")" : ""}` : "bitbake nativo (Linux)") : cap.reason; });
  api.on("yo:update", (s) => { Y.bb = s; drawBb(s); emit("task", { id: "bitbake", title: "bitbake " + s.label, running: s.running }); });
  api.on("proc:exit", (e) => { if (e.id === "bitbake") onBbExit(); });
  const newRecipe = async () => {
    if (!needBuild()) return;
    const layers = Y.info.layers.filter((l) => !l.missing);
    const r = await formDialog({ title: "Nuova ricetta", width: 560, okLabel: "Crea", fields: [
      { key: "layer", label: "Layer", type: "select", options: layers.map((l) => ({ value: l.path, label: `${l.collection} — ${relPath(S.root, l.path)}` })) },
      { key: "name", label: "Nome", validate: (v) => (/^[A-Za-z0-9][A-Za-z0-9_.+-]*$/.test(v) ? null : "nome non valido") }, { key: "version", label: "Versione", value: "1.0", validate: (v) => (/^[A-Za-z0-9.+-]*$/.test(v) ? null : "non valida") },
      { key: "category", label: "Categoria (cartella recipes-…)", value: "apps", validate: (v) => (/^[A-Za-z0-9][A-Za-z0-9_.+-]*$/.test(v) ? null : "non valida") },
      { key: "license", label: "Licenza", type: "select", options: ["MIT", "Apache-2.0", "GPL-2.0-only", "CLOSED"] }, { key: "srcUri", label: "SRC_URI (opzionale)", hint: "es. file://hello.c", validate: (v) => (!v || /^[A-Za-z0-9_.+\-:@%\/;=?&]+$/.test(v) ? null : "caratteri non validi") }] });
    if (!r) return;
    const res = await api.invoke("yo:newrecipe", r);
    if (res.error) return toast(res.error, "error");
    toast("Ricetta creata. Controlla i checksum di licenza prima della build.", "info");
    await refreshYocto(true); S.fn.openRecipe(res.file);
  };
  const newBbappend = async () => {
    if (!needBuild()) return;
    const names = [...new Set(Y.recipes.filter((r) => !r.append).map((r) => r.name))].sort();
    const r = await formDialog({ title: "Nuovo bbappend", fields: [{ key: "name", label: "Ricetta da estendere", hint: "nome esatto", validate: (v) => (names.includes(v) ? null : "ricetta sconosciuta") }, { key: "layer", label: "Layer di destinazione", type: "select", options: Y.info.layers.filter((l) => !l.missing).map((l) => ({ value: l.path, label: l.collection })) }], okLabel: "Crea / apri" });
    if (!r) return;
    const res = await api.invoke("yo:newbbappend", r);
    if (res.error) return toast(res.error, "error");
    await refreshYocto(true); S.fn.openRecipe(res.file);
  };
  registerCommand("yocto.refresh", "Yocto: aggiorna layer e ricette", () => refreshYocto(true));
  registerCommand("yocto.buildImage", "Yocto: build dell'immagine selezionata", () => { const img = S.settings.yoImage || (Y.catalog && Y.catalog.images[0]); if (img) runBitbake(img); else toast("Nessuna immagine disponibile", "warn"); });
  registerCommand("yocto.build", "Yocto: bitbake (comando personalizzato)…", async () => { const a = await promptDialog("bitbake", "Argomenti", S.settings.yoImage || ""); if (a && a.trim()) runBitbake(a.trim()); });
  registerCommand("yocto.stop", "Yocto: interrompi bitbake", stopBitbake);
  registerCommand("yocto.newRecipe", "Yocto: nuova ricetta…", newRecipe);
  registerCommand("yocto.newBbappend", "Yocto: nuovo bbappend…", newBbappend);
  registerCommand("yocto.openLocalConf", "Yocto: editor immagine (local.conf)", () => { if (needBuild()) S.fn.openForm(joinPath(Y.info.buildDir, "conf", "local.conf")); });
  registerCommand("yocto.openBblayers", "Yocto: editor layer (bblayers.conf)", () => { if (needBuild()) S.fn.openForm(joinPath(Y.info.buildDir, "conf", "bblayers.conf")); });
  registerCommand("yocto.setRoot", "Yocto: imposta la cartella di poky (oe-init-build-env)…", async () => { const d = await api.invoke("dlg:openFolder"); if (d) { await saveSettings({ yoctoRoot: d }); refreshYocto(true); } });
}
