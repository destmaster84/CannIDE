// Pannello Estensioni (stile VS Code): cerca su Open VSX, installa, aggiorna, disattiva, disinstalla, installa da .vsix.
// Si usano i contributi dichiarativi: temi colore e snippet. Il codice JavaScript delle estensioni non viene eseguito.
import { snippet } from "@codemirror/autocomplete";
import { extend } from "../../lib/i18n.js";
import { h, clear, toast, modal } from "./ui.js";
import { S, apiT as api, saveSettings } from "./state.js";

const EX = {};
const afterChange = () => setTimeout(() => import("./exthost.js").then((m) => m.reloadExtHost()).catch(() => {}), 300);
const T = (it, en) => { EX[it] = en; return it; };
const L = {
  title: T("ESTENSIONI", "EXTENSIONS"), search: T("Cerca estensioni su Open VSX…", "Search extensions on Open VSX…"), installed: T("INSTALLATE", "INSTALLED"), market: T("MARKETPLACE", "MARKETPLACE"),
  none: T("Nessuna estensione installata.", "No extensions installed."), noRes: T("Nessun risultato.", "No results."), install: T("Installa", "Install"), update: T("Aggiorna", "Update"),
  uninstall: T("Disinstalla", "Uninstall"), disable: T("Disattiva", "Disable"), enable: T("Attiva", "Enable"), fromVsix: T("Installa da VSIX…", "Install from VSIX…"),
  check: T("Controlla aggiornamenti", "Check for updates"), updateAll: T("Aggiorna tutte", "Update all"), useTheme: T("Usa il tema: ", "Use theme: "), defaultTheme: T("Tema predefinito", "Default theme"),
  note: T("Temi colore, snippet e codice delle estensioni (extension host: comandi, completamento, hover, definizione, formattazione, diagnostica, barra di stato, output) sono supportati. Webview, viste ad albero, debug adapter e client di language server NON lo sono.", "Color themes, snippets and extension code (extension host: commands, completion, hover, definition, formatting, diagnostics, status bar, output) are supported. Webviews, tree views, debug adapters and language-server clients are NOT."),
  codeOnly: T("contiene codice: API VS Code parziali", "contains code: partial VS Code API"), busy: T("Operazione in corso…", "Working…"), more: T("Mostra altri risultati", "Show more results"),
  upToDate: T("Tutte le estensioni sono aggiornate.", "All extensions are up to date."), offline: T("Impossibile contattare il registro: ", "Cannot reach the registry: "),
  isInst: T("installata", "installed"), vsixFilter: T("Estensioni VS Code", "VS Code extensions"),
};
T("Estensioni: apri il pannello", "Extensions: open the panel"); T("Estensioni: installa da VSIX…", "Extensions: install from VSIX…"); T("Estensioni: controlla aggiornamenti", "Extensions: check for updates");
T("Estensioni", "Extensions"); T("Installata {}", "Installed {}"); T("Aggiornata {} alla versione {}", "Updated {} to version {}"); T("Disinstallata {}", "Uninstalled {}"); T("{} aggiornamenti disponibili", "{} updates available");
T("Tema applicato: {}", "Theme applied: {}"); T("Tema predefinito ripristinato", "Default theme restored"); T("{} scaricamenti", "{} downloads");
extend(EX);

let root, listEl, resEl, searchEl, statusEl, installed = [], updates = {}, offset = 0, lastQ = "", busy = false;
const fmtN = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n));

export async function refreshSnippets() { try { S.snippets = await api.invoke("ext:snippets"); } catch (e) { S.snippets = []; } }

/** Carica il tema colore scelto (settings.colorTheme) e lo mette in S.extTheme; poi chiama apply. */
export async function loadExtTheme(apply) {
  S.extTheme = null;
  if (S.settings.colorTheme) { try { S.extTheme = await api.invoke("ext:theme", S.settings.colorTheme); } catch (e) { S.extTheme = null; } }
  if (apply) apply();
}

const run = async (_label, fn) => {
  if (busy) return; busy = true; statusEl.textContent = L.busy;
  try { return await fn(); } catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ""), "error", 7000); }
  finally { busy = false; statusEl.textContent = ""; }
};

