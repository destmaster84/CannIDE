// Sessione di debug basata su GDB/MI: esecuzione, breakpoint, stack, variabili (varobj), registri, memoria.
"use strict";
const { spawn } = require("./spawnx");
const { EventEmitter } = require("events");
const { parseLine, quote } = require("./gdbmi");

class GdbSession extends EventEmitter {
  constructor({ gdbPath = "gdb", cwd, env, extraArgs = [] } = {}) {
    super();
    this.token = 0;
    this.pending = new Map();
    this.buf = "";
    this.alive = false;
    this.state = "idle"; // idle | running | stopped | exited
    this.proc = spawn(gdbPath, ["--interpreter=mi3", "-q", ...extraArgs], { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.alive = true;
    this.proc.stdout.setEncoding("utf8");
    this.proc.stderr.setEncoding("utf8");
    this.proc.stdout.on("data", (d) => this._data(d));
    this.proc.stderr.on("data", (d) => this.emit("log", d));
    this.proc.on("error", (e) => { this.alive = false; this.emit("exit", -1, e); this._failAll(e.code === "ENOENT" ? `gdb non trovato: ${gdbPath}` : e.message); });
    this.proc.on("close", (code) => { this.alive = false; this.state = "exited"; this._failAll("gdb terminato"); this.emit("exit", code); });
    this.proc.stdin.on("error", () => {});
  }

  _failAll(msg) { for (const [, p] of this.pending) p.reject(new Error(msg)); this.pending.clear(); }

  _data(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, "");
      this.buf = this.buf.slice(i + 1);
      this._line(line);
    }
  }

  _line(line) {
    const r = parseLine(line);
    if (!r) { if (line.length) this.emit("program-output", line + "\n"); return; }
    switch (r.type) {
      case "result": {
        const p = this.pending.get(r.token);
        if (p) { this.pending.delete(r.token); r.cls === "error" ? p.reject(new Error(r.data.msg || "errore gdb")) : p.resolve(r); }
        if (r.cls === "running") { this.state = "running"; this.emit("running", r.data); }
        break;
      }
      case "exec":
        if (r.cls === "running") { this.state = "running"; this.emit("running", r.data); }
        else if (r.cls === "stopped") this._stopped(r.data);
        break;
      case "console": if (this._cap) this._cap.push(r.text); else this.emit("console", r.text); break;
      case "log": this.emit("log", r.text); break;
      case "target": this.emit("target", r.text); break;
      case "notify": this.emit("notify", r); break;
      default: break;
    }
  }

  _stopped(d) {
    const reason = d.reason || "";
    if (/^exited/.test(reason)) { this.state = "exited"; const code = d["exit-code"] !== undefined ? parseInt(d["exit-code"], 8) : 0; this.emit("exited", { reason, code, signal: d["signal-name"] }); return; }
    this.state = "stopped";
    this.emit("stopped", { reason, frame: d.frame || null, thread: d["thread-id"] || "1", signal: d["signal-name"] || null, bkpt: d.bkptno || null });
  }

  /** Invia un comando MI e attende il record di risultato. */
  cmd(text, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      if (!this.alive) return reject(new Error("gdb non attivo"));
      const t = ++this.token;
      const timer = timeoutMs ? setTimeout(() => { this.pending.delete(t); reject(new Error("timeout: " + text.split(" ")[0])); }, timeoutMs) : null;
      this.pending.set(t, { resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.proc.stdin.write(`${t}${text}\n`);
    });
  }

  async init() {
    for (const c of ["-gdb-set mi-async on", "-gdb-set confirm off", "-gdb-set pagination off", "-gdb-set breakpoint pending on", "-gdb-set print pretty off", "-gdb-set disassembly-flavor intel"]) await this.cmd(c).catch(() => {});
  }
  loadFile(path) { return this.cmd(`-file-exec-and-symbols ${quote(path)}`); }
  setArgs(args) { return args ? this.cmd(`-exec-arguments ${args}`) : Promise.resolve(); }
  setCwd(dir) { return this.cmd(`-environment-cd ${quote(dir)}`); }
  async connect(target, kind = "remote") { return this.cmd(`-target-select ${kind} ${target}`, 20000); }
  console(text) { return this.cmd(`-interpreter-exec console ${quote(text)}`, 60000); }

  // esecuzione
  run() { return this.cmd("-exec-run"); }
  cont() { return this.cmd("-exec-continue"); }
  next() { return this.cmd("-exec-next"); }
  step() { return this.cmd("-exec-step"); }
  nexti() { return this.cmd("-exec-next-instruction"); }
  stepi() { return this.cmd("-exec-step-instruction"); }
  finish() { return this.cmd("-exec-finish"); }
  interrupt() { return this.cmd("-exec-interrupt --all", 5000); }

