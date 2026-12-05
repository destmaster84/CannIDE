// Sessione di debug interattiva con MDB (Microchip Debugger, quello di MPLAB X).
// MDB non parla GDB/MI: è un interprete di comandi su stdin/stdout, quindi la sessione scrive comandi e legge
// l'output riga per riga, ricavando da lì lo stato (in esecuzione / fermo / terminato).
"use strict";

const { spawn } = require("./spawnx");
const { EventEmitter } = require("events");
const { execFile } = require("child_process");

const WIN = process.platform === "win32";
const killTree = (p) => { if (!p || !p.pid) return; if (WIN) execFile("taskkill", ["/pid", String(p.pid), "/T", "/F"], () => {}); else { try { p.kill("SIGTERM"); } catch (e) { /* già terminato */ } } };

const bad = (s) => /[\r\n\0]/.test(String(s));
const safe = (v, what) => { const s = String(v ?? "").trim(); if (bad(s)) throw new Error(`${what}: caratteri non ammessi`); return s; };

/** Strumenti MDB (codici usati da MPLAB X) con l'etichetta mostrata all'utente. */
const TOOLS = [
  ["sim", "Simulatore (nessun hardware)"],
  ["PK5", "PICkit 5"], ["PK4", "PICkit 4"], ["PK3", "PICkit 3"],
  ["ICD5", "MPLAB ICD 5"], ["ICD4", "MPLAB ICD 4"], ["ICD3", "MPLAB ICD 3"],
  ["SNAP", "MPLAB Snap"], ["ICE4", "MPLAB ICE 4"],
];

const FIELDS = [
  { key: "path", label: "Eseguibile MDB (vuoto = mdb nel PATH)", def: "" },
  { key: "device", label: "Dispositivo (es. PIC16F877A, PIC18F47Q10, dsPIC33FJ128MC802)", def: "PIC16F877A" },
  { key: "tool", label: "Strumento", select: TOOLS.map(([v]) => v), def: "sim" },
  { key: "hex", label: "File .hex/.elf da programmare (vuoto = solo debug di ciò che è già sul dispositivo)", def: "" },
  { key: "stopAtMain", label: "Fermati all'inizio di main", check: true, def: true },
];

const defaults = () => Object.fromEntries(FIELDS.map((f) => [f.key, f.def]));

/** Configurazione di debug per DebugController; lancia Error se i valori non sono validi. */
function buildConfig(params = {}, opt = {}) {
  const p = { ...defaults(), ...params };
  const platform = opt.platform || process.platform;
  const device = safe(p.device, "dispositivo");
  if (!/^[A-Za-z0-9]{4,24}$/.test(device)) throw new Error("dispositivo non valido (es. PIC16F877A)");
  const tool = safe(p.tool, "strumento") || "sim";
  if (!TOOLS.some(([v]) => v === tool)) throw new Error("strumento non valido");
  const hex = safe(p.hex, "file da programmare");
  if (hex && !/\.(hex|elf)$/i.test(hex)) throw new Error("il file da programmare deve essere .hex o .elf");
  return {
    type: "mdb",
    mdb: { path: safe(p.path, "eseguibile") || (platform === "win32" ? "mdb.bat" : "mdb"), device, tool, hex, stopAtMain: p.stopAtMain !== false },
    probe: { id: "mdb", params: p },
  };
}

/** Sessione MDB: comandi su stdin, output su stdout, stato ricavato dalle righe. */
class MdbSession extends EventEmitter {
  constructor({ path: exe = "mdb", cwd, env, args = [] } = {}) {
    super();
    this.exe = exe; this.cwd = cwd; this.env = env; this.args = args;
    this.proc = null; this.alive = false; this.buf = ""; this.state = "idle";
  }