const card = (e, { isInstalled }) => {
  const up = updates[e.id];
  const iconSrc = e.icon ? (isInstalled ? "file:///" + String(e.icon).replace(/\\/g, "/").replace(/^\//, "") : e.icon) : null;
  const btns = [];
  if (isInstalled) {
    if (up) btns.push(h("button", { class: "primary", on: { click: () => doInstall(e.id, true) } }, L.update, " → " + up.to));
    btns.push(h("button", { text: e.disabled ? L.enable : L.disable, on: { click: () => setDisabled(e.id, !e.disabled) } }), h("button", { text: L.uninstall, on: { click: () => doUninstall(e) } }));
  } else if (installed.some((i) => i.id === e.id)) btns.push(h("span", { class: "ext-tag" }, "✔ ", h("span", { text: L.isInst })));
  else btns.push(h("button", { class: "primary", text: L.install, on: { click: () => doInstall(e.id) } }));
  const themes = isInstalled && !e.disabled ? e.themes.map((t) => h("button", { class: "ext-theme" + (S.settings.colorTheme === e.id + "::" + t.label ? " on" : ""), on: { click: () => useTheme(e.id + "::" + t.label) } }, h("span", { text: L.useTheme }), h("span", { text: t.label, "data-notr": "" }))) : [];
  return h("div", { class: "ext-card" + (e.disabled ? " off" : "") },
    iconSrc ? h("img", { class: "ext-icon", src: iconSrc, alt: "" }) : h("div", { class: "ext-icon ph", text: (e.displayName || "?")[0].toUpperCase(), "data-notr": "" }),
    h("div", { class: "ext-main" },
      h("div", { class: "ext-name" }, h("b", { text: e.displayName, "data-notr": "" }), h("span", { class: "ext-ver", text: " " + e.version, "data-notr": "" })),
      h("div", { class: "ext-pub", text: e.publisher, "data-notr": "" }),
      h("div", { class: "ext-desc", text: e.description, "data-notr": "" }),
      e.downloads ? h("div", { class: "ext-meta", "data-notr": "", text: fmtN(e.downloads) + " ↓" }) : null,
      isInstalled && e.hasCode ? h("div", { class: "ext-warn" }, "⚠ ", h("span", { text: L.codeOnly })) : null,
      h("div", { class: "ext-btns" }, ...btns), ...themes));
};

function drawInstalled() {
  clear(listEl);
  if (!installed.length) { listEl.append(h("div", { class: "ext-empty", text: L.none })); return; }
  for (const e of installed) listEl.append(card(e, { isInstalled: true }));
}
async function loadInstalled() { try { installed = await api.invoke("ext:list"); } catch (e) { installed = []; } drawInstalled(); }

async function doSearch(more = false) {
  await run("search", async () => {
    if (!more) { lastQ = searchEl.value.trim(); offset = 0; clear(resEl); }
    let r;
    try { r = await api.invoke("ext:search", { q: lastQ, offset }); } catch (e) { resEl.append(h("div", { class: "ext-empty", text: L.offline + String(e.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, "") })); return; }
    for (const m of resEl.querySelectorAll(".ext-more")) m.remove();
    if (!r.items.length && !more) resEl.append(h("div", { class: "ext-empty", text: L.noRes }));
    for (const it of r.items) resEl.append(card(it, { isInstalled: false }));
    offset += r.items.length;
    if (offset < r.total) resEl.append(h("button", { class: "ext-more", text: L.more, on: { click: () => doSearch(true) } }));
  });
}
async function doInstall(id, isUpdate) {
  await run("install", async () => {
    const e = await api.invoke("ext:install", id); afterChange();
    toast(isUpdate ? `Aggiornata ${e.id} alla versione ${e.version}` : `Installata ${e.id}`, "info");
    delete updates[id]; await loadInstalled(); await refreshSnippets(); redrawResults();
    if (S.settings.colorTheme && S.settings.colorTheme.startsWith(id + "::")) await loadExtTheme(S.fn.applyPrefs);
  });
}
// dopo un'installazione i pulsanti dei risultati cambiano ("Installa" -> "installata"): si rifa' la ricerca corrente
async function redrawResults() { if (!resEl.children.length) return; try { const r = await api.invoke("ext:search", { q: lastQ, offset: 0 }); clear(resEl); for (const it of r.items) resEl.append(card(it, { isInstalled: false })); offset = r.items.length; } catch (e) { /* offline: lascia com'e' */ } }
async function doUninstall(e) {
  await run("uninstall", async () => {
    await api.invoke("ext:uninstall", e.id); afterChange();
    if (S.settings.colorTheme && S.settings.colorTheme.startsWith(e.id + "::")) { await saveSettings({ colorTheme: "" }); await loadExtTheme(S.fn.applyPrefs); }
    toast(`Disinstallata ${e.id}`, "info"); await loadInstalled(); await refreshSnippets(); redrawResults();
  });
}
async function setDisabled(id, disabled) {
  await run("toggle", async () => {
    await api.invoke("ext:setDisabled", { id, disabled }); afterChange(); S.settings.extDisabled = disabled ? [...new Set([...(S.settings.extDisabled || []), id])] : (S.settings.extDisabled || []).filter((x) => x !== id);
    if (disabled && (S.settings.colorTheme || "").startsWith(id + "::")) { await saveSettings({ colorTheme: "" }); await loadExtTheme(S.fn.applyPrefs); }
    await loadInstalled(); await refreshSnippets();
  });
}
export async function useTheme(themeId) {
  await saveSettings({ colorTheme: themeId || "" });
  await loadExtTheme(S.fn.applyPrefs);
  toast(themeId ? `Tema applicato: ${themeId.split("::")[1]}` : "Tema predefinito ripristinato", "info", 2000);
  drawInstalled();
}
export async function installFromVsix() {
  const files = await api.invoke("dlg:pickFile", { filters: [{ name: L.vsixFilter, extensions: ["vsix"] }] });
  const f = Array.isArray(files) ? files[0] : files;
  if (!f) return;
  await run("vsix", async () => { const e = await api.invoke("ext:installFile", { file: f }); afterChange(); toast(`Installata ${e.id}`, "info"); await loadInstalled(); await refreshSnippets(); });
}
export async function checkUpdates(quiet) {
  await run("updates", async () => {
    const r = await api.invoke("ext:updates");
    updates = {}; for (const u of r.updates) updates[u.id] = u;
    drawInstalled();
    if (r.updates.length) toast(`${r.updates.length} aggiornamenti disponibili`, "info");
    else if (!quiet) toast(r.errors.length ? L.offline + r.errors[0] : L.upToDate, r.errors.length ? "error" : "info");
    updateBadge();
  });
}
async function updateAll() { for (const id of Object.keys(updates)) await doInstall(id, true); }
function updateBadge() { const b = document.querySelector('.act[data-side="extensions"]'); if (b) b.dataset.badge = Object.keys(updates).length || ""; }

export function initExtensions(el) {
  searchEl = h("input", { type: "search", class: "ext-search", placeholder: L.search, spellcheck: false });
  searchEl.addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });
  statusEl = h("div", { class: "ext-status" });
  listEl = h("div", { class: "ext-list" }); resEl = h("div", { class: "ext-list" });
  root = el;
  el.append(
    h("div", { class: "side-title", text: L.title }), searchEl, statusEl,
    h("div", { class: "ext-actions" }, h("button", { text: L.fromVsix, on: { click: installFromVsix } }), h("button", { text: L.check, on: { click: () => checkUpdates(false) } }), h("button", { text: L.updateAll, on: { click: updateAll } }), h("button", { text: L.defaultTheme, on: { click: () => useTheme("") } })),
    h("div", { class: "ext-note", text: L.note }),
    h("div", { class: "ext-sec", text: L.installed }), listEl, h("div", { class: "ext-sec", text: L.market }), resEl);
  loadInstalled();
}
let loaded = false;
/** Chiamata quando il pannello diventa visibile: la prima volta carica i risultati del marketplace. */
export function onShowExtensions() { if (!loaded) { loaded = true; doSearch(); } }

// ---- snippet: espansione con Tab ----
const EXT_LANG = { c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", py: "python", js: "javascript", mjs: "javascript", ts: "typescript", json: "json", md: "markdown", sh: "shellscript", rs: "rust", go: "go", java: "java", v: "verilog", sv: "systemverilog", vhd: "vhdl", vhdl: "vhdl", cmake: "cmake", tcl: "tcl", html: "html", css: "css", xml: "xml", yml: "yaml", yaml: "yaml" };
export function expandSnippet(view, tab) {
  if (!S.snippets || !S.snippets.length || !tab) return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head), before = line.text.slice(0, sel.head - line.from), m = /[\w.$@#-]+$/.exec(before);
  if (!m) return false;
  const lang = EXT_LANG[(String(tab.path || tab.title || "").split(".").pop() || "").toLowerCase()];
  const sn = S.snippets.find((s) => s.prefix === m[0] && (!s.language || s.language === "plaintext" || s.language === lang));
  if (!sn) return false;
  snippet(sn.body)(view, { label: sn.name }, sel.head - m[0].length, sel.head);
  return true;
}