  // breakpoint
  /** Inserisce un breakpoint riga. Prova il percorso completo (con / ), poi il solo nome del file: gdb confronta il nome con quello nei simboli DWARF,
   *  che puo' avere maiuscole, barre o percorso relativo diversi (frequente su Windows). */
  async insertBreak(file, line, cond) {
    const fwd = String(file).replace(/\\/g, "/");
    const base = fwd.split("/").pop();
    const attempts = [fwd];
    if (base && base !== fwd) attempts.push(base);
    let pending = null, lastErr = null;
    for (const src of attempts) {
      try {
        const r = await this.cmd(`-break-insert -f ${cond ? "-c " + quote(cond) + " " : ""}--source ${quote(src)} --line ${line}`);
        const b = r.data.bkpt || null;
        if (b && !b.pending) { if (pending) await this.deleteBreak(pending.number).catch(() => {}); return b; }
        if (b && !pending) pending = b; // non risolto: riprova col nome breve
        else if (b) await this.deleteBreak(b.number).catch(() => {});
      } catch (e) { lastErr = e; }
    }
    if (pending) return pending; // resta in sospeso (verra' risolto se il codice viene caricato dopo)
    throw lastErr || new Error("breakpoint non inserito");
  }
  /** Logpoint: gdb stampa il messaggio e prosegue da solo (nessun arresto visibile). */
  async insertLogpoint(file, line, log, cond) {
    const { toPrintf } = require("./logpoint");
    const { fmt, args } = toPrintf(log);
    const fwd = String(file).replace(/\\/g, "/");
    let lastErr = null;
    for (const src of [fwd, fwd.split("/").pop()]) {
      try {
        const cli = `dprintf ${src}:${line},"${fmt}"${args.length ? "," + args.join(",") : ""}`;
        await this.cmd(`-interpreter-exec console ${quote(cli)}`);
        const n = (await this.cmd("-data-evaluate-expression $bpnum")).data.value;
        if (cond) await this.cmd(`-break-condition ${n} ${cond}`);
        return { number: n, pending: false, line };
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("logpoint non inserito");
  }
  /** Watchpoint sui dati: mode "w" (scrittura), "r" (lettura), "a" (accesso). */
  async insertWatch(expr, mode) {
    const r = await this.cmd(`-break-watch ${mode === "r" ? "-r " : mode === "a" ? "-a " : ""}${quote(expr)}`);
    return r.data.wpt || r.data.hw_awpt || r.data.hw_rwpt || r.data.bkpt || null;
  }
  insertBreakFunc(fn) { return this.cmd(`-break-insert -f ${fn}`).then((r) => r.data.bkpt); }
  async tempBreakMain() { try { await this.cmd("-break-insert -t -f main"); } catch (e) { /* senza main */ } }
  deleteBreak(n) { return this.cmd(`-break-delete ${n}`); }

  // stato
  async frames() { const r = await this.cmd("-stack-list-frames"); return (r.data.stack || []).map((f) => (f.frame ? f.frame : f)); }
  selectFrame(n) { return this.cmd(`-stack-select-frame ${n}`); }
  selectThread(id) { return this.cmd(`-thread-select ${Number(id) || 1}`); }
  async threads() { const r = await this.cmd("-thread-info"); return { current: r.data["current-thread-id"], threads: r.data.threads || [] }; }

  async createVar(expr) {
    const r = await this.cmd(`-var-create - * ${quote(expr)}`);
    return { name: r.data.name, value: r.data.value, type: r.data.type, numchild: Number(r.data.numchild || 0) };
  }
  async varChildren(name) {
    const r = await this.cmd(`-var-list-children --all-values ${name}`);
    return (r.data.children || []).map((c) => { const v = c.child || c; return { name: v.name, exp: v.exp, value: v.value, type: v.type, numchild: Number(v.numchild || 0) }; });
  }
  deleteVar(name) { return this.cmd(`-var-delete ${name}`).catch(() => {}); }
  assignVar(name, value) { return this.cmd(`-var-assign ${name} ${quote(value)}`); }
  /** File sorgente noti ai simboli di debug del programma caricato (vuoto se non ci sono simboli). */
  async sourceFiles() {
    try { const r = await this.cmd("-file-list-exec-source-files"); return (r.data.files || []).map((x) => x.fullname || x.file).filter(Boolean); } catch (e) { return []; }
  }
  async localNames() { const r = await this.cmd("-stack-list-variables --no-values"); return (r.data.variables || []).map((v) => v.name); }
  async evaluate(expr) { const r = await this.cmd(`-data-evaluate-expression ${quote(expr)}`); return r.data.value; }

  async registers() {
    const names = (await this.cmd("-data-list-register-names")).data["register-names"] || [];
    const vals = (await this.cmd("-data-list-register-values x")).data["register-values"] || [];
    return vals.map((v) => ({ name: names[Number(v.number)] || "r" + v.number, value: v.value })).filter((r) => r.name);
  }
  async readMemory(addr, count) {
    const r = await this.cmd(`-data-read-memory-bytes ${addr} ${count}`);
    const m = (r.data.memory || [])[0];
    return m ? { begin: m.begin, contents: m.contents } : { begin: addr, contents: "" };
  }

  // ---- valori formattati, tipi, indirizzi (usati da watch e live watch) ----
  /** Esegue un comando della console gdb e ne ritorna il testo (senza mostrarlo nella console dell'utente). I comandi sono serializzati. */
  capture(text, timeoutMs = 15000) {
    const run = async () => {
      this._cap = [];
      try { await this.cmd(`-interpreter-exec console ${quote(text)}`, timeoutMs); return this._cap.join(""); }
      finally { this._cap = null; }
    };
    const next = (this._capQ || Promise.resolve()).then(run, run);
    this._capQ = next.catch(() => {});
    return next;
  }
  /** Valore di un'espressione con un formato gdb (x d u o t c f s ...): funziona anche per array, strutture e puntatori. */
  async formatted(expr, letter) { return (await this.capture(`output/${letter} ${expr}`)).trim(); }
  async typeOf(expr) { const t = (await this.capture(`ptype ${expr}`)).trim(); return t.replace(/^type = /, ""); }
  async sizeOf(expr) { return Number(await this.evaluate(`sizeof(${expr})`)); }
  /** Indirizzo di un lvalue come stringa esadecimale, o null. */
  async addressOf(expr) { try { const v = await this.evaluate(`&(${expr})`); const m = /0x[0-9a-fA-F]+/.exec(v); return m ? m[0] : null; } catch (e) { return null; } }
  async pathExpr(varName) { const r = await this.cmd(`-var-info-path-expression ${varName}`); return r.data.path_expr; }
  setVarFormat(name, fmt) { return this.cmd(`-var-set-format ${name} ${fmt}`); }
  async varValue(name) { const r = await this.cmd(`-var-evaluate-expression ${name}`); return r.data.value; }
  async inferiorPid() {
    try { const r = await this.cmd("-list-thread-groups"); const g = (r.data.groups || []).find((x) => x.pid); return g ? Number(g.pid) : null; } catch (e) { return null; }
  }

  // ---- breakpoint avanzati ----
  breakEnable(n, on) { return this.cmd(`-break-${on ? "enable" : "disable"} ${n}`); }
  breakCondition(n, cond) { return this.cmd(`-break-condition ${n}${cond ? " " + cond : ""}`); }
  breakIgnore(n, count) { return this.cmd(`-break-after ${n} ${Math.max(0, Number(count) || 0)}`); }
  /** "Esegui fino al cursore": breakpoint temporaneo + continua. */
  async runTo(file, line) {
    const fwd = String(file).replace(/\\/g, "/");
    await this.cmd(`-break-insert -t -f --source ${quote(fwd)} --line ${line}`);
    return this.cont();
  }
  attach(pid) { return this.cmd(`-target-attach ${Number(pid)}`, 30000); }
  detach() { return this.cmd("-target-detach").catch(() => {}); }
  setEnv(k, v) { return this.cmd(`-gdb-set environment ${k}=${v}`); }
  setVar(name, value) { return this.cmd(`-gdb-set ${name} ${value}`); }
  /** Disassembla un intervallo [start, end) (espressioni gdb). Ritorna [{address, func, offset, inst}]. */
  async disassemble(start, end) {
    const r = await this.cmd(`-data-disassemble -s ${quote(start)} -e ${quote(end)} -- 0`);
    return (r.data.asm_insns || []).map((x) => { const i = x.insn || x; return { address: i.address, func: i["func-name"] || "", offset: i.offset || "", inst: i.inst }; });
  }
  async pc() { const r = await this.evaluate("$pc"); const m = /0x[0-9a-fA-F]+/.exec(r); return m ? m[0] : null; }
  /** Scrive byte in memoria (hex senza prefisso). */
  writeMemory(addr, hex) { return this.cmd(`-data-write-memory-bytes ${addr} ${hex}`); }

  async quit() {
    if (!this.alive) return;
    try { await this.cmd("-gdb-exit", 1500); } catch (e) { /* ignorato */ }
    setTimeout(() => { if (this.alive) this.proc.kill(); }, 500);
  }
  kill() { if (this.alive) this.proc.kill(); }
}

module.exports = { GdbSession };
