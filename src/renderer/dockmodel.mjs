// Modello puro del layout dei pannelli agganciabili: zone side (barra laterale Debug), right, bottom, float.

export const ZONES = ["side", "right", "bottom", "float"];
export const ZONE_LABEL = { side: "Barra laterale", right: "Pannello destro", bottom: "Pannello inferiore", float: "Finestra mobile" };

/** Layout iniziale: ogni pannello nella sua zona di partenza (home), nell'ordine dato. */
export function defaultLayout(panels) {
  const l = { side: [], right: [], bottom: [], float: {}, rightWidth: 340, floatZ: [] };
  for (const p of panels) (l[p.home] || l.side).push(p.id);
  return l;
}

export const zoneOf = (l, id) => (l.float[id] ? "float" : ["side", "right", "bottom"].find((z) => l[z].includes(id)) || null);

const clone = (l) => JSON.parse(JSON.stringify(l));
const clampRect = (r) => ({ x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), w: Math.max(220, Math.round(r.w)), h: Math.max(120, Math.round(r.h)) });

/**
 * Sposta un pannello. canonical = ordine originale dei pannelli (per rimetterli al loro posto nella barra laterale).
 * opts: {index, rect}. Ritorna un nuovo layout (immutabile).
 */
export function move(layout, id, zone, canonical = [], opts = {}) {
  if (!ZONES.includes(zone)) throw new Error("zona sconosciuta: " + zone);
  const l = clone(layout);
  for (const z of ["side", "right", "bottom"]) l[z] = l[z].filter((x) => x !== id);
  delete l.float[id]; l.floatZ = (l.floatZ || []).filter((x) => x !== id);
  if (zone === "float") { l.float[id] = clampRect(opts.rect || { x: 120, y: 120, w: 420, h: 320 }); l.floatZ.push(id); return l; }
  const arr = l[zone];
  if (opts.index !== undefined && opts.index >= 0 && opts.index <= arr.length) arr.splice(opts.index, 0, id);
  else if (zone === "side") {                      // posizione canonica fra i pannelli rimasti
    const rank = (x) => { const i = canonical.indexOf(x); return i < 0 ? 1e9 : i; };
    let at = arr.findIndex((x) => rank(x) > rank(id)); if (at < 0) at = arr.length; arr.splice(at, 0, id);
  } else arr.push(id);
  return l;
}

export function setFloatRect(layout, id, rect) { if (!layout.float[id]) return layout; const l = clone(layout); l.float[id] = clampRect(rect); return l; }
export function raise(layout, id) { if (!layout.float[id]) return layout; const l = clone(layout); l.floatZ = (l.floatZ || []).filter((x) => x !== id); l.floatZ.push(id); return l; }
export const setRightWidth = (layout, w) => ({ ...clone(layout), rightWidth: Math.max(200, Math.min(900, Math.round(w))) });

/** Rende valido un layout salvato: elimina pannelli sconosciuti e duplicati, aggiunge i mancanti nella zona di partenza. */
export function sanitize(saved, panels) {
  const known = new Map(panels.map((p) => [p.id, p]));
  const l = defaultLayout([]);
  const seen = new Set();
  const take = (id) => { if (!known.has(id) || seen.has(id)) return false; seen.add(id); return true; };
  if (saved && typeof saved === "object") {
    for (const z of ["side", "right", "bottom"]) if (Array.isArray(saved[z])) for (const id of saved[z]) if (take(id)) l[z].push(id);
    if (saved.float && typeof saved.float === "object") for (const [id, r] of Object.entries(saved.float)) if (r && typeof r === "object" && take(id)) { l.float[id] = clampRect({ x: +r.x || 0, y: +r.y || 0, w: +r.w || 420, h: +r.h || 320 }); }
    if (Number.isFinite(saved.rightWidth)) l.rightWidth = Math.max(200, Math.min(900, Math.round(saved.rightWidth)));
  }
  for (const p of panels) if (!seen.has(p.id)) l[p.home || "side"].push(p.id);
  l.floatZ = Object.keys(l.float);
  return l;
}
