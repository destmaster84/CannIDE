// Layout di un grafo diretto a livelli (per le dipendenze di Kconfig, BitBake e device tree).
// Funzione pura: nessun DOM, cosi' e' verificabile con i test.
"use strict";

/** Assegna un livello a ogni nodo (cammino piu' lungo), resistendo ai cicli. */
function depths(nodes, edges) {
  const ids = new Set(nodes.map((n) => n.id));
  const out = new Map(nodes.map((n) => [n.id, []]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
    out.get(e.from).push(e.to);
    indeg.set(e.to, indeg.get(e.to) + 1);
  }
  const depth = new Map(nodes.map((n) => [n.id, 0]));
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const seen = new Set(queue);
  let guard = 0;
  while (queue.length && guard++ < nodes.length * 8 + 64) {
    const id = queue.shift();
    for (const to of out.get(id)) {
      depth.set(to, Math.max(depth.get(to), depth.get(id) + 1));
      if (!seen.has(to)) { seen.add(to); queue.push(to); }
    }
  }
  // nodi in un ciclo: livello dal numero di archi entranti, per non ammassarli tutti a zero
  for (const n of nodes) if (!seen.has(n.id)) depth.set(n.id, Math.min(6, indeg.get(n.id)));
  return depth;
}

/**
 * Dispone i nodi in colonne per livello e li collega con segmenti ortogonali.
 * Ritorna { nodes: [{id,label,kind,x,y,w,h,depth}], edges: [{from,to,kind,points}], width, height }.
 */
function layout(nodes, edges, opts = {}) {
  const nodeW = opts.nodeW || 168, nodeH = opts.nodeH || 26, gapX = opts.gapX || 56, gapY = opts.gapY || 10, pad = opts.pad || 16;
  const list = (nodes || []).filter((n) => n && n.id);
  const ids = new Set(list.map((n) => n.id));
  const links = (edges || []).filter((e) => e && ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const depth = depths(list, links);
  const cols = new Map();
  for (const n of list) { const d = depth.get(n.id) || 0; if (!cols.has(d)) cols.set(d, []); cols.get(d).push(n); }
  const maxRows = Math.max(1, ...[...cols.values()].map((c) => c.length));
  const height = pad * 2 + maxRows * nodeH + (maxRows - 1) * gapY;
  const placed = new Map();
  const outNodes = [];
  for (const d of [...cols.keys()].sort((a, b) => a - b)) {
    const col = cols.get(d).slice().sort((a, b) => String(a.label || a.id).localeCompare(String(b.label || b.id)));
    const colH = col.length * nodeH + (col.length - 1) * gapY;
    const top = pad + (height - pad * 2 - colH) / 2;
    col.forEach((n, i) => {
      const box = { id: n.id, label: n.label || n.id, kind: n.kind || "", x: pad + d * (nodeW + gapX), y: Math.round(top + i * (nodeH + gapY)), w: nodeW, h: nodeH, depth: d };
      placed.set(n.id, box);
      outNodes.push(box);
    });
  }
  const outEdges = links.map((e) => {
    const a = placed.get(e.from), b = placed.get(e.to);
    const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
    const mx = Math.round((x1 + x2) / 2);
    return { from: e.from, to: e.to, kind: e.kind || "", points: [[x1, y1], [mx, y1], [mx, y2], [x2, y2]] };
  });
  const width = pad * 2 + (Math.max(0, ...[...cols.keys()]) + 1) * nodeW + Math.max(0, ...[...cols.keys()]) * gapX;
  return { nodes: outNodes, edges: outEdges, width, height };
}

/** Raggruppa i nodi per livello, utile per l'elenco testuale accanto al grafo. */
function byDepth(graph) {
  const m = new Map();
  for (const n of graph.nodes) { if (!m.has(n.depth)) m.set(n.depth, []); m.get(n.depth).push(n); }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

module.exports = { layout, depths, byDepth };
