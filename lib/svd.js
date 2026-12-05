// Lettura dei file CMSIS-SVD (descrizione delle periferiche): periferiche, registri, campi e valori simbolici.
// Gestisce derivedFrom, dim/dimIncrement (array), cluster e valori predefiniti di size/access.
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { XMLParser } = require("fast-xml-parser");
const core = require("./svdcore");

const arr = (x) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
const num = (v, d = 0) => {
  if (v === undefined || v === null || v === "") return d;
  const s = String(v).trim();
  if (/^#[01]+$/.test(s)) return parseInt(s.slice(1), 2);
  if (/^0x/i.test(s)) return parseInt(s, 16);
  const n = Number(s);
  return Number.isFinite(n) ? n : d;
};
const txt = (v) => (v === undefined || v === null ? "" : String(v).replace(/\s+/g, " ").trim());

function expandDim(node, base) {
  // dim="4" dimIncrement="0x10" dimIndex="0,1,2,3" o "A-D"; nome con %s
  const dim = num(node.dim, 0);
  if (!dim) return [{ name: txt(node.name), off: base }];
  const inc = num(node.dimIncrement, 0);
  let idx = txt(node.dimIndex);
  let names = [];
  if (idx.includes(",")) names = idx.split(",").map((s) => s.trim());
  else if (/^[A-Za-z]-[A-Za-z]$/.test(idx)) { const a = idx.charCodeAt(0), b = idx.charCodeAt(2); for (let c = a; c <= b; c++) names.push(String.fromCharCode(c)); }
  else if (/^\d+-\d+$/.test(idx)) { const [a, b] = idx.split("-").map(Number); for (let i = a; i <= b; i++) names.push(String(i)); }
  else for (let i = 0; i < dim; i++) names.push(String(i));
  return names.slice(0, dim).map((n, i) => ({ name: txt(node.name).replace(/\[%s\]|%s/, n), off: base + i * inc }));
}

function parseFields(reg) {
  const out = [];
  for (const f of arr(reg.fields && reg.fields.field)) {
    let lo = 0, w = 1;
    if (f.bitOffset !== undefined) { lo = num(f.bitOffset); w = num(f.bitWidth, 1); }
    else if (f.lsb !== undefined) { lo = num(f.lsb); w = num(f.msb) - lo + 1; }
    else if (f.bitRange) { const m = /\[(\d+):(\d+)\]/.exec(String(f.bitRange)); if (m) { lo = Number(m[2]); w = Number(m[1]) - lo + 1; } }
    const enums = {};
    for (const ev of arr(f.enumeratedValues && f.enumeratedValues.enumeratedValue ? f.enumeratedValues.enumeratedValue : [])) {
      if (ev.value !== undefined && !/[xX]/.test(String(ev.value).replace(/^0x/i, ""))) enums[num(ev.value)] = txt(ev.name) + (ev.description ? " — " + txt(ev.description) : "");
    }
    for (const nm of expandDim(f, 0)) out.push({ name: nm.name, lo: lo + nm.off, width: w, access: txt(f.access), desc: txt(f.description), enums });
  }
  return out;
}

function parseRegisters(parent, defaults, baseOff, prefix) {
  const out = [];
  const list = [...arr(parent.register), ...[]];
  for (const r of list) {
    for (const nm of expandDim(r, baseOff + num(r.addressOffset))) {
      out.push({ name: prefix + nm.name, offset: nm.off, size: num(r.size, defaults.size), access: txt(r.access) || defaults.access, readAction: txt(r.readAction), reset: num(r.resetValue, 0), desc: txt(r.description), fields: parseFields(r) });
    }
  }
  for (const c of arr(parent.cluster)) {
    for (const nm of expandDim(c, baseOff + num(c.addressOffset))) out.push(...parseRegisters(c, { size: num(c.size, defaults.size), access: txt(c.access) || defaults.access }, nm.off, prefix + nm.name + "_"));
  }
  return out;
}

/** Analizza il testo SVD. Ritorna {name, peripherals:[{name, base, desc, registers:[...]}]} ordinato per indirizzo. */
function parse(text) {
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, parseAttributeValue: false }).parse(text);
  const dev = doc && doc.device;
  if (!dev) throw new Error("non è un file SVD (manca l'elemento <device>)");
  const defaults = { size: num(dev.size, 32), access: txt(dev.access) || "read-write" };
  const raw = arr(dev.peripherals && dev.peripherals.peripheral);
  const byName = new Map(raw.map((p) => [txt(p.name), p]));
  const memo = new Map();
  const build = (p, seen = new Set()) => {
    const nm = txt(p.name);
    if (memo.has(nm)) return memo.get(nm);
    let regs = [], desc = txt(p.description), group = txt(p.groupName);
    const from = p["@_derivedFrom"];
    if (from && byName.has(from) && !seen.has(from)) { const b = build(byName.get(from), new Set([...seen, nm])); regs = b.registers; desc = desc || b.desc; group = group || b.group; }
    const own = parseRegisters(p.registers || {}, { size: num(p.size, defaults.size), access: txt(p.access) || defaults.access }, 0, "");
    if (own.length) regs = own;
    const o = { name: nm, base: num(p.baseAddress), desc, group, registers: regs };
    memo.set(nm, o);
    return o;
  };
  const peripherals = [];
  for (const p of raw) for (const x of expandDim(p, num(p.baseAddress))) { const b = build(p); peripherals.push({ ...b, name: x.name, base: x.off }); }
  peripherals.sort((a, b) => a.base - b.base || a.name.localeCompare(b.name));
  for (const p of peripherals) p.registers.sort((a, b) => a.offset - b.offset);
  return { name: txt(dev.name), peripherals };
}

