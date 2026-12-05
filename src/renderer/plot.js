// Grafico in tempo reale dei live watch: ogni variabile numerica (anche campo di struct o elemento di array) puo' diventare una traccia.
import { h, clear, toast } from "./ui.js";
import { S, api, saveSettings } from "./state.js";
import { Series, computeRange, niceTicks, fmtTick, decimate, toCsv, PALETTE } from "./plotdata.mjs";

const WINDOWS = [[5, "5 s"], [10, "10 s"], [30, "30 s"], [60, "1 min"], [120, "2 min"], [300, "5 min"], [600, "10 min"]];
export const P = { tracks: new Map(), cfg: { windowS: 30, yAuto: true, ymin: -1, ymax: 1, step: false, norm: false }, paused: false, tPause: 0, hover: null, body: null, canvas: null, legend: null, raf: 0, timer: 0, t0: Date.now() };

const saveTracks = () => saveSettings({ plotKeys: [...P.tracks.values()].map((t) => ({ key: t.key, color: t.color, visible: t.visible })), plotCfg: P.cfg });
const nextColor = () => { const used = new Set([...P.tracks.values()].map((t) => t.color)); return PALETTE.find((c) => !used.has(c)) || PALETTE[P.tracks.size % PALETTE.length]; };
export const plotHas = (key) => P.tracks.has(key);

export function plotAdd(key, opts = {}) {
  if (!key || P.tracks.has(key)) return false;
  P.tracks.set(key, { key, s: new Series(), color: opts.color || nextColor(), visible: opts.visible !== false, last: null });
  saveTracks(); renderLegend(); schedule(); return true;
}
export function plotRemove(key) { if (P.tracks.delete(key)) { saveTracks(); renderLegend(); schedule(); } }
export function plotClear() { for (const t of P.tracks.values()) { t.s.clear(); t.last = null; } P.t0 = Date.now(); renderLegend(); schedule(); }

/** Foglie numeriche (chiave, valore) di un nodo live, con la stessa regola di denominazione usata per le chiavi. */
export function numericLeaves(node, key = node.exp, out = []) {
  if (!node) return out;
  if (node.num !== undefined && node.num !== null && !node.children) out.push({ key, num: node.num });
  for (const c of node.children || []) numericLeaves(c, key + (String(c.exp).startsWith("[") ? c.exp : "." + c.exp), out);
  return out;
}

/** Riceve lo snapshot del live watch (evento "live"). */
export const plotRedraw = () => schedule();
export function plotFeed(snap, now = Date.now()) {
  if (!snap || !snap.items || !P.tracks.size) return;
  let any = false;
  for (const it of snap.items) {
    if (!it.node) continue;
    for (const l of numericLeaves({ ...it.node, exp: it.expr })) {
      const t = P.tracks.get(l.key);
      if (t) { t.s.push(now, l.num); t.last = l.num; any = true; }
    }
  }
  if (any) { schedule(); updateValues(); }
}

