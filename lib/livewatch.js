// Live watch: lettura periodica di variabili MENTRE il programma gira.
//
// Come funziona: quando il programma e' fermo (o con una breve pausa) gdb risolve ogni espressione in un "layout"
// (indirizzo, dimensione, tipo, membri di strutture, elementi di array). Poi la memoria viene letta direttamente
// senza passare da gdb:
//   - "procmem": /proc/<pid>/mem (programmi locali su Linux)
//   - "openocd": porta TCL di OpenOCD (microcontrollori e SoC: legge a CPU in marcia)
//   - "halt":    pausa/lettura/continua (ripiego opzionale, intrusivo: gdbserver, QEMU, Windows)
//   - "gdb":     lettura tramite gdb quando il programma e' fermo
"use strict";
const fs = require("fs");
const { formatScalar, formatArray, numericOf } = require("./valfmt");

/** Classifica un tipo C (output di ptype) in {kind, signed}. */
function classifyType(typeStr, size) {
  const t = String(typeStr).replace(/\s+/g, " ").trim();
  if (/\*/.test(t)) return { kind: "ptr", signed: false };
  if (/\b(float|double)\b/.test(t)) return { kind: "float", signed: true };
  if (/^(const |volatile )*(_Bool|bool)$/.test(t)) return { kind: "bool", signed: false };
  if (/^(const |volatile )*enum\b/.test(t)) return { kind: "enum", signed: true };
  if (/\bchar\b/.test(t) && !/\bunsigned\b/.test(t)) return { kind: "char", signed: !/\bunsigned\b/.test(t) };
  if (/\bchar\b/.test(t)) return { kind: "char", signed: false };
  if (/\bunsigned\b|\buint\d*_t\b/.test(t)) return { kind: "uint", signed: false };
  return { kind: size && size > 8 ? "uint" : "int", signed: true };
}

const stripQualifiers = (t) => t.replace(/\b(const|volatile)\b/g, "").replace(/\s+/g, " ").trim();
const isStructType = (t) => /^(const |volatile )*(struct|union)\b/.test(t);
const arrayDims = (t) => { const m = /((?:\[\d+\])+)\s*$/.exec(t); return m ? m[1].match(/\d+/g).map(Number) : null; };

/**
 * Risolve un'espressione in un layout leggibile direttamente dalla memoria.
 * gdb: oggetto con typeOf/sizeOf/addressOf/createVar/varChildren/pathExpr/deleteVar.
 */
async function resolveLayout(gdb, expr, opts = {}) {
  const { maxElems = 64, maxDepth = 3, depth = 0 } = opts;
  let type, size;
  try { type = stripQualifiers(await gdb.typeOf(expr)); size = await gdb.sizeOf(expr); } catch (e) { return { expr, kind: "unresolved", error: e.message.slice(0, 120) }; }
  const addr = await gdb.addressOf(expr);
  if (!addr) return { expr, type, size, kind: "unresolved", error: "senza indirizzo in memoria (registro o valore temporaneo)" };
  const base = { expr, type, size, addr };

  if (isStructType(type)) {
    const dims = arrayDims(type);
    if (!dims) {
      if (depth >= maxDepth) return { ...base, kind: "opaque" };
      const v = await gdb.createVar(expr);
      let kids = [];
      try { kids = await gdb.varChildren(v.name); } finally { await gdb.deleteVar(v.name); }
      const fields = [];
      for (const k of kids) {
        const fe = await gdb.pathExpr(k.name).catch(() => `(${expr}).${k.exp}`);
        fields.push({ name: k.exp, layout: await resolveLayout(gdb, fe, { ...opts, depth: depth + 1 }) });
      }
      return { ...base, kind: "struct", fields };
    }
  }
  const dims = arrayDims(type);
  if (dims) {
    const elemType = stripQualifiers(type.replace(/(\[\d+\])+\s*$/, "").trim());
    const total = dims.reduce((a, b) => a * b, 1);
    if (isStructType(elemType)) {
      const items = [];
      for (let i = 0; i < Math.min(total, 16); i++) items.push(await resolveLayout(gdb, `(${expr})[${i}]`, { ...opts, depth: depth + 1 }));
      return { ...base, kind: "structarray", count: total, items };
    }
    const elemSize = total ? Math.floor(size / total) : size;
    return { ...base, kind: "array", count: total, elemSize, enc: classifyType(elemType, elemSize), elemType, maxElems };
  }
  return { ...base, kind: "scalar", enc: classifyType(type, size) };
}

