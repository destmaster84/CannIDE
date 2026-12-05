// Preferenze: finestra con tutte le impostazioni (lingua, editor, colori, file, debug). Ogni modifica si applica subito.
// Le etichette sono in italiano (testo sorgente) con la traduzione inglese accanto: T(italiano, inglese).
import { extend } from "../../lib/i18n.js";
import { h, modal, toast } from "./ui.js";
import { S, api, saveSettings, registerCommand, runCommand } from "./state.js";
import { changeLanguage, languages, getLang } from "./i18n.js";
import { D } from "./debug.js";

const EX = {};
const T = (it, en) => { EX[it] = en; return it; };

export const DEFAULT_MONO = '"Cascadia Code", "JetBrains Mono", Consolas, "DejaVu Sans Mono", Menlo, monospace';
export const DEFAULTS = {
  theme: "dark", fontSize: 14, fontFamily: "", lineHeight: 1.5, tabSize: 4, insertSpaces: true, wordWrap: false, minimap: false, showWhitespace: false,
  startup: "session", showWelcome: true, showSplash: true, extHostEnabled: true, lineNumbers: true, foldGutter: true, activeLine: true, bracketMatching: true, closeBrackets: true, selectionMatches: true, cursorStyle: "line", cursorBlink: 1200,
  autoSave: "off", autoSaveDelay: 1000, trimTrailingWhitespace: false, insertFinalNewline: false, inlineValues: true, liveMs: 250, liveHalt: false,
};
export const pref = (k) => (S.settings[k] === undefined ? DEFAULTS[k] : S.settings[k]);