/** Punteggio di somiglianza tra un MCU (STM32F407VG) e il nome di un file SVD (STM32F407, STM32F7x6, STM32L4x6): 'x' vale come jolly. */
function matchScore(mcu, file) {
  const m = String(mcu).toUpperCase().replace(/\.SVD$/i, ""), f = String(file).toUpperCase().replace(/\.SVD$/i, "");
  let n = 0;
  for (let i = 0; i < f.length && i < m.length; i++) { if (f[i] === m[i] || (f[i] === "X" && /\d/.test(m[i]))) n++; else break; }
  return n === f.length ? n + 100 : n; // il file coincide interamente col prefisso dell'MCU: meglio
}
function bestSvd(mcu, files) {
  let best = null, bs = 0;
  for (const f of files) { const s = matchScore(mcu, path.basename(f)); if (s > bs || (s === bs && best && path.basename(f).length < path.basename(best).length)) { best = f; bs = s; } }
  return bs >= 105 ? best : null;
}

/** Cartelle in cui cercare i file SVD (impostazione, progetto, CubeCLT/CubeIDE, cartella utente). */
function searchDirs({ root, settingDir, env = process.env, home = os.homedir(), platform = process.platform, exists = fs.existsSync, list = (d) => fs.readdirSync(d) } = {}) {
  const dirs = [];
  const add = (d) => { if (d && exists(d) && !dirs.includes(d)) dirs.push(d); };
  add(settingDir); if (root) { add(path.join(root, ".cannide", "svd")); add(path.join(root, "svd")); }
  add(path.join(home, ".cannide", "svd"));
  const stRoots = platform === "win32" ? [env["ProgramFiles"] && path.join(env["ProgramFiles"], "STMicroelectronics"), "C:\\ST"] : ["/opt/st", path.join(home, "st"), "/opt/ST"];
  for (const r of stRoots.filter(Boolean)) {
    if (!exists(r)) continue;
    let sub = []; try { sub = list(r); } catch (e) { sub = []; }
    for (const s of sub) { add(path.join(r, s, "STMicroelectronics_CMSIS_SVD")); add(path.join(r, s, "STM32CubeCLT", "STMicroelectronics_CMSIS_SVD")); }
  }
  return dirs;
}
function findSvd(mcu, dirs, list = (d) => fs.readdirSync(d)) {
  for (const d of dirs) { let f = []; try { f = list(d).filter((x) => /\.svd$/i.test(x)); } catch (e) { continue; } const b = bestSvd(mcu, f); if (b) return path.join(d, b); }
  return null;
}

module.exports = { parse, ...core, matchScore, bestSvd, searchDirs, findSvd };
