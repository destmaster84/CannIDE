// Pannello «Test»: elenco CTest, esecuzione di tutti/uno/falliti, esito e output, salto alla dichiarazione add_test().
import { h, toast } from "./ui.js";
import { S, api, registerCommand } from "./state.js";
import { addDockTab, showPanel, dockTabEl } from "./panels.js";
import { tr } from "./i18n.js";
import { buildContext } from "./buildctx.js";

const T = { tests: [], res: new Map(), sel: "", busy: false, err: "", body: null, dir: "" };
const ICON = { pass: "✔", fail: "✖", skip: "○", run: "…", none: "·" };

async function refresh() {
  if (!S.root) return toast(tr("Apri prima un progetto"), "warn");
  const c = await buildContext(); T.dir = c.buildDir;
  ensure(); showPanel("tests"); T.busy = true; T.err = ""; draw();
  const r = await api.invoke("ctest:run", { dir: T.dir, list: true });
  T.busy = false;
  if (!r || r.error) { T.err = (r && r.error) || tr("Elenco dei test non disponibile"); T.tests = []; } else { T.tests = r.tests; T.res = new Map([...T.res].filter(([k]) => r.tests.some((t) => t.name === k))); }
  draw();
}
async function run(names) {
  if (!T.dir) await refresh();
  if (T.busy) return;
  T.busy = true; T.err = "";
  for (const t of T.tests) if (!names || names.includes(t.name)) T.res.set(t.name, { status: "run", time: 0, output: "" });
  draw();
  const r = await api.invoke("ctest:run", { dir: T.dir, names });
  T.busy = false;
  if (!r || r.error) { T.err = (r && r.error) || tr("Esecuzione dei test fallita"); for (const [k, v] of T.res) if (v.status === "run") T.res.delete(k); }
  else for (const x of r.results) T.res.set(x.name, x);
  const bad = [...T.res.values()].filter((x) => x.status === "fail").length;
  if (!T.err) toast(bad ? `${bad} ${tr("test falliti")}` : tr("Test superati"), bad ? "error" : "info");
  draw();
}
function draw() {
  const b = T.body; if (!b) return; b.replaceChildren();
  const vals = [...T.res.values()];
  const pass = vals.filter((x) => x.status === "pass").length, fail = vals.filter((x) => x.status === "fail").length;
  b.append(h("div", { class: "tp-bar" },
    h("button", { class: "tb-btn", text: "▶ " + tr("Esegui tutti"), disabled: T.busy, on: { click: () => run(null) } }),
    h("button", { class: "tb-btn", text: tr("Rilancia i falliti"), disabled: T.busy || !fail, on: { click: () => run([...T.res].filter(([, v]) => v.status === "fail").map(([k]) => k)) } }),
    h("button", { class: "tb-btn", text: tr("Aggiorna"), disabled: T.busy, on: { click: refresh } }),
    h("span", { class: "tp-sum", text: T.busy ? tr("In corso…") : vals.length ? `${pass}/${T.tests.length} ${tr("superati")}${fail ? ` · ${fail} ${tr("falliti")}` : ""}` : `${T.tests.length} ${tr("test")}` })));
  if (T.err) b.append(h("div", { class: "mem-err", text: T.err }));
  const list = h("div", { class: "tp-list" });
  const detail = h("pre", { class: "tp-out" });
  const show = () => { const r = T.res.get(T.sel); detail.textContent = r ? (r.output || (r.status === "pass" ? tr("Nessun output") : "")) : ""; };
  for (const t of T.tests) {
    const r = T.res.get(t.name), st = r ? r.status : "none";
    list.append(h("div", { class: `tp-row ${st}${T.sel === t.name ? " sel" : ""}`, on: { click: () => { T.sel = t.name; draw(); }, dblclick: () => { if (t.file && S.fn.openAt) S.fn.openAt(t.file, t.line || 1, 1, 0); } } },
      h("span", { class: "tp-ic", text: ICON[st], "aria-label": st }), h("span", { class: "tp-name", text: t.name }), h("span", { class: "tp-time", text: r && r.time ? r.time.toFixed(2) + " s" : "" }),
      h("button", { class: "tb-btn", text: "▶", title: tr("Esegui questo test"), "aria-label": tr("Esegui questo test"), disabled: T.busy, on: { click: (e) => { e.stopPropagation(); run([t.name]); } } })));
  }
  if (!T.tests.length && !T.err && !T.busy) list.append(h("div", { class: "mem-err", text: tr("Nessun test: aggiungi enable_testing() e add_test() al CMakeLists e configura il progetto") }));
  show();
  b.append(h("div", { class: "tp-split" }, list, detail));
}
function ensure() { if (dockTabEl("tests")) return; T.body = h("div", { class: "tp-panel" }); addDockTab("tests", tr("Test"), T.body); }
export function initTests() {
  registerCommand("tests.show", "Test: mostra il pannello ed elenca i test (CTest)", refresh);
  registerCommand("tests.run", "Test: esegui tutti (pannello)", async () => { await refresh(); await run(null); });
  window.__cannideTests = () => ({ tests: T.tests, res: [...T.res] });
}
