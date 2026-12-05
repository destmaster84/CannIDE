// Pannello «Periferiche» del debugger: registri e campi dei dispositivi, letti dal file SVD del microcontrollore.
import { h, clear, toast } from "./ui.js";
import { S, api, saveSettings } from "./state.js";
import { tr } from "./i18n.js";
import svdLib from "../../lib/svdcore.js";

const P = { mcu: "", root: "", body: null, file: "", list: [], sel: "", regs: [], vals: new Map(), prev: new Map(), open: new Set(), filter: "", err: "", loading: false };
let ctx = { isStopped: () => false, refresh: () => {} };
const hex = (n, w = 8) => "0x" + (BigInt(n) & 0xFFFFFFFFn).toString(16).toUpperCase().padStart(w, "0");
const mcuOf = () => (S.project && S.project.device) || "";

async function load(force) {
  P.err = ""; P.loading = true; draw();
  const saved = (S.settings.svdFiles || {})[mcuOf()] || "";
  const r = await api.invoke("svd:load", { mcu: mcuOf(), root: S.root, file: force || saved });
  P.loading = false;
  if (!r || r.error) { P.err = (r && r.error) || tr("File SVD non leggibile"); P.list = []; P.file = ""; return draw(); }
  P.file = r.file; P.list = r.peripherals;
  if (!P.sel || !P.list.some((p) => p.name === P.sel)) P.sel = (P.list.find((p) => /^GPIOA$|^PORTA$/.test(p.name)) || P.list[0] || {}).name || "";
  await selectPeriph(P.sel);
}
async function pickFile() {
  const f = await api.invoke("dlg:pickFile", { title: tr("File SVD del microcontrollore"), filters: [{ name: "SVD", extensions: ["svd", "xml"] }] });
  if (!f) return;
  if (mcuOf()) saveSettings({ svdFiles: { ...(S.settings.svdFiles || {}), [mcuOf()]: f } });
  await load(f);
}
async function selectPeriph(name) {
  P.sel = name; P.regs = []; P.vals = new Map(); P.open = new Set();
  const r = await api.invoke("svd:periph", { file: P.file, name });
  if (r && !r.error) P.regs = r.registers.map((x) => ({ ...x, addr: r.base + x.offset }));
  await readValues();
}

