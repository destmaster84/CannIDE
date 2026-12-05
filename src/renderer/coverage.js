// Copertura del codice: compila con --coverage, esegue CTest, mostra % per file e colora le righe nell'editor.
import { h, toast } from "./ui.js";
import { S, api, registerCommand } from "./state.js";
import { addDockTab, showPanel, dockTabEl } from "./panels.js";
import { tr } from "./i18n.js";
import { relPath } from "./util.mjs";
import { setCovLines } from "./editorx.js";

const C = { sum: null, busy: false, err: "", body: null, show: true };
const cls = (p) => (p >= 80 ? "good" : p >= 50 ? "mid" : "low");

function applyAll() { if (S.tabs) for (const t of S.tabs) applyTo(t); }
function applyTo(tab) {
  if (!tab || tab.kind !== "file" || !tab.path || !S.fn.dispatchToTab) return;
  const f = C.sum && C.show ? C.sum.files.find((x) => x.file === tab.path) : null;
  S.fn.dispatchToTab(tab, { effects: setCovLines.of(f ? f.lines : null) });
}
S.fn.covGutter = applyTo;

function draw() {
  const b = C.body; if (!b) return; b.replaceChildren();
  b.append(h("div", { class: "tp-bar" },
    h("button", { class: "tb-btn", text: "▶ " + tr("Esegui con copertura"), disabled: C.busy, on: { click: run } }),
    h("button", { class: "tb-btn", text: C.show ? tr("Nascondi nell'editor") : tr("Mostra nell'editor"), disabled: !C.sum, on: { click: () => { C.show = !C.show; applyAll(); draw(); } } }),
    h("span", { class: "tp-sum", text: C.busy ? tr("In corso…") : C.sum ? `${tr("Copertura righe")}: ${C.sum.pct}% (${C.sum.covered}/${C.sum.total})` : "" })));
  if (C.err) b.append(h("div", { class: "mem-err", text: C.err }));
  if (!C.sum) { if (!C.err && !C.busy) b.append(h("div", { class: "mem-err", text: tr("Esegui i test con copertura per vedere quali righe sono state eseguite (progetti nativi con CMake e gcc/gcov)") })); return; }
  b.append(h("div", { class: "mem-scroll" }, h("table", { class: "mem-tbl" }, h("thead", {}, h("tr", {}, ...[tr("File"), "%", tr("Righe")].map((x) => h("th", { text: x })))),
    h("tbody", {}, ...C.sum.files.map((f) => h("tr", { style: "cursor:pointer", on: { click: () => S.fn.openAt && S.fn.openAt(f.file, 1, 1, 0) } }, h("td", { text: relPath(S.root, f.file) }), h("td", { class: "num cov-pct " + cls(f.pct), text: f.pct + "%" }), h("td", { class: "num", text: `${f.covered}/${f.total}` })))))));
}
function ensure() { if (dockTabEl("coverage")) return; C.body = h("div", { class: "tp-panel" }); addDockTab("coverage", tr("Copertura"), C.body); }

async function run() {
  if (!S.root) return toast(tr("Apri prima un progetto"), "warn");
  if (C.busy) return;
  ensure(); showPanel("coverage"); C.busy = true; C.err = ""; draw();
  if (S.fn.saveAll) await S.fn.saveAll();
  const r = await api.invoke("cov:run", { root: S.root });
  C.busy = false;
  if (!r || r.error) { C.err = tr((r && r.error) || "Copertura non riuscita").replace(/^(Configurazione fallita|Compilazione fallita): /, (m) => tr(m.slice(0, -2)) + ": "); C.sum = null; }
  else { C.sum = r.summary; if (r.testsCode) toast(tr("Alcuni test sono falliti: la copertura riguarda comunque l'esecuzione"), "warn", 7000); }
  applyAll(); draw();
}
export function initCoverage() {
  registerCommand("cov.run", "Test: esegui con copertura del codice", run);
  registerCommand("cov.clear", "Copertura: nascondi i risultati nell'editor", () => { C.show = false; applyAll(); draw(); });
  window.__cannideCov = () => C.sum;
}
