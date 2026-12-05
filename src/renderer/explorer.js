import { h, clear, contextMenu, promptDialog, choiceDialog, toast } from "./ui.js";
import { S, api, emit, registerCommand } from "./state.js";
import { joinPath, dirname, basename, extname } from "./util.mjs";

let host;
let rootNode = null;
const nodes = new Map(); // path -> nodo
let selected = null;

const ICON = { c: "c", h: "h", cpp: "c", cc: "c", hpp: "h", py: "py", md: "md", json: "json", dts: "dt", dtsi: "dt", overlay: "dt", xsa: "xsa", hwh: "xsa", cmake: "cm", txt: "txt", bb: "bb", bbappend: "bb", config: "cfg", conf: "cfg", sh: "sh", ld: "ld", v: "hdl", vhd: "hdl", sv: "hdl", tcl: "tcl" };
const iconClass = (name) => { const n = name.toLowerCase(); if (n === "cmakelists.txt") return "cm"; if (n.startsWith("kconfig")) return "cfg"; return ICON[extname(name)] || "file"; };

async function load(node) {
  const r = await api.invoke("fs:readdir", node.path);
  if (r && r.error) { node.children = []; toast("Impossibile leggere " + node.path, "error"); return; }
  const old = new Map((node.children || []).map((c) => [c.path, c]));
  node.children = r.map((e) => { const p = joinPath(node.path, e.name); const prev = old.get(p) || nodes.get(p); const n = prev && prev.isDir === e.isDir ? prev : { path: p, name: e.name, isDir: e.isDir, expanded: false, children: null }; nodes.set(p, n); return n; });
  for (const c of node.children) if (c.isDir && c.expanded) await load(c);
}

function row(node, depth) {
  const r = h("div", { class: "tree-row" + (selected === node.path ? " sel" : ""), style: { paddingLeft: 8 + depth * 14 + "px" }, dataset: { path: node.path },
    on: {
      click: async () => { selected = node.path; if (node.isDir) { node.expanded = !node.expanded; if (node.expanded && !node.children) await load(node); } else S.fn.openFile(node.path); render(); },
      contextmenu: (e) => { e.preventDefault(); selected = node.path; render(); menu(e.clientX, e.clientY, node); },
    } },
    h("span", { class: "tw", text: node.isDir ? (node.expanded ? "▾" : "▸") : "" }),
    node.isDir ? h("span", { class: "ico dir" }) : h("span", { class: "ico ico-" + iconClass(node.name) }),
    h("span", { class: "tn", text: node.name }));
  return r;
}
function walkRender(node, depth, out) {
  for (const c of node.children || []) { out.push(row(c, depth)); if (c.isDir && c.expanded && c.children) walkRender(c, depth + 1, out); }
}
export function render() {
  if (!host) return;
  const top = host.scrollTop;
  clear(host);
  if (!rootNode) { host.append(h("div", { class: "empty-side" }, h("div", { text: "Nessuna cartella aperta" }), h("button", { class: "primary", text: "Apri cartella…", on: { click: () => S.fn.openFolder() } }))); return; }
  host.append(h("div", { class: "tree-root", text: basename(rootNode.path).toUpperCase(), title: rootNode.path }));
  const rows = []; walkRender(rootNode, 0, rows); host.append(...rows);
  host.scrollTop = top;
}

export async function setRoot(root) {
  nodes.clear(); selected = null;
  if (!root) { rootNode = null; render(); return; }
  rootNode = { path: root, name: basename(root), isDir: true, expanded: true, children: null };
  await load(rootNode); render();
}
export async function refresh() { if (rootNode) { await load(rootNode); render(); } }
export function reveal(path) { selected = path; render(); const el = host && [...host.querySelectorAll(".tree-row")].find((r) => r.dataset.path === path); if (el) el.scrollIntoView({ block: "nearest" }); }

async function menu(x, y, node) {
  const dir = node.isDir ? node.path : dirname(node.path);
  const newItem = (isDir) => async () => {
    const name = await promptDialog(isDir ? "Nuova cartella" : "Nuovo file", "Nome", "", (v) => (!v || /[\\/:*?"<>|]/.test(v) ? "nome non valido" : null));
    if (!name) return;
    const p = joinPath(dir, name);
    const r = await api.invoke("fs:create", { file: p, isDir });
    if (r && r.error) return toast(r.error, "error");
    if (node.isDir) { node.expanded = true; if (!node.children) await load(node); }
    await refresh(); if (!isDir) S.fn.openFile(p);
  };
  contextMenu(x, y, [
    { label: "Nuovo file…", run: newItem(false) }, { label: "Nuova cartella…", run: newItem(true) }, "-",
    ...(node.isDir ? [] : [{ label: "Apri", run: () => S.fn.openFile(node.path) }]),
    { label: "Rinomina…", run: async () => { const nn = await promptDialog("Rinomina", "Nuovo nome", node.name, (v) => (!v || /[\\/:*?"<>|]/.test(v) ? "nome non valido" : null)); if (!nn || nn === node.name) return; const to = joinPath(dirname(node.path), nn); const r = await api.invoke("fs:rename", { from: node.path, to }); if (r && r.error) return toast(r.error, "error"); emit("path-renamed", { from: node.path, to }); await refresh(); } },
    { label: "Elimina", run: async () => { const c = await choiceDialog("Elimina", `Spostare nel cestino «${node.name}»?`, ["Elimina", "Annulla"]); if (c !== 0) return; const r = await api.invoke("fs:delete", node.path); if (r && r.error) return toast(r.error, "error"); emit("path-deleted", { path: node.path }); await refresh(); } }, "-",
    { label: "Copia percorso", run: () => api.copy(node.path) },
    { label: "Mostra nella cartella", run: () => api.invoke("shell:reveal", node.path) },
    { label: "Aggiorna", run: refresh },
  ]);
}

export function initExplorer(container) {
  host = container;
  registerCommand("explorer.refresh", "Esplora: aggiorna", refresh);
  render();
}