// colori personalizzabili (variabili CSS); a = trasparenza applicata al colore scelto
const COLORS = [
  ["bg-editor", T("Sfondo dell'editor", "Editor background")], ["fg", T("Testo", "Text")], ["bg-gutter", T("Margine dei numeri di riga", "Line-number gutter")],
  ["bg-side", T("Barre laterali e pannelli", "Side bars and panels")], ["bg", T("Sfondo dell'applicazione", "Application background")], ["accent", T("Colore di risalto", "Accent")],
  ["caret", T("Cursore", "Caret")], ["selection", T("Selezione", "Selection"), 0.3], ["active-line", T("Riga corrente", "Current line"), 0.1], ["match", T("Occorrenze trovate", "Matches"), 0.35],
  ["tok-keyword", T("Sintassi: parole chiave", "Syntax: keywords")], ["tok-type", T("Sintassi: tipi", "Syntax: types")], ["tok-func", T("Sintassi: funzioni", "Syntax: functions")],
  ["tok-string", T("Sintassi: stringhe", "Syntax: strings")], ["tok-number", T("Sintassi: numeri", "Syntax: numbers")], ["tok-comment", T("Sintassi: commenti", "Syntax: comments")],
  ["tok-prop", T("Sintassi: proprietà", "Syntax: properties")], ["tok-var", T("Sintassi: variabili", "Syntax: variables")], ["tok-meta", T("Sintassi: preprocessore", "Syntax: preprocessor")],
  ["tok-punct", T("Sintassi: operatori", "Syntax: operators")], ["tok-error", T("Sintassi: errori", "Syntax: errors")],
];
const hex2rgba = (hx, a) => { const n = parseInt(hx.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const cssToHex = (c) => {
  c = String(c || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(c)) return "#" + [...c.slice(1)].map((x) => x + x).join("").toLowerCase();
  const m = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(c);
  return m ? "#" + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("") : "#000000";
};
const themeName = () => (S.extTheme ? S.extTheme.base : (S.settings.theme || "dark"));
const overrides = () => ((S.settings.colors || {})[themeName()]) || {};

/** Applica a caldo font, interlinea, cursore e colori personalizzati. */
export function applyAppearance() {
  const b = document.body, st = b.style, rs = document.documentElement.style;
  rs.setProperty("--editor-size", pref("fontSize") + "px");
  rs.setProperty("--editor-lh", String(pref("lineHeight")));
  const ff = String(pref("fontFamily") || "").trim().replace(/["\;{}]/g, "");
  if (ff) rs.setProperty("--mono", `"${ff}", ${DEFAULT_MONO}`); else rs.removeProperty("--mono");
  b.dataset.cursor = pref("cursorStyle");
  const ov = overrides(), xv = (S.extTheme && S.extTheme.vars) || {};
  for (const [k, , a] of COLORS) { if (!ov[k] && xv[k]) { st.setProperty("--" + k, a ? hex2rgba(xv[k], a) : xv[k]); continue; } if (ov[k]) st.setProperty("--" + k, a ? hex2rgba(ov[k], a) : ov[k]); else st.removeProperty("--" + k); }
}

const L = {
  title: T("Preferenze", "Preferences"), close: T("Chiudi", "Close"), search: T("Cerca nelle preferenze…", "Search preferences…"),
  reset: T("Ripristina predefiniti", "Restore defaults"), none: T("Nessuna preferenza corrisponde alla ricerca.", "No preference matches your search."),
  langHint: T("Il cambio lingua si applica subito, senza riavviare.", "The language changes immediately, no restart needed."),
  resetColors: T("Ripristina i colori del tema", "Restore theme colors"),
  colorsHint: T("I colori si salvano separatamente per il tema chiaro e per quello scuro.", "Colors are saved separately for the light and the dark theme."),
};
const cat = (id, it, en) => ({ id, label: T(it, en) });
const CATS = [cat("general", "Generali", "General"), cat("editor", "Editor di testo", "Text editor"), cat("colors", "Colori e tema", "Colors and theme"), cat("files", "File e salvataggio", "Files and saving"), cat("debug", "Debug", "Debug"), cat("tools", "Strumenti", "Tools")];
const sel = (a) => a.map(([value, label]) => ({ value, label }));
// type: select | number | bool | text ; cat: categoria
const DEFS = [
  { cat: "general", key: "language", type: "select", label: T("Lingua", "Language"), desc: T("Lingua dell'interfaccia. Per ora: inglese e italiano.", "Interface language. For now: English and Italian.") },
  { cat: "general", key: "startup", type: "select", label: T("All'avvio", "On startup"), options: sel([["session", T("Riapri l'ultimo progetto e i file aperti", "Reopen the last project and open files")], ["folder", T("Riapri solo l'ultimo progetto o cartella", "Reopen only the last project or folder")], ["none", T("Parti dalla pagina iniziale", "Start with the welcome page")]]), desc: T("Cosa caricare quando CannIDE si apre.", "What to load when CannIDE starts.") },
  { cat: "general", key: "showWelcome", type: "bool", label: T("Mostra la pagina iniziale quando nessun file è aperto", "Show the welcome page when no file is open"), desc: T("Mostra i progetti e i file recenti.", "Shows recent projects and files.") },
  { cat: "general", key: "showSplash", type: "bool", label: T("Mostra la schermata di avvio (splash)", "Show the startup splash screen"), desc: T("Si applica al prossimo avvio.", "Applies on next start.") },
  { cat: "general", key: "extHostEnabled", type: "bool", label: T("Esegui il codice delle estensioni (extension host)", "Run extension code (extension host)"), desc: T("Se disattivato restano attivi solo temi e snippet. Si applica al riavvio dell'extension host.", "When off, only themes and snippets work. Applies when the extension host restarts.") },
  { cat: "colors", key: "theme", type: "select", label: T("Tema", "Theme"), options: sel([["dark", T("Scuro", "Dark")], ["light", T("Chiaro", "Light")]]) },
  { cat: "editor", key: "fontFamily", type: "text", label: T("Carattere dell'editor", "Editor font family"), desc: T("Nome di un carattere installato (vuoto = predefinito), per esempio Consolas o Fira Code.", "Name of an installed font (empty = default), e.g. Consolas or Fira Code."), hint: "Consolas" },
  { cat: "editor", key: "fontSize", type: "number", label: T("Dimensione del carattere", "Font size"), min: 8, max: 36, step: 1, desc: T("In pixel. Anche Ctrl + rotella.", "In pixels. Also Ctrl + mouse wheel.") },
  { cat: "editor", key: "lineHeight", type: "number", label: T("Interlinea", "Line height"), min: 1, max: 2.5, step: 0.05, desc: T("Moltiplicatore dell'altezza della riga.", "Line height multiplier.") },
  { cat: "editor", key: "tabSize", type: "number", label: T("Dimensione del tab", "Tab size"), min: 1, max: 16, step: 1, desc: T("Larghezza di un livello di rientro, in colonne.", "Width of one indentation level, in columns.") },
  { cat: "editor", key: "insertSpaces", type: "select", label: T("Rientro", "Indentation"), options: sel([["true", T("Spazi", "Spaces")], ["false", T("Tabulazioni", "Tabs")]]), desc: T("Cosa inserisce il tasto Tab.", "What the Tab key inserts.") },
  { cat: "editor", key: "wordWrap", type: "bool", label: T("A capo automatico", "Word wrap") },
  { cat: "editor", key: "lineNumbers", type: "bool", label: T("Numeri di riga", "Line numbers") },
  { cat: "editor", key: "foldGutter", type: "bool", label: T("Comandi per comprimere i blocchi", "Code folding controls") },
  { cat: "editor", key: "activeLine", type: "bool", label: T("Evidenzia la riga corrente", "Highlight current line") },
  { cat: "editor", key: "bracketMatching", type: "bool", label: T("Evidenzia le parentesi corrispondenti", "Highlight matching brackets") },
  { cat: "editor", key: "closeBrackets", type: "bool", label: T("Chiudi automaticamente parentesi e virgolette", "Auto-close brackets and quotes") },
  { cat: "editor", key: "selectionMatches", type: "bool", label: T("Evidenzia le occorrenze della selezione", "Highlight occurrences of the selection") },
  { cat: "editor", key: "showWhitespace", type: "bool", label: T("Mostra spazi e tabulazioni", "Show whitespace") },
  { cat: "editor", key: "minimap", type: "bool", label: T("Minimappa del codice", "Code minimap") },
  { cat: "editor", key: "cursorStyle", type: "select", label: T("Stile del cursore", "Cursor style"), options: sel([["line", T("Linea", "Line")], ["block", T("Blocco", "Block")], ["underline", T("Sottolineato", "Underline")]]) },
  { cat: "editor", key: "cursorBlink", type: "select", label: T("Lampeggio del cursore", "Cursor blinking"), options: sel([["1200", T("Normale", "Normal")], ["600", T("Veloce", "Fast")], ["0", T("Fisso", "Steady")]]) },
  { cat: "files", key: "autoSave", type: "select", label: T("Salvataggio automatico", "Auto save"), options: sel([["off", T("Disattivato", "Off")], ["afterDelay", T("Dopo una pausa nella digitazione", "After a pause in typing")], ["onFocusChange", T("Quando la finestra perde il fuoco", "When the window loses focus")]]) },
  { cat: "files", key: "autoSaveDelay", type: "number", label: T("Pausa del salvataggio automatico (ms)", "Auto save delay (ms)"), min: 200, max: 60000, step: 100 },
  { cat: "files", key: "trimTrailingWhitespace", type: "bool", label: T("Rimuovi gli spazi a fine riga al salvataggio", "Trim trailing whitespace on save") },
  { cat: "files", key: "insertFinalNewline", type: "bool", label: T("Aggiungi una riga vuota finale al salvataggio", "Insert a final newline on save") },
  { cat: "debug", key: "inlineValues", type: "bool", label: T("Valori delle variabili accanto al codice", "Show variable values next to the code") },
  { cat: "debug", key: "liveMs", type: "number", label: T("Intervallo dell'osservazione in tempo reale (ms)", "Live watch refresh interval (ms)"), min: 20, max: 5000, step: 10, desc: T("Si applica alla prossima sessione di osservazione.", "Applies to the next live watch session.") },
  { cat: "debug", key: "liveHalt", type: "bool", label: T("Ferma brevemente il target per leggere (se la sonda non legge a caldo)", "Briefly halt the target to read (if the probe cannot read on the fly)") },
];
const TOOLS = [
  [T("Scorciatoie da tastiera…", "Keyboard shortcuts…"), "keys.show"], [T("Percorso di clangd…", "clangd path…"), "settings.clangd"],
  [T("Verifica ambiente di sviluppo…", "Check development environment…"), "env.doctor"], [T("Ripristina la disposizione dei pannelli di debug", "Reset debug panel layout"), "panel.reset"],
];
T("Tabulazioni: {}", "Tabs: {}"); T("Clic: preferenze dell'editor", "Click: editor preferences");
extend(EX);

const coerce = (d, v) => (d.type === "number" ? Math.min(Math.max(Number(v) || DEFAULTS[d.key], d.min), d.max) : d.type === "bool" ? !!v : (d.key === "insertSpaces" ? v === "true" : (d.key === "cursorBlink" ? Number(v) : v)));
async function setPref(patch) {
  await saveSettings(patch);
  if ("liveMs" in patch) D.liveMs = patch.liveMs;
  if ("liveHalt" in patch) D.liveHalt = patch.liveHalt;
  if (S.fn.applyPrefs) S.fn.applyPrefs();
}

function control(d, rerender) {
  const cur = pref(d.key);
  if (d.key === "language") {
    const s = h("select", { "data-notr": "1" }, ...languages().map((l) => h("option", { value: l.code, text: l.name, selected: l.code === getLang() })));
    s.addEventListener("change", async () => { await changeLanguage(s.value); S.settings.language = s.value; if (S.fn.applyPrefs) S.fn.applyPrefs(); rerender(); });
    return s;
  }
  if (d.type === "bool") { const c = h("input", { type: "checkbox", checked: !!cur }); c.addEventListener("change", () => setPref({ [d.key]: c.checked })); return c; }
  if (d.type === "select") {
    const s = h("select", {}, ...d.options.map((o) => h("option", { value: o.value, text: o.label, selected: String(cur) === o.value })));
    s.addEventListener("change", () => setPref({ [d.key]: coerce(d, s.value) })); return s;
  }
  if (d.type === "number") {
    const i = h("input", { type: "number", min: d.min, max: d.max, step: d.step, value: cur });
    i.addEventListener("change", () => { const v = coerce(d, i.value); i.value = v; setPref({ [d.key]: v }); }); return i;
  }
  const i = h("input", { type: "text", value: cur || "", placeholder: d.hint || "", spellcheck: false });
  i.addEventListener("change", () => setPref({ [d.key]: i.value.trim() })); return i;
}

function row(d, rerender) {
  return h("div", { class: "pref-row", dataset: { key: d.key } }, h("div", { class: "pref-text" }, h("div", { class: "pref-label", text: d.label }), d.desc ? h("div", { class: "pref-desc", text: d.desc }) : null), h("div", { class: "pref-ctl" }, control(d, rerender)));
}

function colorsPane() {
  const wrap = h("div", {});
  const draw = () => {
    wrap.textContent = "";
    wrap.append(h("div", { class: "pref-desc", style: { margin: "0 0 8px" }, text: L.colorsHint }));
    const ov = overrides(), cs = getComputedStyle(document.body);
    const grid = h("div", { class: "pref-colors" });
    for (const [k, label, a] of COLORS) {
      const inp = h("input", { type: "color", value: ov[k] || cssToHex(cs.getPropertyValue("--" + k)) });
      let t = null;
      inp.addEventListener("input", () => { clearTimeout(t); t = setTimeout(async () => { const all = { ...(S.settings.colors || {}) }; all[themeName()] = { ...(all[themeName()] || {}), [k]: inp.value }; await saveSettings({ colors: all }); applyAppearance(); }, 30); });
      grid.append(h("label", { class: "pref-color" }, inp, h("span", { text: label })));
    }
    wrap.append(grid, h("button", { text: L.resetColors, on: { click: async () => { const all = { ...(S.settings.colors || {}) }; delete all[themeName()]; await saveSettings({ colors: all }); applyAppearance(); draw(); } } }));
  };
  draw();
  return wrap;
}

export function openPreferences(startCat = "general") {
  let current = startCat, q = "";
  const nav = h("div", { class: "pref-nav" }), pane = h("div", { class: "pref-pane" });
  const search = h("input", { type: "search", class: "pref-search", placeholder: L.search, spellcheck: false });
  const render = () => {
    nav.textContent = ""; pane.textContent = "";
    for (const c of CATS) nav.append(h("button", { class: "pref-cat" + (c.id === current && !q ? " on" : ""), text: c.label, on: { click: () => { current = c.id; q = ""; search.value = ""; render(); } } }));
    const ql = q.trim().toLowerCase();
    if (ql) {
      const hit = DEFS.filter((d) => (window.cannide.i18n && getLang() !== "it" ? (EX[d.label] || d.label) : d.label).toLowerCase().includes(ql) || d.label.toLowerCase().includes(ql));
      for (const d of hit) pane.append(row(d, render));
      if (!hit.length) pane.append(h("div", { class: "pref-desc", text: L.none }));
      return;
    }
    pane.append(h("h3", { class: "pref-h", text: CATS.find((c) => c.id === current).label }));
    for (const d of DEFS.filter((x) => x.cat === current)) pane.append(row(d, render));
    if (current === "general") pane.append(h("div", { class: "pref-desc", text: L.langHint }));
    if (current === "colors") pane.append(colorsPane());
    if (current === "tools") for (const [label, id] of TOOLS) pane.append(h("div", { class: "pref-row" }, h("button", { text: label, on: { click: () => { m.close(); runCommand(id); } } })));
    if (current === "editor" || current === "files") pane.append(h("div", { class: "pref-foot" }, h("button", { text: L.reset, on: { click: async () => { const keys = DEFS.filter((x) => x.cat === current).map((x) => x.key); const patch = {}; for (const k of keys) patch[k] = DEFAULTS[k]; await setPref(patch); render(); } } })));
  };
  search.addEventListener("input", () => { q = search.value; render(); });
  const body = h("div", { class: "prefs" }, h("div", { class: "pref-side" }, search, nav), pane);
  const m = modal({ title: L.title, body, width: 860, buttons: [{ label: L.close, primary: true, onClick: (c) => c(true) }] });
  m.el.classList.add("prefs-modal");
  render();
  return m;
}

export function registerPrefs() {
  registerCommand("prefs.open", T("Preferenze…", "Preferences…"), () => { openPreferences(); }, "Ctrl+,");
  registerCommand("prefs.language", T("Preferenze: lingua", "Preferences: language"), () => { openPreferences("general"); });
  registerCommand("prefs.editor", T("Preferenze: editor di testo", "Preferences: text editor"), () => { openPreferences("editor"); });
  registerCommand("prefs.colors", T("Preferenze: colori e tema", "Preferences: colors and theme"), () => { openPreferences("colors"); });
  extend(EX);
}
