// Vista a grafo delle dipendenze (Kconfig, BitBake, device tree): SVG a livelli, con zoom e clic sui nodi.
import { h, clear } from "./ui.js";
import { api } from "./state.js";

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };

const KIND_COLOR = {
  symbol: "var(--accent, #4aa3ff)", recipe: "var(--accent, #4aa3ff)", file: "#c9a227", node: "#7bc96f",
  depends: "var(--fg-dim, #888)", select: "#c586c0", inherit: "#4ec9b0", include: "#c9a227", phandle: "#7bc96f",
  rdepends: "#e0a458", rrecommends: "#e0a458",
};

/** Disegna il grafo nel contenitore. graph: {nodes, edges}. onPick(id) al clic su un nodo. */
export async function renderGraph(container, graph, { onPick, height = 420 } = {}) {
  clear(container);
  if (!graph || !graph.nodes || !graph.nodes.length) { container.append(h("div", { class: "form-info", text: "Nessuna dipendenza da mostrare." })); return; }
  const lay = await api.invoke("graph:layout", { nodes: graph.nodes, edges: graph.edges, opts: { nodeW: 176, nodeH: 26, gapX: 64, gapY: 12 } });
  if (!lay || lay.error) { container.append(h("div", { class: "form-info", text: "Layout non disponibile: " + ((lay && lay.error) || "errore") })); return; }
  const svg = svgEl("svg", { viewBox: `0 0 ${lay.width} ${lay.height}`, width: "100%", height: Math.min(height, Math.max(160, lay.height)), class: "dep-graph", preserveAspectRatio: "xMidYMin meet" });
  const defs = svgEl("defs");
  for (const [kind, color] of Object.entries(KIND_COLOR)) {
    const mk = svgEl("marker", { id: "arw-" + kind, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" });
    mk.append(svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: color }));
    defs.append(mk);
  }
  svg.append(defs);
  for (const e of lay.edges) {
    const d = e.points.map((p, i) => (i ? "L" : "M") + p[0] + " " + p[1]).join(" ");
    svg.append(svgEl("path", { d, fill: "none", stroke: KIND_COLOR[e.kind] || "#888", "stroke-width": 1.4, "stroke-opacity": 0.75, "marker-end": `url(#arw-${KIND_COLOR[e.kind] ? e.kind : "depends"})` }));
  }
  for (const n of lay.nodes) {
    const g = svgEl("g", { class: "dep-node", transform: `translate(${n.x},${n.y})`, style: onPick ? "cursor:pointer" : "" });
    g.append(svgEl("rect", { width: n.w, height: n.h, rx: 5, fill: "var(--bg-2, #222)", stroke: KIND_COLOR[n.kind] || "#666", "stroke-width": 1.2 }));
    const t = svgEl("text", { x: 8, y: n.h / 2 + 4, fill: "var(--fg, #ddd)", "font-size": 11, "font-family": "var(--mono, monospace)" });
    t.textContent = n.label.length > 24 ? n.label.slice(0, 23) + "…" : n.label;
    g.append(t);
    if (onPick) g.addEventListener("click", () => onPick(n.id));
    svg.append(g);
  }
  container.append(svg);
  container.append(h("div", { class: "form-info", text: `${lay.nodes.length} nodi, ${lay.edges.length} archi · livelli: ${new Set(lay.nodes.map((n) => n.depth)).size}` }));
}

/** Apre il grafo in una finestra modale (usato dai pannelli Kconfig, BitBake e device tree). */
export async function graphModal(title, graph, { onPick } = {}) {
  const { modal } = await import("./ui.js");
  const body = h("div", { class: "graph-wrap" });
  modal({ title, body, width: 900, buttons: [{ label: "Chiudi", primary: true, onClick: (c) => c(true) }] });
  await renderGraph(body, graph, { onPick });
}
