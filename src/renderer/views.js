// Viste speciali: XSA, editor grafico del device tree, editor grafico Kconfig.
import { h, clear, toast, promptDialog } from "./ui.js";
import { S, api } from "./state.js";
import { joinPath } from "./util.mjs";
import { graphModal } from "./graph.js";

// ================= XSA =================
export function renderXsa(host, res, { name, onOpenText }) {
  clear(host);
  const m = res.model, s = m.system;
  const kv = (k, v) => h("div", { class: "kv" }, h("span", { class: "k", text: k }), h("span", { text: v || "—" }));
  const table = (cols, rows) => h("table", { class: "tbl" }, h("thead", {}, h("tr", {}, ...cols.map((c) => h("th", { text: c })))), h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((c) => h("td", { text: c }))))));
  host.append(h("div", { class: "view-pad" },
    h("h2", { text: name }),
    h("div", { class: "cards" }, kv("Dispositivo", s.device), kv("Famiglia", s.arch), kv("Package", `${s.package} ${s.speed}`), kv("Board", s.board), kv("Vivado", s.vivado), kv("Generato", s.timestamp), kv("Progetto", s.name)),
    h("div", { class: "btnrow" },
      h("button", { class: "primary", text: "Apri DTS processore (PS)", on: { click: () => onOpenText(`${name.replace(/\.xsa$/i, "")}-ps.dts`, res.dts.board) } }),
      h("button", { text: "Apri DTS logica programmabile (PL)", on: { click: () => onOpenText(`${name.replace(/\.xsa$/i, "")}-pl.dtsi`, res.dts.pl) } }),
      h("button", { text: "Salva i due file in una cartella…", on: { click: async () => {
        const dir = await api.invoke("dlg:openFolder");
        if (!dir) return;
        const base = name.replace(/\.xsa$/i, "");
        for (const [fn, text] of [[`${base}-ps.dts`, res.dts.board], [`${base}-pl.dtsi`, res.dts.pl]]) await api.invoke("fs:write", { file: joinPath(dir, fn), text, eol: "lf", bom: false });
        toast("File salvati in " + dir, "info");
      } } })),
    h("h3", { text: `Periferiche del processore abilitate (${m.ps ? m.ps.enabled.length : 0})` }),
    m.ps ? table(["Periferica", "Nodo Linux (zynqmp.dtsi)", "Pin / I/O"], m.ps.enabled.map((p) => [p.name, p.labels.map((l) => "&" + l).join(", ") || "(nessuna mappatura automatica)", p.io])) : h("div", { class: "form-info", text: "Processing system non riconosciuto" }),
    h("h3", { text: `IP nella logica programmabile (${m.pl.length})` }),
    m.pl.length ? table(["Istanza", "IP (VLNV)", "Indirizzo base", "Dimensione", "compatible (provvisorio)"], m.pl.map((b) => [b.instance, b.vlnv, b.base, b.size, b.compatible])) : h("div", { class: "form-info", text: "Nessun IP con indirizzo nella PL: il progetto contiene solo il processore." }),
    m.warnings.length ? h("div", { class: "warn-box" }, ...m.warnings.map((w) => h("div", { text: "⚠ " + w }))) : null,
    h("h3", { text: "Contenuto dell'archivio" }),
    h("div", { class: "form-info mono", text: m.files.join("   ") }),
    h("div", { class: "form-info", text: "Nota: è una bozza basata sull'XSA. Interrupt, clock e collegamenti non sono ancora analizzati; per il device tree di sistema completo usare SDTGen/Lopper di AMD." })));
}

// ================= Device tree =================
const dtsState = { tree: null, sel: [], ctx: null, host: null };
const nodeAt = (p) => { let n = dtsState.tree; for (const i of p) n = n && n.children[i]; return n || null; };

