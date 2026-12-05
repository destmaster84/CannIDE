// Pannelli agganciabili singolarmente: barra laterale (Debug), pannello destro, pannello inferiore (schede) o finestra mobile.
// I pannelli sono elementi <details> gia' esistenti: vengono solo spostati nel DOM, quindi le funzioni di rendering non cambiano.
import { h, contextMenu } from "./ui.js";
import { S, saveSettings, registerCommand, runCommand } from "./state.js";
import { addDockTab, removeDockTab, showPanel, dockTabEl } from "./panels.js";
import * as M from "./dockmodel.mjs";

const panels = new Map();           // id -> {id,title,home,el,onShow,sideOpen}
let layout = null;
let H = null;                        // {side, right, rightRes, floatLayer, main, bottom}
let saveT = null;

export const getLayout = () => layout;
export const panelIds = () => [...panels.keys()];
export const zoneOfPanel = (id) => (layout ? M.zoneOf(layout, id) : null);
const canonical = () => [...panels.keys()];
const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => saveSettings({ dock: layout }), 250); };

export function initDock(hosts) {
  H = hosts;
  H.right = h("div", { id: "dock-right", style: { display: "none" } });
  H.rightRes = h("div", { id: "res-r", class: "resizer v", style: { display: "none" } });
  H.floatLayer = h("div", { id: "float-layer" });
  H.main.append(H.rightRes, H.right);
  document.body.append(H.floatLayer);
  let drag = null;
  H.rightRes.addEventListener("mousedown", (e) => {
    e.preventDefault(); drag = true; document.body.classList.add("dragging");
    const mv = (ev) => { const r = H.main.getBoundingClientRect(); layout = M.setRightWidth(layout, r.right - ev.clientX); H.right.style.width = layout.rightWidth + "px"; };
    const up = () => { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); document.body.classList.remove("dragging"); persist(); };
    document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
  });
  void drag;
  layout = M.defaultLayout([]);
}

/** Registra un pannello (details con summary). home: zona iniziale. onShow(zone): chiamata dopo ogni spostamento/visualizzazione. */
export function registerPanel({ id, title, label, home = "side", el, body, onShow }) {
  const p = { id, body: body || el.querySelector(".sec-body"), title, label: label || title.charAt(0) + title.slice(1).toLowerCase(), home, el, onShow, sideOpen: el.open };
  panels.set(id, p);
  const summary = el.querySelector("summary");
  if (summary) {
    summary.classList.add("dock-sum");
    const btn = h("span", { class: "dock-btn", title: "Sposta questo pannello (anche trascinando il titolo)", text: "⋮", on: { click: (e) => { e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); moveMenu(id, r.left, r.bottom); } } });
    summary.append(btn);
    summary.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); moveMenu(id, e.clientX, e.clientY); });
    startDragOn(summary, id);
  }
  el.addEventListener("toggle", () => { const z = zoneOfPanel(id); if (z === "side" || z === "right") p.sideOpen = el.open; });
}

/** Da chiamare dopo aver registrato i pannelli: legge il layout salvato e lo applica. */
export function applyDock(saved) {
  layout = M.sanitize(saved !== undefined ? saved : S.settings.dock, [...panels.values()].map((p) => ({ id: p.id, home: p.home })));
  render();
}

function render() {
  if (!H) return;
  // 1) togli tutto dalle zone speciali
  for (const p of panels.values()) { const z = M.zoneOf(layout, p.id); if (z !== "bottom") removeDockTab("dock-" + p.id); }
  while (H.floatLayer.firstChild) H.floatLayer.firstChild.remove();
  // 2) barra laterale e pannello destro
  for (const id of layout.side) place(id, H.side);
  for (const id of layout.right) place(id, H.right);
  const hasRight = layout.right.length > 0;
  H.right.style.display = hasRight ? "" : "none"; H.rightRes.style.display = hasRight ? "" : "none";
  H.right.style.width = layout.rightWidth + "px";
  // 3) basso: una scheda per pannello
  for (const id of layout.bottom) {
    const p = panels.get(id); if (!p) continue;
    let wrap = document.getElementById("dockbody-" + id);
    if (!wrap) wrap = h("div", { id: "dockbody-" + id, class: "dockwrap" });
    wrap.append(p.body);
    if (p.el.parentNode) p.el.remove();
    if (!dockTabEl("dock-" + id)) addDockTab("dock-" + id, p.label, wrap);
  }
  // 4) finestre mobili
  for (const id of Object.keys(layout.float)) floatWindow(id);
  for (const p of panels.values()) { const z = M.zoneOf(layout, p.id); if (z === "side" || z === "right") p.el.open = p.sideOpen; p.body.dataset.zone = z; if (p.onShow) try { p.onShow(z); } catch (e) { /* il pannello si aggiorna al prossimo evento */ } }
}
function place(id, host) { const p = panels.get(id); if (!p) return; if (p.body.parentNode !== p.el) p.el.append(p.body); host.append(p.el); }