/** Quanti byte servono per leggere tutto il layout in un colpo solo. */
const spanOf = (l) => (l.kind === "unresolved" ? 0 : l.size);

const hexToBig = (a) => BigInt(a);

/** Decodifica un layout da un buffer che comincia a `l.addr`. Ritorna {exp, type, text, children?}. */
function decodeLayout(l, buf, fmt = "natural", ctx = {}) {
  const base = ctx.base !== undefined ? ctx.base : hexToBig(l.addr || "0x0");
  const off = l.addr ? Number(hexToBig(l.addr) - base) : 0;
  const name = ctx.name || l.expr;
  const out = { exp: name, type: l.type || "" };
  if (l.kind === "unresolved") return { ...out, text: "<" + (l.error || "non disponibile") + ">", error: true };
  if (off < 0 || off + l.size > buf.length) return { ...out, text: "<lettura incompleta>", error: true };
  const slice = buf.subarray(off, off + l.size);
  switch (l.kind) {
    case "scalar": return { ...out, text: formatScalar(slice, fmt, { kind: l.enc.kind, signed: l.enc.signed }), raw: slice.toString("hex"), num: numericOf(slice, { kind: l.enc.kind, signed: l.enc.signed }) };
    case "opaque": return { ...out, text: "{…}" };
    case "array": {
      const text = formatArray(slice, l.elemSize || 1, fmt, { kind: l.enc.kind, signed: l.enc.signed }, 256);
      const children = [];
      for (let i = 0; i < Math.min(l.count, l.maxElems || 64); i++) { const sl = slice.subarray(i * l.elemSize, (i + 1) * l.elemSize); children.push({ exp: `[${i}]`, type: l.elemType, text: formatScalar(sl, fmt, { kind: l.enc.kind, signed: l.enc.signed }), num: numericOf(sl, { kind: l.enc.kind, signed: l.enc.signed }) }); }
      return { ...out, text, children: l.count > 1 || fmt !== "ascii" ? children : undefined };
    }
    case "struct": {
      const children = l.fields.map((f) => decodeLayout(f.layout, buf, fmt, { base, name: f.name }));
      return { ...out, text: "{" + children.map((c) => `${c.exp} = ${c.text}`).join(", ") + "}", children };
    }
    case "structarray": {
      const children = l.items.map((it, i) => decodeLayout(it, buf, fmt, { base, name: `[${i}]` }));
      return { ...out, text: "{" + children.map((c) => c.text).join(", ") + (l.count > l.items.length ? ", …" : "") + "}", children };
    }
    default: return { ...out, text: "?" };
  }
}

// ---------- lettori di memoria ----------
class ProcMemReader {
  constructor(pid) { this.pid = pid; this.name = "procmem"; this.fd = null; }
  static supported() { return process.platform === "linux"; }
  open() { this.fd = fs.openSync(`/proc/${this.pid}/mem`, "r"); return this; }
  async read(addr, size) {
    if (this.fd === null) this.open();
    const buf = Buffer.alloc(size);
    const n = fs.readSync(this.fd, buf, 0, size, BigInt(addr));
    if (n !== size) throw new Error("lettura parziale della memoria del processo");
    return buf;
  }
  close() { if (this.fd !== null) { try { fs.closeSync(this.fd); } catch (e) { /* ignorato */ } this.fd = null; } }
}
class OpenOcdReader {
  constructor(tcl) { this.tcl = tcl; this.name = "openocd"; }
  read(addr, size) { return this.tcl.readBytes(addr, size); }
  close() { this.tcl.close(); }
}
class GdbReader {
  constructor(gdb) { this.gdb = gdb; this.name = "gdb"; }
  async read(addr, size) {
    const r = await this.gdb.readMemory(addr, size);
    return Buffer.from(r.contents || "", "hex");
  }
  close() { /* niente */ }
}

/**
 * Gestore dei live watch. `host` e' l'oggetto che conosce la sessione (DebugController):
 *   host.gdb, host.state ("running"|"stopped"), host.reader (lettore diretto o null),
 *   host.withHalt(fn) (pausa breve + ripresa), host.emitUpdate(list)
 */
