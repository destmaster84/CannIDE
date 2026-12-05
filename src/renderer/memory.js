// Pannello «Memoria»: uso di FLASH/RAM dal file .map, per sezione, file oggetto e simbolo, con confronto con un riferimento salvato.
import { h, clear, toast } from "./ui.js";
import { S, api, registerCommand } from "./state.js";
import { addDockTab, showPanel, dockTabEl } from "./panels.js";
import { tr } from "./i18n.js";
import { joinPath } from "./util.mjs";
import { buildContext } from "./buildctx.js";

const M = { data: null, err: "", view: "objects", baseline: null, body: null };
const fmt = (n) => (n >= 1048576 ? (n / 1048576).toFixed(2) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B");
const sgn = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + fmt(Math.abs(n));
const baseFile = () => joinPath(S.root, ".cannide", "memory-baseline.json");

async function loadBaseline() {
  try { const r = await api.invoke("fs:read", baseFile()); M.baseline = r && r.text ? JSON.parse(r.text) : null; } catch (e) { M.baseline = null; }
}
export async function analyze() {
  if (!S.root) return toast(tr("Apri prima un progetto"), "warn");
  const c = await buildContext();
  await loadBaseline();
  const r = await api.invoke("mem:analyze", { buildDir: c.buildDir, name: c.name, baseline: M.baseline });
  M.err = r && r.error ? r.error : ""; M.dir = r && r.dir || ""; M.data = M.err ? null : r;
  ensure(); draw(); showPanel("memory");
}
async function saveBaseline() {
  const d = M.data; if (!d) return;
  await api.invoke("fs:write", { file: baseFile(), text: JSON.stringify({ regions: d.regions, objects: d.objects }) });
  toast(tr("Riferimento memoria salvato"), "info"); await analyze();
}
function bar(r) {
  const cls = r.pct >= 90 ? "mem-bar hot" : r.pct >= 75 ? "mem-bar warn" : "mem-bar";
  return h("div", { class: "mem-reg" },
    h("div", { class: "mem-reg-h" }, h("b", { text: r.name }), h("span", { text: `${fmt(r.used)} / ${fmt(r.length)} (${r.pct}%)` })),
    h("div", { class: cls, role: "progressbar", "aria-valuenow": String(r.pct), "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": r.name }, h("i", { style: `width:${Math.min(100, r.pct)}%` })));
}
function table(rows, cols) {
  return h("table", { class: "mem-tbl" }, h("thead", {}, h("tr", {}, ...cols.map((c) => h("th", { text: c[0], class: c[2] || "" })))),
    h("tbody", {}, ...rows.map((r) => h("tr", {}, ...cols.map((c) => h("td", { text: c[1](r), class: c[2] || "" }))))));
}
function draw() {
  const b = M.body; if (!b) return; clear(b);
  const d = M.data;
  if (M.err) return b.append(h("div", { class: "mem-err", text: tr(M.err) + (M.dir ? " (" + M.dir + ")" : "") }));
  if (!d) return b.append(h("div", { class: "mem-err", text: tr("Esegui «Analizza uso memoria» dopo la compilazione") }));
  const views = [["objects", tr("File")], ["sections", tr("Sezioni")], ["symbols", tr("Simboli")], ["diff", tr("Differenze")]];
  b.append(
    h("div", { class: "mem-head" }, ...d.regions.map(bar)),
    h("div", { class: "mem-tools" },
      ...views.map(([k, l]) => h("button", { class: "tb-btn" + (M.view === k ? " on" : ""), text: l, on: { click: () => { M.view = k; draw(); } } })),
      h("span", { style: "flex:1" }),
      h("button", { class: "tb-btn", text: tr("Aggiorna"), on: { click: analyze } }),
      h("button", { class: "tb-btn", text: tr("Imposta come riferimento"), on: { click: saveBaseline } })));
  let t;
  if (M.view === "objects") t = table(d.objects.slice(0, 200), [[tr("File"), (o) => o.name + (o.member ? " (" + o.member + ")" : "")], [tr("Dimensione"), (o) => fmt(o.size), "num"], [tr("Regione"), (o) => Object.entries(o.regions).map(([k, v]) => k + " " + fmt(v)).join(", ")]]);
  else if (M.view === "sections") t = table(d.sections, [[tr("Sezione"), (s) => s.name], [tr("Regione"), (s) => s.region], [tr("Indirizzo"), (s) => "0x" + s.vma.toString(16).padStart(8, "0"), "num"], [tr("Dimensione"), (s) => fmt(s.size), "num"]]);
  else if (M.view === "symbols") t = d.symbols.length ? table(d.symbols, [[tr("Simbolo"), (x) => x.name], [tr("Tipo"), (x) => x.type], [tr("Dimensione"), (x) => fmt(x.size), "num"]]) : h("div", { class: "mem-err", text: tr("Simboli non disponibili: serve l'ELF e lo strumento nm") });
  else t = !d.cmp ? h("div", { class: "mem-err", text: tr("Nessun riferimento: usa «Imposta come riferimento» dopo una build buona") })
    : h("div", {}, table(d.cmp.regions, [[tr("Regione"), (r) => r.name], [tr("Prima"), (r) => fmt(r.before), "num"], [tr("Dopo"), (r) => fmt(r.after), "num"], [tr("Variazione"), (r) => sgn(r.delta), "num"]]),
      table(d.cmp.objects.slice(0, 100), [[tr("File"), (o) => o.name], [tr("Prima"), (o) => fmt(o.before), "num"], [tr("Dopo"), (o) => fmt(o.after), "num"], [tr("Variazione"), (o) => sgn(o.delta), "num"]]));
  b.append(h("div", { class: "mem-scroll" }, t));
}
function ensure() {
  if (dockTabEl("memory")) return;
  M.body = h("div", { class: "mem-panel" });
  addDockTab("memory", tr("Memoria"), M.body);
}
export function initMemory() {
  registerCommand("mem.analyze", "Analizza uso memoria (FLASH/RAM)", analyze);
  window.__cannideMem = () => M.data;
}