function floatWindow(id) {
  const p = panels.get(id); if (!p) return;
  const r = layout.float[id];
  const wrap = h("div", { class: "dockwrap" }, p.body);
  if (p.el.parentNode) p.el.remove();
  const title = h("div", { class: "fw-title" }, h("span", { class: "fw-name", text: p.label }), h("span", { class: "spacer" }),
    h("span", { class: "fw-btn", title: "Sposta in…", text: "⋮", on: { click: (e) => { const b = e.currentTarget.getBoundingClientRect(); moveMenu(id, b.left, b.bottom); } } }),
    h("span", { class: "fw-btn", title: "Riaggancia al posto originale", text: "✕", on: { click: () => dockTo(id, p.home === "float" ? "side" : p.home) } }));
  const win = h("div", { class: "float-win", dataset: { panel: id }, style: { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" } }, title, h("div", { class: "fw-body" }, wrap));
  win.addEventListener("mousedown", () => { layout = M.raise(layout, id); H.floatLayer.append(win); }, true);
  title.addEventListener("mousedown", (e) => {
    if (e.target.closest(".fw-btn")) return;
    e.preventDefault(); document.body.classList.add("dragging");
    const sx = e.clientX, sy = e.clientY, ox = win.offsetLeft, oy = win.offsetTop; let overlay = null, zone = null;
    win.style.pointerEvents = "none"; // cosi' elementFromPoint vede le zone sotto la finestra
    const mv = (ev) => {
      win.style.left = Math.max(0, Math.min(innerWidth - 80, ox + ev.clientX - sx)) + "px"; win.style.top = Math.max(0, Math.min(innerHeight - 40, oy + ev.clientY - sy)) + "px";
      zone = zoneAt(ev.clientX, ev.clientY);
      if (!zone) { if (overlay) { overlay.remove(); overlay = null; } return; }
      if (!overlay) { overlay = h("div", { class: "dock-drop" }); document.body.append(overlay); }
      const r = zoneRect(zone); Object.assign(overlay.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" }); overlay.dataset.zone = zone;
    };
    const up = (ev) => {
      document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); document.body.classList.remove("dragging");
      win.style.pointerEvents = ""; if (overlay) overlay.remove();
      if (zone) dockTo(id, zone, { index: insertIndex(zone, id, ev.clientY) }); // rilasciata su una zona: si aggancia
      else saveRect(id, win);
    };
    document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
  });
  title.addEventListener("contextmenu", (e) => { e.preventDefault(); moveMenu(id, e.clientX, e.clientY); });
  if (typeof ResizeObserver !== "undefined") { let first = true; new ResizeObserver(() => { if (first) { first = false; return; } saveRect(id, win); }).observe(win); }
  H.floatLayer.append(win);
}
function saveRect(id, win) { if (!layout.float[id]) return; layout = M.setFloatRect(layout, id, { x: win.offsetLeft, y: win.offsetTop, w: win.offsetWidth, h: win.offsetHeight }); persist(); }

/** Sposta un pannello in una zona. */
export function dockTo(id, zone, opts = {}) {
  const p = panels.get(id); if (!p || !layout) return;
  const before = M.zoneOf(layout, id);
  if (before === "side" || before === "right") p.sideOpen = p.el.open;
  if (zone === "float" && !opts.rect) { const n = Object.keys(layout.float).length; opts = { ...opts, rect: { x: 360 + n * 28, y: 110 + n * 28, w: 460, h: 340 } }; }
  layout = M.move(layout, id, zone, canonical(), opts);
  render(); persist();
  if (zone === "bottom") { if (id === "plot" && H.bottom.offsetHeight < 330) H.bottom.style.height = "340px"; showPanel("dock-" + id); }
}
export function resetDock() { layout = M.sanitize(null, [...panels.values()].map((p) => ({ id: p.id, home: p.home }))); for (const p of panels.values()) p.sideOpen = true; render(); saveSettings({ dock: layout }); }

/** Rende visibile un pannello, ovunque si trovi. */
export function revealPanel(id) {
  const p = panels.get(id); if (!p) return;
  const z = zoneOfPanel(id);
  if (z === "side") { S.fn.showSide("debug"); p.el.open = true; p.sideOpen = true; }
  else if (z === "right") { p.el.open = true; p.sideOpen = true; if (p.onShow) p.onShow(z); }
  else if (z === "bottom") { if (id === "plot" && H.bottom.offsetHeight < 330) H.bottom.style.height = "340px"; showPanel("dock-" + id); }
  else if (z === "float") { layout = M.raise(layout, id); const w = H.floatLayer.querySelector(`[data-panel="${id}"]`); if (w) H.floatLayer.append(w); }
  if (p.onShow) try { p.onShow(z); } catch (e) { /* niente */ }
}

function moveMenu(id, x, y) {
  const p = panels.get(id); const cur = zoneOfPanel(id);
  const item = (z) => ({ label: (cur === z ? "● " : "    ") + M.ZONE_LABEL[z], disabled: cur === z, run: () => dockTo(id, z) });
  contextMenu(x, y, [{ label: "«" + p.label + "»", disabled: true }, "-", item("side"), item("right"), item("bottom"), item("float"), "-", { label: "Ripristina il layout predefinito dei pannelli", run: resetDock }]);
}

// zona di aggancio sotto il puntatore (null = nessuna: la finestra resta mobile)
function zoneAt(x, y) {
  const at = document.elementFromPoint(x, y);
  const mr = H.main.getBoundingClientRect(), br = H.bottom.getBoundingClientRect();
  if (at && at.closest("#dock-right")) return "right";
  if (at && at.closest("#sidebar")) return "side";
  if (at && at.closest("#bottom")) return "bottom";
  if (x > mr.right - 90) return "right";
  if (y > br.top && y < br.bottom) return "bottom";
  return null;
}
function zoneRect(zone) {
  if (zone === "side") return H.sidebar.getBoundingClientRect();
  if (zone === "bottom") return H.bottom.getBoundingClientRect();
  if (layout.right.length) return H.right.getBoundingClientRect();
  const m = H.main.getBoundingClientRect();
  return { left: m.right - 340, top: m.top, width: 340, height: m.height };
}
// indice di inserimento fra i pannelli di una zona (prima o dopo quello sotto il puntatore)
function insertIndex(zone, id, y) {
  if (zone !== "side" && zone !== "right") return undefined;
  const ids = (zone === "side" ? layout.side : layout.right).filter((x) => x !== id);
  for (let i = 0; i < ids.length; i++) { const r = panels.get(ids[i]).el.getBoundingClientRect(); if (y < r.top + Math.min(r.height, 30)) return i; }
  return ids.length;
}

// ---------- trascinamento del titolo verso una zona ----------
function startDragOn(handle, id) {
  handle.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.target.closest(".dock-btn")) return;
    const sx = e.clientX, sy = e.clientY; let active = false, ghost = null, overlay = null, target = null;
    const targetAt = (x, y) => { const z = zoneAt(x, y); return z ? { zone: z } : { zone: "float", rect: { x: Math.max(0, x - 120), y: Math.max(0, y - 14), w: 460, h: 340 } }; };
    const mv = (ev) => {
      if (!active) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        active = true; document.body.classList.add("dragging");
        ghost = h("div", { class: "dock-ghost", text: panels.get(id).label }); overlay = h("div", { class: "dock-drop" });
        document.body.append(ghost, overlay);
      }
      ghost.style.left = ev.clientX + 12 + "px"; ghost.style.top = ev.clientY + 8 + "px";
      target = targetAt(ev.clientX, ev.clientY);
      const rect = target.zone === "float" ? { left: target.rect.x, top: target.rect.y, width: target.rect.w, height: target.rect.h } : zoneRect(target.zone);
      Object.assign(overlay.style, { left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px" });
      overlay.dataset.zone = target.zone;
    };
    const up = (ev) => {
      document.removeEventListener("mousemove", mv, true); document.removeEventListener("mouseup", up, true);
      if (!active) return;
      document.body.classList.remove("dragging");
      ghost.remove(); overlay.remove();
      const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });         // il rilascio non deve aprire/chiudere il pannello
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (!target) return;
      const index = insertIndex(target.zone, id, ev.clientY);
      dockTo(id, target.zone, { index, rect: target.rect });
    };
    document.addEventListener("mousemove", mv, true); document.addEventListener("mouseup", up, true);
  });
}

export function registerDockCommands() {
  for (const p of panels.values()) registerCommand("panel.show." + p.id, "Pannello: mostra «" + p.label + "»", () => revealPanel(p.id));
  registerCommand("panel.reset", "Pannelli: ripristina il layout predefinito", resetDock);
  for (const [z, l] of [["right", "nel pannello destro"], ["bottom", "nel pannello inferiore"], ["float", "in una finestra mobile"]]) registerCommand("panel.all." + z, "Pannelli di debug: sposta tutti " + l, () => { for (const id of panels.keys()) dockTo(id, z); });
  void runCommand;
}