// ---------- interfaccia ----------
export function initPlot(body) {
  P.body = body;
  const sv = S.settings.plotCfg; if (sv && typeof sv === "object") Object.assign(P.cfg, sv);
  for (const t of S.settings.plotKeys || []) if (t && t.key && !P.tracks.has(t.key)) P.tracks.set(t.key, { key: t.key, s: new Series(), color: t.color || nextColor(), visible: t.visible !== false, last: null });
  clear(body);
  const sel = h("select", { class: "mini-sel", title: "Finestra temporale", on: { change: (e) => { P.cfg.windowS = Number(e.target.value); saveTracks(); schedule(); } } }, ...WINDOWS.map(([v, l]) => h("option", { value: v, text: l, selected: v === P.cfg.windowS })));
  const chk = (label, key, title, after) => h("label", { class: "chk", title }, h("input", { type: "checkbox", checked: !!P.cfg[key], on: { change: (e) => { P.cfg[key] = e.target.checked; saveTracks(); if (after) after(); schedule(); } } }), label);
  const num = (key) => h("input", { class: "plot-num", type: "number", step: "any", value: P.cfg[key], on: { change: (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) { P.cfg[key] = v; saveTracks(); schedule(); } } } });
  P.pauseBtn = h("button", { class: "mini", text: "⏸ Pausa", title: "Congela la vista (i campioni continuano a essere registrati)", on: { click: togglePause } });
  const tools = h("div", { class: "plot-tools" }, sel, chk("Y auto", "yAuto", "Scala verticale automatica", () => { yBox.style.display = P.cfg.yAuto ? "none" : ""; }), chk("a scalino", "step", "Mantieni il valore fino al campione successivo"), chk("normalizza", "norm", "Ogni traccia scalata da 0 a 100% per confrontare grandezze diverse"), P.pauseBtn,
    h("button", { class: "mini", text: "Pulisci", on: { click: plotClear } }), h("button", { class: "mini", text: "PNG", title: "Salva il grafico come immagine", on: { click: exportPng } }), h("button", { class: "mini", text: "CSV", title: "Salva i dati come CSV", on: { click: exportCsvFile } }));
  const yBox = h("div", { class: "plot-tools", style: { display: P.cfg.yAuto ? "none" : "" } }, h("span", { text: "Y da" }), num("ymin"), h("span", { text: "a" }), num("ymax"));
  P.legend = h("div", { class: "plot-legend" });
  P.canvas = h("canvas", { class: "plot-canvas" });
  P.host = h("div", { class: "plot-host" }, P.canvas);
  body.append(h("div", { class: "plot-wrap" }, tools, yBox, P.legend, P.host));
  P.canvas.addEventListener("mousemove", (e) => { const r = P.canvas.getBoundingClientRect(); P.hover = { x: e.clientX - r.left, y: e.clientY - r.top }; schedule(); });
  P.canvas.addEventListener("mouseleave", () => { P.hover = null; schedule(); });
  P.canvas.addEventListener("wheel", (e) => { e.preventDefault(); const i = WINDOWS.findIndex((w) => w[0] === P.cfg.windowS); const j = Math.max(0, Math.min(WINDOWS.length - 1, i + (e.deltaY > 0 ? 1 : -1))); P.cfg.windowS = WINDOWS[j][0]; sel.value = String(P.cfg.windowS); saveTracks(); schedule(); }, { passive: false });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => schedule()).observe(P.host);
  P.timer = setInterval(() => { if (!P.paused && visible()) schedule(); }, 200);
  renderLegend(); schedule();
}
const visible = () => !!(P.canvas && P.canvas.offsetParent !== null);
function togglePause() { P.paused = !P.paused; P.tPause = Date.now(); P.pauseBtn.textContent = P.paused ? "▶ Riprendi" : "⏸ Pausa"; schedule(); }

function renderLegend() {
  if (!P.legend) return;
  clear(P.legend);
  if (!P.tracks.size) { P.legend.append(h("div", { class: "empty-panel", text: "Tasto destro su una variabile numerica dell'Osservazione live → «Aggiungi al grafico»" })); return; }
  for (const t of P.tracks.values()) {
    const val = h("span", { class: "plot-val mono", dataset: { key: t.key }, text: t.last === null ? "—" : fmtNum(t.last) });
    P.legend.append(h("div", { class: "plot-chip", dataset: { key: t.key } },
      h("input", { type: "checkbox", checked: t.visible, title: "Mostra/nascondi", on: { change: (e) => { t.visible = e.target.checked; saveTracks(); schedule(); } } }),
      h("span", { class: "plot-sw", style: { background: t.color }, title: "Cambia colore", on: { click: () => { const i = PALETTE.indexOf(t.color); t.color = PALETTE[(i + 1) % PALETTE.length]; saveTracks(); renderLegend(); schedule(); } } }),
      h("span", { class: "plot-name", text: t.key, title: t.key }), val,
      h("span", { class: "plot-x", title: "Rimuovi dal grafico", text: "✕", on: { click: () => plotRemove(t.key) } })));
  }
}
function updateValues() { if (!P.legend) return; for (const t of P.tracks.values()) { const el = P.legend.querySelector(`.plot-val[data-key="${CSS.escape(t.key)}"]`); if (el) el.textContent = t.last === null ? "—" : fmtNum(t.last); } }
const fmtNum = (v) => (Number.isInteger(v) ? String(v) : Math.abs(v) >= 1000 ? v.toFixed(1) : String(Number(v.toPrecision(5))));