  start() {
    const proc = spawn(this.exe, this.args, { cwd: this.cwd, env: this.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.proc = proc;
    this.alive = true;
    const feed = (d) => this._feed(d.toString());
    proc.stdout.on("data", feed);
    proc.stderr.on("data", feed);
    proc.on("error", (e) => { this.alive = false; this.emit("exit", null, e); });
    proc.on("close", (code) => { this.alive = false; this.emit("exit", code, null); });
    return this;
  }

  _feed(text) {
    this.emit("console", text);
    this.buf += text;
    const lines = this.buf.split(/\r?\n/);
    this.buf = lines.pop() || "";
    for (const l of lines) this._line(l);
  }

  _line(l) {
    const t = l.trim();
    if (!t) return;
    if (/^(Running|Continuing)\b/i.test(t)) { if (this.state !== "running") { this.state = "running"; this.emit("running"); } return; }
    if (/^(Stopped|Halted)\b/i.test(t) || /Breakpoint\s+\d+\s+hit/i.test(t) || /^\s*PC:\s*0x/i.test(t)) {
      if (this.state !== "stopped") { this.state = "stopped"; this.emit("stopped", { reason: /Breakpoint/i.test(t) ? "breakpoint-hit" : "halt", raw: t }); }
      return;
    }
    if (/Program\s+exited|exited\s+with\s+code|Target\s+reset/i.test(t)) { this.emit("exited", { raw: t }); return; }
  }

  /** Invia un comando (una riga). */
  send(cmd) {
    const c = String(cmd ?? "").replace(/[\r\n]+/g, " ").trim();
    if (!c) return Promise.resolve("");
    if (!this.alive || !this.proc || !this.proc.stdin.writable) return Promise.reject(new Error("sessione MDB non attiva"));
    this.emit("console", `$ ${c}\n`);
    this.proc.stdin.write(c + "\n");
    return Promise.resolve(c);
  }

  /** Attende il prompt «>» di MDB: è l'unico segnale affidabile che il comando è stato eseguito. */
  waitPrompt(timeoutMs = 20000) {
    return new Promise((res) => {
      let done = false;
      const finish = (ok) => { if (done) return; done = true; clearTimeout(timer); this.off("console", on); res(ok); };
      const on = (t) => { if (String(t).includes(">")) finish(true); };
      const timer = setTimeout(() => finish(false), timeoutMs);
      this.on("console", on);
    });
  }

  /** Invia un comando e attende il prompt (o, se non arriva, che l'output si stabilizzi). */
  async cmd(c, { settleMs = 400, timeoutMs = 20000 } = {}) {
    await this.send(c);
    const ok = await this.waitPrompt(timeoutMs);
    if (!ok) await this.settle({ settleMs, timeoutMs: 2000 });
    return "";
  }

  settle({ settleMs = 400, timeoutMs = 15000 } = {}) {
    return new Promise((res) => {
      let last = Date.now();
      const onData = () => { last = Date.now(); };
      this.on("console", onData);
      const t0 = Date.now();
      const tick = setInterval(() => {
        const quiet = Date.now() - last;
        if (quiet >= settleMs || Date.now() - t0 > timeoutMs) { clearInterval(tick); this.off("console", onData); res(); }
      }, 50);
      tick.unref && tick.unref();
    });
  }

  /** Invia un comando e restituisce l'output prodotto (MDB non ha un prompt interrogabile). */
  async capture(c, opts) {
    let out = "";
    const on = (t) => { out += t; };
    this.on("console", on);
    try { await this.cmd(c, opts); } finally { this.off("console", on); }
    // toglie l'eco del comando che la sessione scrive nel log
    return out.split(/\r?\n/).filter((l) => !/^\$\s/.test(l)).join("\n").trim();
  }

  stop() {
    if (!this.proc) return;
    try { if (this.proc.stdin.writable) this.proc.stdin.write("quit\n"); } catch (e) { /* già chiuso */ }
    const p = this.proc;
    setTimeout(() => killTree(p), 800).unref();
    this.alive = false;
  }
}

module.exports = { TOOLS, FIELDS, defaults, buildConfig, MdbSession };