class LiveWatcher {
  constructor(host, { intervalMs = 250 } = {}) {
    this.host = host; this.items = new Map(); this.seq = 0; this.timer = null; this.intervalMs = intervalMs; this.busy = false; this.haltSampling = false; this.lastKey = ""; this.mode = "idle";
  }
  list() { return [...this.items.values()].map((i) => ({ id: i.id, expr: i.expr, fmt: i.fmt })); }
  async add(expr, fmt = "natural") {
    const it = { id: ++this.seq, expr, fmt, layout: null, node: null, err: null };
    this.items.set(it.id, it);
    await this._resolveIfPossible(it);
    this._ensureTimer();
    await this.tick(true);
    return { id: it.id };
  }
  remove(id) { this.items.delete(id); if (!this.items.size) this._stopTimer(); this._push(true); }
  setFormat(id, fmt) { const it = this.items.get(id); if (it) { it.fmt = fmt; this.tick(true); } }
  clear() { this.items.clear(); this._stopTimer(); this._push(true); }
  setInterval(ms) { this.intervalMs = Math.min(Math.max(Number(ms) || 250, 50), 5000); if (this.timer) { this._stopTimer(); this._ensureTimer(); } }
  setHaltSampling(on) { this.haltSampling = !!on; }
  _ensureTimer() { if (!this.timer && this.items.size) this.timer = setInterval(() => this.tick(false), this.intervalMs); }
  _stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
  stop() { this._stopTimer(); this.items.clear(); this.lastKey = ""; }

  async _resolveIfPossible(it) {
    const h = this.host;
    if (!h.gdb || !h.gdb.alive) return;
    const resolve = async () => { it.layout = await resolveLayout(h.gdb, it.expr); it.err = it.layout.kind === "unresolved" ? it.layout.error : null; };
    try {
      if (h.state === "stopped") await resolve();
      else if (h.canHalt()) await h.withHalt(resolve);
      else it.err = "in attesa del primo arresto del programma";
    } catch (e) { it.err = e.message.slice(0, 120); }
  }
  /** Chiamato dopo ogni arresto: gli indirizzi dei locali cambiano con i frame. */
  async reresolve() { for (const it of this.items.values()) await this._resolveIfPossible(it); await this.tick(true); }

  async tick(force) {
    if (this.busy || !this.items.size) return;
    const h = this.host;
    if (!h.gdb || !h.gdb.alive) return;
    this.busy = true;
    try {
      let reader = null;
      if (h.state === "running") { reader = h.reader || null; this.mode = reader ? reader.name : this.haltSampling ? "halt" : "none"; } else { reader = new GdbReader(h.gdb); this.mode = "gdb"; }
      const todo = [...this.items.values()];
      const read = async (rd) => {
        for (const it of todo) {
          if (!it.layout && h.state === "stopped") { try { it.layout = await resolveLayout(h.gdb, it.expr); it.err = it.layout.kind === "unresolved" ? it.layout.error : null; } catch (e) { it.err = e.message.slice(0, 120); } }
          if (!it.layout || it.layout.kind === "unresolved") { it.node = { exp: it.expr, text: "<" + (it.err || "non disponibile") + ">", error: true, type: it.layout ? it.layout.type : "" }; continue; }
          try { const buf = await rd.read(it.layout.addr, spanOf(it.layout)); it.node = decodeLayout(it.layout, buf, it.fmt); it.node.exp = it.expr; it.err = null; }
          catch (e) { it.node = { exp: it.expr, text: "<" + e.message.slice(0, 80) + ">", error: true, type: it.layout.type }; }
        }
      };
      if (h.state === "running" && !reader) {
        if (this.haltSampling && h.canHalt()) await h.withHalt(async () => { await read(new GdbReader(h.gdb)); }); else for (const it of todo) it.node = { exp: it.expr, text: it.layout ? "<lettura live non disponibile: abilita il campionamento con pausa>" : "<in attesa del primo arresto>", error: true, type: it.layout ? it.layout.type : "" };
      } else await read(reader);
      this._push(force);
    } catch (e) { /* il prossimo giro riprova */ } finally { this.busy = false; }
  }

  snapshot() { return { mode: this.mode, intervalMs: this.intervalMs, haltSampling: this.haltSampling, items: [...this.items.values()].map((i) => ({ id: i.id, expr: i.expr, fmt: i.fmt, node: i.node || { exp: i.expr, text: i.err ? "<" + i.err + ">" : "…" } })) }; }
  _push(force) {
    const snap = this.snapshot();
    const key = JSON.stringify(snap);
    if (!force && key === this.lastKey) {
      // nulla è cambiato: l'albero dell'osservazione non va ridisegnato, ma il grafico deve continuare a ricevere
      // campioni (in pausa i valori restano uguali e senza questo segnale la traccia si fermava).
      this.host.emitTick(snap);
      return;
    }
    this.lastKey = key;
    this.host.emitUpdate(snap);
  }
}

module.exports = { classifyType, resolveLayout, decodeLayout, ProcMemReader, OpenOcdReader, GdbReader, LiveWatcher };