export async function renderDtsForm(host, ctx) {
  dtsState.host = host; dtsState.ctx = ctx;
  await reloadDts();
}
export async function reloadDts() {
  const { host, ctx } = dtsState;
  if (!host || !ctx) return;
  const r = await api.invoke("dts:parse", ctx.getText());
  if (r && r.error) { clear(host); host.append(h("div", { class: "view-pad" }, h("div", { class: "warn-box", text: "Impossibile interpretare il file: " + r.error }))); return; }
  dtsState.tree = r;
  if (!nodeAt(dtsState.sel)) dtsState.sel = [];
  drawDts();
}
async function dtsOp(o) {
  const res = await api.invoke("dts:op", { text: dtsState.ctx.getText(), path: dtsState.sel, ...o });
  if (res.error) return toast(res.error, "error");
  dtsState.ctx.setText(res.text);
  await reloadDts();
}
function drawDts() {
  const { host } = dtsState;
  const focus = document.activeElement && host.contains(document.activeElement) ? document.activeElement.dataset.fk : null;
  clear(host);
  const left = h("div", { class: "dt-tree" });
  const walk = (n, path, depth) => {
    left.append(h("div", { class: "tree-row" + (JSON.stringify(path) === JSON.stringify(dtsState.sel) ? " sel" : ""), style: { paddingLeft: 8 + depth * 14 + "px" }, text: (n.label ? n.label + ": " : "") + n.name, on: { click: () => { dtsState.sel = path; drawDts(); } } }));
    n.children.forEach((c, i) => walk(c, path.concat(i), depth + 1));
  };
  walk(dtsState.tree, [], 0);
  const node = nodeAt(dtsState.sel);
  const right = h("div", { class: "dt-props" }, h("div", { class: "row" }, h("h3", { text: (node.label ? node.label + ": " : "") + node.name }), h("button", { class: "mini", text: "Grafo include/phandle", title: "Dipendenze fra file inclusi e riferimenti <&etichetta>", on: { click: async () => { const g = await api.invoke("dts:graph", { path: (dtsState.ctx && dtsState.ctx.path) || "", text: dtsState.ctx.getText() }); if (g.error) return toast(g.error, "error"); await graphModal("Device tree: include e phandle", g.phandle); } } })));
  node.props.forEach((p, idx) => {
    const inp = h("input", { value: p.value, placeholder: p.hasValue ? "" : "(booleana)", class: "mono", dataset: { fk: "p" + idx }, on: { change: (e) => dtsOp({ op: "setProp", idx, value: e.target.value }) } });
    right.append(h("div", { class: "row" }, h("input", { class: "k mono", value: p.name, readOnly: true }), inp, h("button", { class: "d", text: "✕", title: "Elimina proprietà", on: { click: () => dtsOp({ op: "delProp", idx }) } })));
  });
  const nn = h("input", { class: "k mono", placeholder: "nuova proprietà" }), nv = h("input", { class: "mono", placeholder: "valore, es. <0x1>" });
  right.append(h("h4", { text: "Aggiungi proprietà" }), h("div", { class: "row" }, nn, nv, h("button", { text: "Aggiungi", on: { click: () => { if (nn.value.trim()) dtsOp({ op: "addProp", name: nn.value.trim(), value: nv.value.trim() }); } } })));
  const cn = h("input", { class: "mono", placeholder: "nome@indirizzo" });
  right.append(h("h4", { text: "Nodi" }), h("div", { class: "row" }, cn, h("button", { text: "Aggiungi nodo figlio", on: { click: () => { if (cn.value.trim()) dtsOp({ op: "addNode", name: cn.value.trim() }); } } })));
  if (dtsState.sel.length) right.append(h("div", { class: "row" }, h("button", { class: "d", text: "Elimina questo nodo", on: { click: () => { const keep = dtsState.sel.slice(0, -1); dtsOp({ op: "delNode" }).then(() => { dtsState.sel = keep; drawDts(); }); } } })));
  host.append(left, right);
  if (focus) { const f = host.querySelector(`[data-fk="${focus}"]`); if (f) f.focus(); }
}

// ================= Kconfig =================
const kcs = { model: null, st: null, ctx: null, host: null, sel: null, open: new Set(), q: "", help: null };