function schedule() { if (P.raf) return; P.raf = requestAnimationFrame(() => { P.raf = 0; draw(); }); }

const css = (n, d) => (getComputedStyle(document.body).getPropertyValue(n).trim() || d);
export function draw(target = P.canvas, size) {
  const c = target; if (!c) return;
  const dpr = size ? 1 : window.devicePixelRatio || 1;
  const cw = size ? size.w : P.host.clientWidth, ch = size ? size.h : P.host.clientHeight;
  if (cw < 40 || ch < 40) return;
  if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) { c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); if (!size) { c.style.width = cw + "px"; c.style.height = ch + "px"; } }
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const bg = css("--bg-editor", "#282c34"), fg = css("--fg", "#abb2bf"), dim = css("--fg-dim", "#7d8594"), grid = "rgba(128,128,128,.22)";
  g.fillStyle = bg; g.fillRect(0, 0, cw, ch);
  const L = 56, R = 10, T = 8, B = 22, pw = cw - L - R, ph = ch - T - B;
  const tEnd = P.paused ? P.tPause : Date.now(), win = P.cfg.windowS * 1000, t0 = tEnd - win;
  const list = [...P.tracks.values()].filter((t) => t.visible);
  const norm = P.cfg.norm;
  const ranges = new Map();
  let range;
  if (norm) { for (const t of list) ranges.set(t.key, computeRange([t.s], t0, tEnd, 0.05)); range = { min: 0, max: 1 }; }
  else range = P.cfg.yAuto ? computeRange(list.map((t) => t.s), t0, tEnd) : { min: P.cfg.ymin, max: Math.max(P.cfg.ymax, P.cfg.ymin + 1e-9) };
  const X = (t) => L + ((t - t0) / win) * pw, Y = (v) => T + (1 - (v - range.min) / (range.max - range.min)) * ph;
  g.font = "11px " + (css("--ui", "sans-serif"));
  g.textBaseline = "middle"; g.lineWidth = 1;
  const yt = niceTicks(range.min, range.max, Math.max(2, Math.floor(ph / 40)));
  g.textAlign = "right";
  for (const v of yt.ticks) { const y = Math.round(Y(v)) + 0.5; g.strokeStyle = grid; g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke(); g.fillStyle = dim; g.fillText(norm ? Math.round(v * 100) + "%" : fmtTick(v, yt.step), L - 6, y); }
  const tstep = niceTicks(0, P.cfg.windowS, Math.max(2, Math.floor(pw / 90))).step;
  g.textAlign = "center"; g.textBaseline = "top";
  for (let s = 0; s <= P.cfg.windowS + 1e-9; s += tstep) { const t = tEnd - s * 1000, x = Math.round(X(t)) + 0.5; if (x < L - 1) continue; g.strokeStyle = grid; g.beginPath(); g.moveTo(x, T); g.lineTo(x, T + ph); g.stroke(); g.fillStyle = dim; g.fillText(s === 0 ? "ora" : "-" + Number(s.toFixed(2)) + " s", Math.min(Math.max(x, L + 14), L + pw - 14), T + ph + 5); }
  g.strokeStyle = dim; g.strokeRect(L + 0.5, T + 0.5, pw, ph);
  g.save(); g.beginPath(); g.rect(L, T, pw, ph); g.clip();
  for (const t of list) {
    let pts = t.s.window(t0, tEnd);
    if (!pts.length) continue;
    const rg = norm ? ranges.get(t.key) : null;
    const yy = (v) => (rg ? Y((v - rg.min) / (rg.max - rg.min)) : Y(v));
    const lastP = pts[pts.length - 1];
    if (lastP[0] < tEnd) pts = pts.concat([[tEnd, lastP[1]]]);       // mantiene l'ultimo valore fino a "ora"
    pts = decimate(pts, t0, tEnd, Math.max(2, Math.floor(pw)));
    g.strokeStyle = t.color; g.lineWidth = 1.6; g.lineJoin = "round"; g.beginPath();
    let ly = 0;
    pts.forEach((p, i) => { const x = X(p[0]), y = yy(p[1]); if (i === 0) g.moveTo(x, y); else { if (P.cfg.step) g.lineTo(x, ly); g.lineTo(x, y); } ly = y; });
    g.stroke();
  }
  g.restore();
  if (P.hover && !size && P.hover.x >= L && P.hover.x <= L + pw) {
    const tx = t0 + ((P.hover.x - L) / pw) * win;
    g.strokeStyle = fg; g.globalAlpha = 0.5; g.beginPath(); g.moveTo(Math.round(P.hover.x) + 0.5, T); g.lineTo(Math.round(P.hover.x) + 0.5, T + ph); g.stroke(); g.globalAlpha = 1;
    const rows = list.map((t) => ({ t, v: t.s.valueAt(tx) })).filter((r) => r.v !== null);
    if (rows.length) {
      const lines = [`${((tx - tEnd) / 1000).toFixed(2)} s`, ...rows.map((r) => `${r.t.key}: ${fmtNum(r.v)}`)];
      g.font = "11px " + css("--mono", "monospace");
      const w = Math.max(...lines.map((l) => g.measureText(l).width)) + 22, hh = lines.length * 15 + 8;
      let bx = P.hover.x + 12; if (bx + w > L + pw) bx = P.hover.x - w - 12;
      const by = Math.min(Math.max(T + 4, P.hover.y), T + ph - hh);
      g.fillStyle = "rgba(20,22,26,.92)"; g.fillRect(bx, by, w, hh); g.strokeStyle = dim; g.strokeRect(bx + 0.5, by + 0.5, w, hh);
      g.textAlign = "left"; g.textBaseline = "middle";
      lines.forEach((l, i) => { if (i) { g.fillStyle = rows[i - 1].t.color; g.fillRect(bx + 6, by + 4 + i * 15 + 3, 6, 6); } g.fillStyle = "#e6e6e6"; g.fillText(l, bx + (i ? 16 : 6), by + 4 + i * 15 + 7); });
    }
  }
}

// ---------- esportazione ----------
async function exportPng() {
  const cv = document.createElement("canvas");
  draw(cv, { w: 1100, h: 520 });
  const file = await api.invoke("dlg:saveAs", "grafico-live.png");
  if (!file) return;
  const r = await api.invoke("file:saveBase64", { file, b64: cv.toDataURL("image/png").split(",")[1] });
  toast(r && r.error ? r.error : "Grafico salvato", r && r.error ? "error" : "info");
}
export function csvText() { const named = {}; for (const t of P.tracks.values()) named[t.key] = t.s; return toCsv(named, { t0: P.t0 }); }
async function exportCsvFile() {
  if (![...P.tracks.values()].some((t) => t.s.length)) return toast("Nessun campione da salvare", "warn");
  const file = await api.invoke("dlg:saveAs", "grafico-live.csv");
  if (!file) return;
  const r = await api.invoke("fs:write", { file, text: csvText() });
  toast(r && r.error ? r.error : "CSV salvato", r && r.error ? "error" : "info");
}