async function readOne(r) {
  const bytes = Math.max(1, (r.size || 32) / 8);
  const m = await api.invoke("dbg:mem", { addr: hex(r.addr), count: bytes });
  if (!m || m.error || !m.contents) return null;
  const b = (m.contents.match(/../g) || []).map((x) => parseInt(x, 16));
  let v = 0n; for (let i = b.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]);
  return v;
}
/** Legge tutti i registri leggibili: prima un blocco unico (se contiguo e piccolo), poi uno per uno per quelli rimasti. */
async function readValues() {
  P.prev = P.vals; P.vals = new Map();
  if (!ctx.isStopped() || !P.regs.length) return draw();
  const rd = P.regs.filter(svdLib.canRead);
  if (rd.length) {
    const lo = rd[0].addr, last = rd[rd.length - 1], span = last.addr + Math.max(1, last.size / 8) - lo;
    if (span <= 1024) {
      const m = await api.invoke("dbg:mem", { addr: hex(lo), count: span });
      if (m && !m.error && m.contents && m.contents.length >= span * 2) {
        const b = (m.contents.match(/../g) || []).map((x) => parseInt(x, 16));
        for (const r of rd) { let v = 0n; const n = Math.max(1, r.size / 8); for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[r.addr - lo + i] || 0); P.vals.set(r.name, v); }
      }
    }
    for (const r of rd) if (!P.vals.has(r.name)) { const v = await readOne(r); if (v !== null) P.vals.set(r.name, v); }
  }
  draw();
}
async function writeReg(r, value) {
  const n = Math.max(1, r.size / 8); let v = BigInt(value), hx = "";
  for (let i = 0; i < n; i++) { hx += Number(v & 0xFFn).toString(16).padStart(2, "0"); v >>= 8n; }
  const res = await api.invoke("dbg:writeMem", { addr: hex(r.addr), hex: hx });
  if (res && res.error) return toast(res.error, "error");
  await readValues();
}
function fieldEditor(r, f, cur) {
  const val = Number((cur >> BigInt(f.lo)) & ((1n << BigInt(f.width)) - 1n));
  const put = (nv) => writeReg(r, svdLib.withField(r, cur, f.name, nv));
  if (!svdLib.canWrite(r) || /read-only/.test(f.access || "")) return h("span", { class: "pf-val", text: String(val) });
  const keys = Object.keys(f.enums || {});
  if (f.width === 1) return h("input", { type: "checkbox", checked: !!val, on: { change: (e) => put(e.target.checked ? 1 : 0) } });
  if (keys.length) return h("select", { on: { change: (e) => put(Number(e.target.value)) } }, ...(keys.includes(String(val)) ? [] : [h("option", { value: val, text: String(val), selected: true })]), ...keys.map((k) => h("option", { value: k, text: `${k} ${f.enums[k].split(" — ")[0]}`, selected: Number(k) === val })));
  return h("input", { class: "pf-in", value: String(val), on: { keydown: (e) => { if (e.key === "Enter") { const n = Number(e.target.value); if (Number.isFinite(n)) put(n); } } } });
}
function regRows(r) {
  const cur = P.vals.get(r.name), prev = P.prev.get(r.name);
  const changed = cur !== undefined && prev !== undefined && cur !== prev;
  const width = Math.max(2, r.size / 4);
  const row = h("div", { class: "pr-row" + (changed ? " changed" : "") + (P.open.has(r.name) ? " open" : ""), title: r.desc || "", on: { click: () => { P.open.has(r.name) ? P.open.delete(r.name) : P.open.add(r.name); draw(); } } },
    h("span", { class: "pr-name", text: r.name }), h("span", { class: "pr-addr", text: hex(r.addr) }),
    h("span", { class: "pr-val", text: cur === undefined ? (svdLib.canRead(r) ? (ctx.isStopped() ? "—" : "") : tr("(non letto)")) : "0x" + cur.toString(16).toUpperCase().padStart(width, "0") }));
  const out = [row];
  if (P.open.has(r.name)) {
    const box = h("div", { class: "pr-fields" });
    if (!svdLib.canRead(r) && cur === undefined) box.append(h("button", { class: "mini", text: tr("Leggi ora (può avere effetti collaterali)"), on: { click: async (e) => { e.stopPropagation(); const v = await readOne(r); if (v !== null) P.vals.set(r.name, v); draw(); } } }));
    if (cur !== undefined) {
      const raw = h("input", { class: "pf-in", value: "0x" + cur.toString(16).toUpperCase(), disabled: !svdLib.canWrite(r), on: { keydown: (e) => { if (e.key === "Enter") { const n = Number(e.target.value.trim()); if (Number.isFinite(n)) writeReg(r, n); } } } });
      box.append(h("div", { class: "pf-row" }, h("span", { class: "pf-name", text: tr("Valore") }), raw));
      for (const f of [...r.fields].sort((a, b) => b.lo - a.lo)) {
        const fv = Number((cur >> BigInt(f.lo)) & ((1n << BigInt(f.width)) - 1n));
        box.append(h("div", { class: "pf-row", title: f.desc || "" }, h("span", { class: "pf-name", text: f.name }), h("span", { class: "pf-bits", text: f.width === 1 ? `[${f.lo}]` : `[${f.lo + f.width - 1}:${f.lo}]` }), fieldEditor(r, f, cur), f.enums[fv] ? h("span", { class: "pf-enum", text: f.enums[fv].split(" — ")[0] }) : null));
      }
    }
    out.push(box);
  }
  return out;
}
function draw() {
  if (!P.body) return;
  clear(P.body);
  if (!mcuOf() && !P.file) P.body.append(h("div", { class: "empty-panel", text: tr("Progetto senza dispositivo indicato: scegli a mano il file SVD.") }));
  if (P.err) P.body.append(h("div", { class: "warn-note", text: P.err }));
  P.body.append(h("div", { class: "btnrow" }, h("button", { class: "mini", text: P.file ? tr("Cambia SVD…") : tr("Scegli file SVD…"), on: { click: pickFile } }), P.file ? h("span", { class: "pf-file", title: P.file, text: P.file.split(/[\\/]/).pop() }) : null));
  if (P.loading) return P.body.append(h("div", { class: "empty-panel", text: tr("Caricamento…") }));
  if (!P.list.length) return;
  const f = h("input", { class: "filter", placeholder: tr("Filtra periferiche (GPIO, USART, RCC…)"), value: P.filter, on: { input: (e) => { P.filter = e.target.value; drawList(); } } });
  const lst = h("div", { class: "pp-list" });
  const drawList = () => { clear(lst); const q = P.filter.toLowerCase(); for (const p of P.list.filter((x) => !q || x.name.toLowerCase().includes(q))) lst.append(h("div", { class: "pp-item" + (p.name === P.sel ? " sel" : ""), title: p.desc, text: p.name, on: { click: () => selectPeriph(p.name) } })); };
  drawList();
  P.body.append(f, lst);
  const cur = P.list.find((p) => p.name === P.sel);
  if (cur) P.body.append(h("div", { class: "pp-head", text: `${cur.name} — ${hex(cur.base)}${cur.desc ? " — " + cur.desc : ""}` }));
  if (!ctx.isStopped()) P.body.append(h("div", { class: "empty-panel", text: tr("I valori sono disponibili quando il programma è fermo") }));
  const t = h("div", { class: "pr-table" });
  for (const r of P.regs) t.append(...regRows(r));
  P.body.append(t);
}

export function initPeriph(body, c) { P.body = body; ctx = c; draw(); }
/** Chiamata a ogni arresto del programma e all'apertura del pannello. */
export async function refreshPeriph(opened) {
  if (!P.body) return;
  if (P.mcu !== mcuOf() || P.root !== S.root) { resetPeriph(); P.mcu = mcuOf(); P.root = S.root; }
  if (!P.list.length && !P.loading && (mcuOf() || opened)) return load();
  if (P.list.length) return readValues();
  draw();
}
export function resetPeriph() { P.list = []; P.regs = []; P.vals = new Map(); P.prev = new Map(); P.file = ""; P.sel = ""; P.err = ""; draw(); }