export async function renderKconfigForm(host, ctx, tabPath) {
  kcs.host = host; kcs.ctx = ctx; kcs.model = null;
  clear(host); host.append(h("div", { class: "view-pad", text: "Caricamento del modello Kconfig…" }));
  const res = await api.invoke("kc:open", { configPath: tabPath, root: S.root, kconfigRoot: S.settings.kconfigRoot || "", vars: S.settings.kconfigVars || { SRCARCH: "arm64" } });
  if (res.error) { clear(host); host.append(h("div", { class: "view-pad" }, h("div", { class: "warn-box", text: res.error }), h("div", { class: "form-info", text: "Imposta il file Kconfig radice con il comando «Imposta Kconfig radice…» (palette comandi)." }))); return; }
  kcs.model = res;
  await reloadKconfig();
}
export async function reloadKconfig() {
  if (!kcs.model || !kcs.ctx) return;
  const st = await api.invoke("kc:state", { text: kcs.ctx.getText() });
  if (st.error) return toast(st.error, "error");
  kcs.st = st; drawKc();
}
async function kcSet(name, value) {
  const r = await api.invoke("kc:set", { text: kcs.ctx.getText(), name, value });
  if (r.error) return toast(r.error, "error");
  kcs.ctx.setText(r.text);
  await reloadKconfig();
}
function kcControl(name) {
  const s = kcs.model.sym[name], v = kcs.st.vals[name], ed = kcs.st.editable[name];
  if (s.t === "bool") return h("input", { type: "checkbox", checked: v === "y", disabled: !ed, on: { change: (e) => kcSet(name, e.target.checked ? "y" : "n") } });
  if (s.t === "tristate") return h("select", { disabled: !ed, on: { change: (e) => kcSet(name, e.target.value) } }, ...["n", "m", "y"].map((o) => h("option", { value: o, text: o, selected: v === o })));
  return h("input", { class: "v mono", value: v || "", disabled: !ed, on: { change: (e) => kcSet(name, e.target.value) } });
}
function kcRow(name, depth) {
  const s = kcs.model.sym[name];
  if (!s || !s.p) return null;
  const f = kcs.st.forced[name];
  const r = h("div", { class: "kc-row" + (kcs.st.editable[name] ? "" : " dis") + (kcs.sel === name ? " sel" : ""), style: { paddingLeft: 8 + depth * 14 + "px" }, on: { click: async () => { kcs.sel = name; kcs.help = await api.invoke("kc:help", { name }); drawKc(); } } }, kcControl(name), h("span", { text: s.p }));
  if (f) r.append(h("span", { class: "tag", text: "select da " + f }));
  r.append(h("span", { class: "nm", text: name }));
  return r;
}
function kcWalk(node, path, depth, out) {
  for (let i = 0; i < node.c.length; i++) {
    const c = node.c[i], p = path + "/" + i;
    if (c.k === "config") { const r = kcRow(c.n, depth); if (r) out.push(r); }
    else if (c.k === "comment") out.push(h("div", { class: "kc-row comment", style: { paddingLeft: 8 + depth * 14 + "px" }, text: c.t }));
    else { const o = kcs.open.has(p); out.push(h("div", { class: "kc-row menu", style: { paddingLeft: 8 + depth * 14 + "px" }, text: (o ? "▾ " : "▸ ") + c.t, on: { click: () => { o ? kcs.open.delete(p) : kcs.open.add(p); drawKc(); } } })); if (o) kcWalk(c, p, depth + 1, out); }
  }
}
function drawKc() {
  const { host } = kcs;
  const list = h("div", { class: "kc-list" });
  const q = kcs.q.trim().toLowerCase();
  if (q) { let n = 0; for (const name in kcs.model.sym) { const s = kcs.model.sym[name]; if (s.p && (name.toLowerCase().includes(q) || s.p.toLowerCase().includes(q))) { const r = kcRow(name, 0); if (r) { list.append(r); if (++n >= 150) break; } } } if (!n) list.append(h("div", { class: "empty-panel", text: "Nessun risultato" })); }
  else { const rows = []; kcWalk(kcs.model.tree, "", 0, rows); list.append(...rows); }
  const hp = kcs.help;
  const help = h("div", { class: "kc-help" }, kcs.sel ? h("div", {}, h("h4", { text: kcs.sel }), hp && hp.deps ? h("div", { class: "form-info", text: "Dipende da: " + hp.deps }) : null, h("pre", { class: "mono wrap", text: (hp && hp.help) || "(nessuna descrizione)" }), hp && hp.selectedBy.length ? h("div", { class: "form-info", text: "Selezionato da: " + hp.selectedBy.join(", ") }) : null) : h("div", { class: "form-info", text: "Seleziona un simbolo per vedere la descrizione." }));
  const search = h("input", { class: "kc-search", placeholder: "Cerca simbolo o descrizione…", value: kcs.q, on: { input: (e) => { kcs.q = e.target.value; const pos = e.target.selectionStart; drawKc(); const i = host.querySelector(".kc-search"); i.focus(); i.setSelectionRange(pos, pos); } } });
  clear(host);
  host.append(h("div", { class: "kc-main" }, h("div", { class: "row" }, search, h("button", { class: "mini", text: "Grafo dipendenze", title: "Depends e select fra i simboli", on: { click: async () => { const g = await api.invoke("kc:graph", { configPath: kcs.ctx && kcs.ctx.path, root: S.root, kconfigRoot: S.settings.kconfigRoot || "", vars: S.settings.kconfigVars || { SRCARCH: "arm64" } }); if (g.error) return toast(g.error, "error"); await graphModal("Kconfig: dipendenze fra simboli", g); } } })), list), help);
}
