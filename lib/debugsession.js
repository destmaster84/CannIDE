// Controllore di debug: avvia gdb (nativo, gdbserver o OpenOCD), coordina breakpoint, variabili e stato verso l'interfaccia.
"use strict";
const faults = require("./faults");
const fs = require("fs");
const path = require("path");
const { findInPath } = require("./toolchain");
const { execFile } = require("child_process");
const { spawn } = require("./spawnx"); // gestisce i .bat/.cmd su Windows (xsdb.bat, ...)
const { EventEmitter } = require("events");
const { GdbSession } = require("./gdb");
const { inspectExecutable } = require("./exeinfo");
const { GDB_LETTER } = require("./valfmt");
const { LiveWatcher, ProcMemReader, OpenOcdReader } = require("./livewatch");
const { OpenOcdTcl } = require("./openocd");
const { MdbSession } = require("./mdb");
const net = require("net");
const norm = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
const baseOf = (p) => norm(p).split("/").pop();

const WIN = process.platform === "win32";
const freePort = () => new Promise((res) => { const sv = net.createServer(); sv.listen(0, "127.0.0.1", () => { const p = sv.address().port; sv.close(() => res(p)); }); });
const killTree = (p) => { if (!p || !p.pid) return; if (WIN) execFile("taskkill", ["/pid", String(p.pid), "/T", "/F"], () => {}); else { try { p.kill("SIGTERM"); } catch (e) { /* già terminato */ } } };

/**
 * Cartella "bin" di STM32CubeProgrammer, richiesta da ST-LINK_gdbserver con -cp.
 * Ordine: variabili d'ambiente, installazione di CubeIDE/CubeCLT, PATH, cartelle standard ST.
 */
let cubeBinCache;
function cubeProgrammerBin({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  if (cubeBinCache !== undefined && env === process.env) return cubeBinCache;
  const has = (d) => !!d && exists(path.join(d, platform === "win32" ? "STM32_Programmer_CLI.exe" : "STM32_Programmer_CLI"));
  const cands = [];
  for (const k of ["STM32_CUBEPROGRAMMER", "CUBEPROGRAMMER_PATH", "STM32CUBEPROGRAMMER_PATH"]) if (env[k]) cands.push(env[k], path.join(env[k], "bin"));
  try { for (const ide of require("./cubeide").detectCubeIde({ platform, env, exists })) cands.push(ide.programmerBin); } catch (e) { /* cubeide non disponibile */ }
  const inPath = findInPath("STM32_Programmer_CLI", env.PATH || env.Path || "", platform, exists);
  if (inPath) cands.push(path.dirname(inPath));
  const home = env.USERPROFILE || env.HOME || "";
  if (platform === "win32") cands.push("C:/Program Files/STMicroelectronics/STM32Cube/STM32CubeProgrammer/bin", "C:/Program Files (x86)/STMicroelectronics/STM32Cube/STM32CubeProgrammer/bin", "C:/ST/STM32CubeProgrammer/bin", home && path.join(home, "STMicroelectronics/STM32Cube/STM32CubeProgrammer/bin"));
  else cands.push("/opt/st/stm32cubeide/plugins", "/opt/STMicroelectronics/STM32Cube/STM32CubeProgrammer/bin", home && path.join(home, "STMicroelectronics/STM32Cube/STM32CubeProgrammer/bin"));
  const found = cands.filter(Boolean).map((d) => String(d).replace(/\\/g, "/")).find(has) || null;
  if (env === process.env) cubeBinCache = found;
  return found;
}

class DebugController extends EventEmitter {
  constructor() {
    super();
    this.gdb = null;
    this.openocd = null;
    this.bps = new Map(); // "file:riga" -> {number, verified}
    this.vars = new Set();
    this.active = false;
    this.config = null;
    this.state = "idle"; // idle | running | stopped
    this._quiet = 0; // >0: le fermate sono interne (live watch) e non vanno mostrate
    this.pauseWanted = false; // l'utente ha chiesto la pausa: la pausa del live watch non deve riprendere l'esecuzione
    this.reader = null; // lettore diretto della memoria (live watch)
    this.tcl = null;
    this.live = new LiveWatcher(this);
  }

  // ---- interfaccia per il live watch ----
  get gdbSession() { return this.gdb; }
  canHalt() { return !!(this.gdb && this.gdb.alive && this.active); }
  emitUpdate(snap) { this._emit("live", snap); }
  /** Stesso snapshot ma senza variazioni: serve solo al grafico, che deve continuare a campionare anche in pausa. */
  emitTick(snap) { this._emit("live-tick", snap); }
  /** Fermata del programma: aggiorna lo stato e, se non è una fermata interna del live watch, la mostra all'interfaccia. */
  _onStopped(e) {
    this.state = "stopped";
    this._lastStop = { reason: e.reason, signal: e.signal, thread: e.thread, frame: this._frame(e.frame) };
    if (this._suppress || (this._quiet && !this.pauseWanted)) return;
    this._emit("stopped", this._lastStop);
    this._refreshReader().then(() => this.live.reresolve()).catch(() => {});
  }

  async withHalt(fn) {
    const g = this._need();
    if (this.state === "stopped") return fn();
    this._quiet++;
    try {
      const stopped = new Promise((r) => g.once("stopped", r));
      await g.interrupt().catch(() => {});
      await Promise.race([stopped, new Promise((r) => setTimeout(r, 4000).unref())]);
      // se nel frattempo l'utente ha chiesto la pausa, il programma resta fermo: riprenderlo annullerebbe il suo clic
      try { return await fn(); } finally { if (!this.pauseWanted) await g.cont().catch(() => {}); }
    } finally { this._quiet--; }
  }
  async _refreshReader() {
    const cfg = this.config || {};
    if (this.reader && this.reader.name === "openocd") return;
    if (this.reader) { this.reader.close(); this.reader = null; }
    try {
      if (cfg.type === "native" && ProcMemReader.supported() && this.gdb && this.gdb.alive) {
        const pid = await this.gdb.inferiorPid();
        if (pid) this.reader = new ProcMemReader(pid).open();
      } else if (cfg.type === "openocd" && this.tcl && this.tcl.connected) this.reader = new OpenOcdReader(this.tcl);
    } catch (e) { this.reader = null; /* es. ptrace_scope restrittivo: si usa il ripiego con pausa */ }
  }

  _emit(type, data = {}) { this.emit("event", { type, ...data }); }

  async _startOpenOcd(cfg, env, cwd) {
    const o = cfg.openocd || {};
    const args = [];
    for (const f of o.configs || []) { if (/^cmd:/.test(f)) args.push("-c", f.slice(4)); else args.push("-f", f); }
    this.tclPort = o.tclPort || await freePort();
    args.push("-c", `gdb_port ${o.port || 3333}`, "-c", "telnet_port disabled", "-c", `tcl_port ${this.tclPort}`);
    const proc = spawn(o.path || "openocd", args, { cwd, env, windowsHide: true });
    this.openocd = proc;
    let buf = "";
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("OpenOCD non pronto entro 12 s:\n" + buf.slice(-600))), 12000);
      const feed = (d) => { const s = d.toString(); buf += s; this._emit("console", { stream: "openocd", text: s }); if (/Listening on port \d+ for gdb connections/.test(buf)) { clearTimeout(t); resolve(); } else if (/Error:/.test(s) && /(couldn't|failed|no device|not found|Can't find)/i.test(s) && !/Listening/.test(buf)) { /* errore non ancora fatale: attendi uscita */ } };
      proc.stdout.on("data", feed); proc.stderr.on("data", feed);
      proc.on("error", (e) => { clearTimeout(t); reject(new Error(e.code === "ENOENT" ? `OpenOCD non trovato (${o.path || "openocd"})` : e.message)); });
      proc.on("close", (code) => { clearTimeout(t); reject(new Error(`OpenOCD terminato (codice ${code}):\n` + buf.slice(-600))); });
    });
  }

  /** ST-LINK_gdbserver cerca STM32CubeProgrammer in "..\STM32CubeProgrammer\bin": senza -cp si ferma subito. */
  _stlinkCubeArgs(sv) {
    const args = (sv.args || []).map(String);
    if (!/st-?link_gdbserver/i.test(baseOf(sv.path))) return args;
    if (args.some((a) => a === "-cp" || a === "--cp")) return args;
    const bin = cubeProgrammerBin();
    if (!bin) return args;
    this._emit("console", { stream: "log", text: `ST-LINK_gdbserver: aggiungo -cp "${bin}" (STM32CubeProgrammer).\n` });
    return [...args, "-cp", bin];
  }

  /** Avvia un server gdb esterno (J-Link, st-util, pyOCD…) e attende che la porta TCP accetti connessioni. */
  async _startServer(cfg, env, cwd) {
    const sv = cfg.server || {};
    if (!sv.path) throw new Error("server gdb: eseguibile mancante");
    let args = this._stlinkCubeArgs(sv);
    for (let attempt = 0; ; attempt++) {
      try { return await this._spawnServer(sv, args, env, cwd); }
      catch (e) {
        // il server è uscito perché non trovava CubeProgrammer e non avevamo messo -cp: riprovo una volta con -cp
        const missing = /Couldn't locate STM32CubeProgrammer/i.test(e.message);
        const hasCp = args.some((a) => a === "-cp" || a === "--cp");
        const bin = !hasCp && missing ? cubeProgrammerBin() : null;
        if (attempt === 0 && bin) { args = [...args, "-cp", bin]; this._emit("console", { stream: "log", text: `ST-LINK_gdbserver: riprovo con -cp "${bin}".\n` }); continue; }
        throw e;
      }
    }
  }

  async _spawnServer(sv, args, env, cwd) {
    const proc = spawn(sv.path, args, { cwd, env, windowsHide: true });
    this.openocd = proc; // stesso ciclo di vita del server OpenOCD
    let buf = "", exited = null;
    const feed = (d) => { const t = d.toString(); buf += t; this._emit("console", { stream: "openocd", text: t }); };
    proc.stdout.on("data", feed); proc.stderr.on("data", feed);
    proc.on("close", (c) => { exited = c; });
    let spawnErr = null; proc.on("error", (e) => { spawnErr = e; });
    // Non ci si connette alla porta per verificarla: molti server (gdbserver, J-Link -singlerun) accettano una sola connessione.
    const ready = new RegExp(sv.ready || "listening|waiting for .{0,24}connection|connection on port|accepting", "i");
    const t0 = Date.now();
    const limit = Math.max(15000, (sv.settleMs || 5000) + 1000);
    while (Date.now() - t0 < limit) {
      if (spawnErr) throw new Error(spawnErr.code === "ENOENT" ? `Server gdb non trovato: ${sv.path}` : spawnErr.message);
      if (exited !== null) throw new Error(`Il server gdb è terminato (codice ${exited}):\n` + buf.slice(-600));
      if (ready.test(buf)) return;
      if (Date.now() - t0 > (sv.settleMs || 5000)) { this._emit("console", { stream: "log", text: "Nessun messaggio di pronto dal server gdb: provo a connettermi comunque.\n" }); return; }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  /** cfg: {type:'native'|'gdbserver'|'openocd', gdbPath, program, args, cwd, stopAtMain, target, remoteKind, openocd:{path,configs,port,load,reset}} */
  async start(cfg, breakpoints, { env, cwd } = {}) {
    if (this.active) await this.stop();
    if (cfg.type === "mdb") return this._startMdb(cfg, breakpoints, { env, cwd });
    if (cfg.program && !fs.existsSync(cfg.program)) return { error: `Il programma da eseguire non esiste: ${cfg.program}\nCompilalo prima (preset «debug», con simboli di debug -g).` };
    this.config = cfg; this.bps.clear(); this.vars.clear(); this.state = "running"; this.pauseWanted = false; this.live.stop();
    this.active = true; this._suppress = false;
    try {
      if (cfg.type === "openocd") await this._startOpenOcd(cfg, env, cwd);
      else if (cfg.type === "server") await this._startServer(cfg, env, cwd);
      const gdb = new GdbSession({ gdbPath: cfg.gdbPath || "gdb", cwd: cfg.cwd || cwd, env });
      this.gdb = gdb;
      // ogni gestore ignora gli eventi di una sessione gdb ormai sostituita (altrimenti il vecchio gdb chiuderebbe quella nuova)
      const mine = (fn) => (...a) => { if (this.gdb === gdb) fn(...a); };
      gdb.on("console", mine((t) => this._emit("console", { stream: "gdb", text: t })));
      gdb.on("log", mine((t) => this._emit("console", { stream: "log", text: t })));
      gdb.on("program-output", mine((t) => this._emit("console", { stream: "program", text: t })));
      gdb.on("running", mine(() => { this.state = "running"; if (!this._quiet) this._emit("running"); }));
      gdb.on("stopped", mine((e) => this._onStopped(e)));
      gdb.on("exited", mine((e) => { this._emit("exited", e); this._end(); }));
      gdb.on("exit", mine((code, err) => { if (this.active) { if (err) this._emit("error", { message: err.code === "ENOENT" ? `gdb non trovato: ${cfg.gdbPath || "gdb"}` : err.message }); this._end(); } }));
      await gdb.init();
      if (cfg.program) await gdb.loadFile(cfg.program);
      if (cfg.cwd) await gdb.setCwd(cfg.cwd).catch(() => {});
      if (cfg.program && !cfg.ignoreNoSymbols) {
        // il programma deve contenere simboli di debug dei sorgenti del progetto, altrimenti i breakpoint non funzionerebbero mai
        const srcs = await gdb.sourceFiles();
        const root = norm(cwd || cfg.cwd || "");
        const bases = new Set((breakpoints || []).map((b) => baseOf(b.file)));
        const has = srcs.some((f) => bases.has(baseOf(f)) || (root && norm(f).startsWith(root.replace(/\/$/, "") + "/")));
        if (!has) {
          const info = inspectExecutable(cfg.program);
          await this.stop();
          return { error: "Il programma non contiene simboli di debug dei sorgenti del progetto.", code: "NO_SYMBOLS", detail: { pdb: info.pdb, format: info.format, sources: srcs.length, program: cfg.program } };
        }
      }
      if (cfg.args && cfg.type === "native") await gdb.setArgs(cfg.args).catch(() => {});
      for (const [k, v] of Object.entries(cfg.env || {})) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) await gdb.setEnv(k, v).catch(() => {});
      for (const sp of cfg.substitutePaths || []) if (sp && sp.from && sp.to) await gdb.console(`set substitute-path "${sp.from}" "${sp.to}"`).catch(() => {});
      if (cfg.printElements) await gdb.setVar("print elements", Number(cfg.printElements) || 200).catch(() => {});
      for (const c of String(cfg.initCommands || "").split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith("#"))) await gdb.console(c).catch((e) => this._emit("console", { stream: "err", text: `init: ${c}: ${e.message}\n` }));
      const states = [];
      for (const b of breakpoints || []) { const r = await this.setBreakpoint(b.file, b.line, true, b.cond, b.log); states.push({ file: b.file, line: b.line, verified: !!(r && r.verified), error: r && r.error }); }
      if (states.length) this._emit("bpstate", { list: states });
      this._emit("started", { config: cfg.type });
      if (cfg.type === "native" && cfg.attachPid) {
        await gdb.attach(cfg.attachPid);
      } else if (cfg.type === "native") {
        if (cfg.stopAtMain) await gdb.tempBreakMain();
        await gdb.run();
        this._refreshReader().catch(() => {});
      } else {
        this._suppress = true; // le fermate iniziali dovute alla connessione al target non interessano l'utente
        const sv = cfg.type === "server" ? cfg.server || {} : null;
        await gdb.connect(cfg.target || (sv ? `127.0.0.1:${sv.port || 2331}` : `127.0.0.1:${(cfg.openocd && cfg.openocd.port) || 3333}`), (sv && sv.remoteKind) || cfg.remoteKind || (cfg.type === "openocd" ? "extended-remote" : "remote"));
        if (sv) {
          if (sv.reset !== false) for (const c of sv.resetCmds || []) await gdb.console(c).catch((e) => this._emit("console", { stream: "log", text: e.message + "\n" }));
          if (sv.load) { this._emit("console", { stream: "log", text: "Caricamento del programma sul target…\n" }); await gdb.console("load").catch((e) => { throw new Error("load fallito: " + e.message); }); for (const c of sv.reset !== false ? sv.resetCmds || [] : []) await gdb.console(c).catch(() => {}); }
        } else if (cfg.type === "gdbserver" && cfg.load) { this._emit("console", { stream: "log", text: "Caricamento del programma sul target…\n" }); await gdb.console("load").catch((e) => { throw new Error("load fallito: " + e.message); }); }
        for (const c of String(cfg.postConnect || "").split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith("#"))) await gdb.console(c).catch((e) => this._emit("console", { stream: "console", text: `${c}: ${e.message}\n` }));
        if (cfg.type === "openocd") {
          const o = cfg.openocd || {};
          if (o.reset !== false) await gdb.console("monitor reset halt").catch((e) => this._emit("console", { stream: "log", text: e.message + "\n" }));
          if (o.load) { this._emit("console", { stream: "log", text: "Caricamento del programma sul target…\n" }); await gdb.console("load").catch((e) => { throw new Error("load fallito: " + e.message); }); await gdb.console("monitor reset halt").catch(() => {}); }
        }
        if (cfg.stopAtMain) await gdb.tempBreakMain();
        await gdb.cmd("-gdb-version").catch(() => {}); // sincronizzazione: eventuali notifiche di fermata precedenti sono gia' arrivate
        this._suppress = false;
        if (cfg.type === "openocd" && this.tclPort) { try { this.tcl = new OpenOcdTcl({ port: this.tclPort }); await this.tcl.connect(); this._refreshReader().catch(() => {}); } catch (e) { this.tcl = null; } }
        await this._continue(gdb);
      }
      return { ok: true };
    } catch (e) {
      const msg = e.message;
      await this.stop();
      return { error: msg };
    }
  }

  /**
   * Allinea lo stato del controllore a quello che gdb riporta davvero per il thread selezionato.
   * Serve dopo un rifiuto di -exec-continue: senza questa verifica lo stato interno poteva dire
   * "running" mentre gdb considerava il programma fermo, e allora pausa e passo fallivano.
   */
  async _syncState(gdb) {
    let st = null;
    try {
      const t = await gdb.threads();
      const cur = (t.threads || []).find((x) => String(x.id) === String(t.current)) || (t.threads || [])[0];
      st = cur && cur.state ? String(cur.state) : null;
    } catch (e) { st = null; }
    if (st === "running") { this.state = "running"; this._emit("running"); return "running"; }
    if (st === "stopped") { this.state = "stopped"; return "stopped"; }
    return null;
  }

  /**
   * Avvia l'esecuzione. Dopo load + "monitor reset" il target può essere già in corsa: gdb risponde
   * "Cannot execute this command while the selected thread is running". In quel caso non si assume nulla:
   * si chiede a gdb lo stato reale del thread e lo si allinea, così pausa e passo restano coerenti.
   */
  async _continue(gdb) {
    try { await gdb.cont(); return; }
    catch (e) {
      if (!/selected thread is running/i.test(e.message)) throw e;
      const st = await this._syncState(gdb);
      if (st === "running") return;
      // gdb considera il programma fermo: il rifiuto non era una corsa reale, si riprova una volta
      try { await gdb.cont(); return; } catch (e2) {
        if (!/selected thread is running/i.test(e2.message)) throw e2;
        this.state = "stopped";
        if (this._lastStop) this._emit("stopped", this._lastStop);
      }
    }
  }

  /**
   * Passo (riga o istruzione). Con ST-LINK capita che dopo la pausa gdb consideri ancora in corsa il
   * thread selezionato e rifiuti -exec-next/-exec-step: si riseleziona il thread fermo e si riprova una volta,
   * invece di lasciare il pulsante senza effetto.
   */
  async _step(gdb, fn) {
    try { await fn(); return; }
    catch (e) {
      if (!/selected thread is running/i.test(e.message)) throw e;
      const st = await this._syncState(gdb);
      if (st === "running") { this.pauseWanted = false; throw new Error("il programma sta eseguendo: metti in pausa prima di avanzare di un passo"); }
      try { await gdb.selectThread(1); } catch (e2) { /* nessun thread da selezionare */ }
      await fn();
    }
  }

  /**
   * Sessione MDB (Microchip Debugger): non parla GDB/MI, è un interprete di comandi su stdin/stdout.
   * Si impostano dispositivo e strumento, si programma l'esadecimale, si mettono i breakpoint e si avvia.
   */
  async _startMdb(cfg, breakpoints, { env, cwd } = {}) {
    const m = cfg.mdb || {};
    this.config = cfg; this.bps.clear(); this.vars.clear(); this.state = "running"; this.pauseWanted = false; this.live.stop();
    this.active = true; this._suppress = false;
    const sess = new MdbSession({ path: m.path || "mdb", args: Array.isArray(m.args) ? m.args : [], cwd: cfg.cwd || cwd, env }).start();
    this.mdb = sess;
    const mine = (fn) => (...a) => { if (this.mdb === sess) fn(...a); };
    sess.on("console", mine((t) => this._emit("console", { stream: "mdb", text: t })));
    sess.on("running", mine(() => { this.state = "running"; if (!this._quiet) this._emit("running"); }));
    sess.on("stopped", mine((e) => this._onStopped(e)));
    sess.on("exited", mine((e) => { this._emit("exited", e); this._end(); }));
    sess.on("exit", mine((code, err) => { if (this.active) { if (err) this._emit("error", { message: err.code === "ENOENT" ? `MDB non trovato: ${m.path || "mdb"}` : err.message }); this._end(); } }));
    try {
      await sess.waitPrompt(40000); // avvio della JVM di MDB: il prompt «>» segnala che è pronto
      await sess.cmd(`device ${m.device}`, { timeoutMs: 40000 });
      await sess.cmd(`hwtool ${m.tool || "sim"}`, { timeoutMs: 40000 });
      if (m.hex) await sess.cmd(`program "${String(m.hex).replace(/\\/g, "/")}"`, { settleMs: 900, timeoutMs: 180000 });
      const states = [];
      for (const b of breakpoints || []) { const r = await this.setBreakpoint(b.file, b.line, true, b.cond); states.push({ file: b.file, line: b.line, verified: !!(r && r.verified), error: r && r.error }); }
      if (states.length) this._emit("bpstate", { list: states });
      if (m.stopAtMain) await sess.cmd("break main");
      this._emit("started", { config: "mdb" });
      await sess.send("run");
      return { ok: true };
    } catch (e) {
      const msg = e.message;
      await this.stop();
      return { error: msg };
    }
  }

  _frame(f) {
    if (!f) return null;
    return { file: f.fullname || f.file || "", line: Number(f.line || 0), func: f.func || "", addr: f.addr || "", level: Number(f.level || 0) };
  }

  async setBreakpoint(file, line, on, cond, log) {
    const key = `${file}:${line}`;
    if (this.mdb) {
      if (on) {
        if (this.bps.has(key)) return { ok: true };
        await this.mdb.send(`break "${String(file).replace(/\\/g, "/")}":${line}`);
        this.bps.set(key, { number: 0, verified: true });
        return { ok: true, verified: true };
      }
      const b = this.bps.get(key);
      if (b) { await this.mdb.send(`delete ${line}`).catch(() => {}); this.bps.delete(key); }
      return { ok: true };
    }
    if (!this.gdb || !this.gdb.alive) return { ok: true };
    if (on) {
      if (this.bps.has(key)) return { ok: true };
      try {
        const b = log ? await this.gdb.insertLogpoint(file, line, log, cond) : await this.gdb.insertBreak(file, line, cond);
        this.bps.set(key, { number: b.number, verified: !b.pending });
        return { ok: true, number: b.number, verified: !b.pending, line: Number(b.line || line) };
      } catch (e) { // un breakpoint che gdb non accetta non deve impedire l'avvio del debug
        this._emit("console", { stream: "err", text: `Breakpoint ${file}:${line} non inserito: ${e.message}\n` });
        return { ok: true, verified: false, error: e.message };
      }
    }
    const b = this.bps.get(key);
    if (b) { await this.gdb.deleteBreak(b.number).catch(() => {}); this.bps.delete(key); }
    return { ok: true };
  }

  _need() { if (!this.gdb || !this.gdb.alive) throw new Error("nessuna sessione di debug attiva"); return this.gdb; }

  async ctl(action) {
    if (this.mdb) return this._mdbCtl(action);
    const g = this._need();
    if (action === "pause") return this.pause();
    // ogni altra azione riprende l'esecuzione: la pausa richiesta dall'utente è soddisfatta
    this.pauseWanted = false;
    switch (action) {
      case "continue": await this._continue(g); break;
      case "next": await this._step(g, () => g.next()); break;
      case "step": await this._step(g, () => g.step()); break;
      case "nexti": await this._step(g, () => g.nexti()); break;
      case "stepi": await this._step(g, () => g.stepi()); break;
      case "finish": await this._step(g, () => g.finish()); break;
      default: throw new Error("azione sconosciuta: " + action);
    }
    return { ok: true };
  }

  /**
   * Pausa richiesta dall'utente. Con il campionamento del live watch «con breve pausa» il programma viene fermato e
   * ripreso ogni pochi ms: senza questo flag il clic verrebbe annullato dalla ripresa del campionamento e la fermata
   * non arriverebbe all'interfaccia (sembrava che il pulsante non rispondesse).
   */
  async pause() {
    const g = this._need();
    this.pauseWanted = true;
    if (this.state === "stopped") {
      // il campionamento aveva già fermato il programma e la sua fermata era stata nascosta: la mostro ora
      if (this._lastStop) this._emit("stopped", this._lastStop);
      return { ok: true };
    }
    const stopped = new Promise((r) => g.once("stopped", r));
    // se il campionamento ha già fermato il programma, gdb può rifiutare l'interrupt: la fermata arriva comunque
    let rifiutato = false;
    await g.interrupt().catch(() => { rifiutato = true; });
    const ok = await Promise.race([stopped.then(() => true), new Promise((r) => setTimeout(() => r(false), 5000).unref())]);
    if (ok || this.state === "stopped") return { ok: true };
    // l'interrupt è stato rifiutato: si chiede a gdb lo stato reale invece di aspettare 5 s a vuoto
    if (rifiutato) {
      const st = await this._syncState(g);
      if (st === "stopped") { if (this._lastStop) this._emit("stopped", this._lastStop); return { ok: true }; }
      if (st === "running") { this.pauseWanted = false; throw new Error("gdb non ha fermato il programma: interruzione rifiutata dal server"); }
    }
    this.pauseWanted = false;
    throw new Error("il programma non si è fermato entro 5 s");
  }

  /** Comandi di controllo per MDB: halt, run, step, step over, step out. */
  async _mdbCtl(action) {
    const m = this.mdb;
    if (!m || !m.alive) throw new Error("nessuna sessione di debug attiva");
    const map = { pause: "halt", continue: "run", next: "step over", step: "step", nexti: "step", finish: "step out" };
    const cmd = map[action];
    if (!cmd) throw new Error("azione sconosciuta: " + action);
    this.pauseWanted = action === "pause";
    await m.send(cmd);
    if (action === "pause") {
      const ok = await Promise.race([new Promise((r) => m.once("stopped", () => r(true))), new Promise((r) => setTimeout(() => r(false), 5000).unref())]);
      if (!ok && m.state !== "stopped") throw new Error("il programma non si è fermato entro 5 s");
    }
    return { ok: true };
  }

  async frames() { if (this.mdb) return []; return (await this._need().frames()).map((f) => this._frame(f)); }
  selectFrame(n) { return this._need().selectFrame(n).then(() => ({ ok: true })); }

  /** Applica un formato (x d u t o c f s) al valore di un nodo varobj, anche per array, strutture e puntatori. */
  async _fmtNode(n, fmt) {
    n.fmt = fmt || "natural";
    if (!n.name || n.error) return n;
    const g = this.gdb;
    try { n.pe = await g.pathExpr(n.name); } catch (e) { /* senza espressione: valore naturale */ }
    const letter = GDB_LETTER[n.fmt];
    if (letter && n.pe) { try { n.value = await g.formatted(n.pe, letter); } catch (e) { /* resta il valore naturale */ } }
    return n;
  }
  async _roots(items, defFmt) {
    const g = this._need();
    const out = [];
    for (const it of items) {
      const e = typeof it === "string" ? it : it.expr;
      const fmt = typeof it === "string" ? defFmt : it.fmt || defFmt;
      try { const v = await g.createVar(e); this.vars.add(v.name); out.push(await this._fmtNode({ ...v, exp: e }, fmt)); }
      catch (err) { out.push({ name: "", exp: e, value: "<" + err.message.slice(0, 80) + ">", type: "", numchild: 0, error: true, fmt: fmt || "natural" }); }
    }
    return out;
  }
  async _clearVars() { const g = this.gdb; const names = [...this.vars]; this.vars.clear(); if (g && g.alive) for (const n of names) await g.deleteVar(n); }

  /** fmts: {nomeVariabile: formato} per variabile; le altre usano fmt. */
  async locals(fmt, fmts) { if (this.mdb) return []; const g = this._need(); await this._clearVars(); const f = fmts || {}; return this._roots((await g.localNames()).map((e) => (f[e] ? { expr: e, fmt: f[e] } : e)), fmt); }
  async watches(items) { if (this.mdb) return []; await this._need(); return this._roots(items); }
  /** fmts: {exp del figlio: formato} per figlio; gli altri usano fmt (quello del genitore). */
  async children(name, fmt, fmts) { if (this.mdb) return []; const kids = await this._need().varChildren(name); const f = fmts || {}; const out = []; for (const c of kids) { this.vars.add(c.name); out.push(await this._fmtNode({ ...c }, f[c.exp] || fmt)); } return out; }
  async assign(name, value) { const g = this._need(); await g.assignVar(name, value); return { ok: true }; }
  async evaluate(expr) { if (this.mdb) return { value: await this.mdb.capture(`print ${expr}`) }; return { value: await this._need().evaluate(expr) }; }
  registers() { if (this.mdb) throw new Error("i registri non sono disponibili con MDB: usa la console e il comando «print»"); return this._need().registers(); }
  memory(addr, count) { if (this.mdb) throw new Error("la memoria non è disponibile con MDB: usa la console e il comando «print»"); return this._need().readMemory(addr, count); }
  async exec(text) { if (this.mdb) { await this.mdb.cmd(text); return { ok: true }; } await this._need().console(text); return { ok: true }; }


  // ---- breakpoint: stato, condizione, ignora le prime N volte ----
  async updateBreakpoint(file, line, { enabled, cond, ignore }) {
    const b = this.bps.get(`${file}:${line}`);
    if (!b || !this.gdb || !this.gdb.alive) return { ok: true };
    if (cond !== undefined) await this.gdb.breakCondition(b.number, cond || "");
    if (ignore !== undefined) await this.gdb.breakIgnore(b.number, ignore);
    if (enabled !== undefined) await this.gdb.breakEnable(b.number, !!enabled);
    return { ok: true };
  }
  /** Watchpoint sui dati (variabile o indirizzo): si ferma quando il valore viene scritto/letto. */
  async setWatch(expr, mode) {
    const g = this._need();
    const w = await g.insertWatch(expr, mode || "w");
    if (!w) return { error: "watchpoint non inserito" };
    this.dataWatches = this.dataWatches || new Map(); this.dataWatches.set(String(w.number), { expr, mode: mode || "w" });
    return { ok: true, number: w.number };
  }
  async clearWatch(number) { await this._need().deleteBreak(number); if (this.dataWatches) this.dataWatches.delete(String(number)); return { ok: true }; }
  async runTo(file, line) { await this._need().runTo(file, line); return { ok: true }; }
  /** Disassemblato della funzione corrente, con indicazione dell'istruzione in esecuzione. */
  async disassembly() {
    const g = this._need();
    const pc = await g.pc();
    let insns = [];
    try { const r = await g.cmd("-data-disassemble -a $pc -- 0"); insns = (r.data.asm_insns || []).map((x) => { const i = x.insn || x; return { address: i.address, func: i["func-name"] || "", offset: i.offset || "", inst: i.inst }; }); } catch (e) { insns = await g.disassemble("$pc", "$pc+64"); }
    const cur = pc ? BigInt(pc) : -1n;
    return { pc, insns, current: insns.findIndex((x) => BigInt(x.address) === cur) };
  }
  /** Analisi di un fault Cortex-M: legge CFSR/HFSR/MMFAR/BFAR e il frame di eccezione, risale all'istruzione colpevole. */
  async faultAnalysis() {
    if (this.mdb) throw new Error("analisi dei fault non disponibile con MDB");
    const g = this._need();
    const num = (v) => { const m = /^\s*(0x[0-9a-f]+|\d+)\b/i.exec(String(v)); return m ? Number(m[1]) >>> 0 : null; };
    const rd = async (addr) => { let v = null; try { v = num(await g.evaluate(`*(unsigned int *)${faults.hex(addr)}`)); } catch (e) { /* ripiega sul messaggio */ } if (v === null) throw new Error("lettura di " + faults.hex(addr) + " non riuscita: il target non e' un Cortex-M o non e' fermo"); return v; };
    const reg = async (n) => { try { return num(await g.evaluate(`(unsigned int)${n}`)); } catch (e) { return null; } };
    const [cfsr, hfsr, mmfar, bfar] = [await rd(faults.REG.CFSR), await rd(faults.REG.HFSR), await rd(faults.REG.MMFAR), await rd(faults.REG.BFAR)];
    const lr = await reg("$lr");
    // 1) gdb sa risalire da solo il frame dell'eccezione ("<signal handler called>"): e' la via piu' affidabile.
    let loc = null, frame = null, sp = null;
    try {
      const fr = await g.frames();
      const i = fr.findIndex((f) => /signal handler called/i.test(String(f.func || "")));
      if (i >= 0 && fr[i + 1]) { const f = fr[i + 1]; loc = { func: f.func || "", file: f.fullname || f.file || "", line: Number(f.line) || 0 }; const pc = parseInt(f.addr, 16) >>> 0; frame = { pc, lr: 0, xpsr: 0, r0: 0, r1: 0, r2: 0, r3: 0, r12: 0 }; }
    } catch (e) { /* ripiega sul calcolo manuale */ }
    // 2) calcolo manuale: frame a MSP/PSP secondo EXC_RETURN (valido se siamo ancora all'ingresso del gestore)
    if (lr !== null && faults.isExcReturn(lr)) {
      sp = await reg(faults.usesPsp(lr) ? "$psp" : "$msp");
      if (sp === null) sp = await reg("$sp");
      if (sp !== null) {
        try {
          const m = await g.readMemory(faults.hex(sp), 32);
          const f2 = faults.parseFrame(m.contents);
          if (f2) { frame = f2; if (!loc || !loc.file) { loc = null; } }
        } catch (e) { /* memoria non leggibile */ }
      }
    }
    if (frame && (!loc || !loc.file)) {
      try {
        const txt = await g.capture(`info line *${faults.hex(frame.pc)}`);
        const l = faults.parseInfoLine(txt);
        const fn = faults.parseInfoSymbol(await g.capture(`info symbol ${faults.hex(frame.pc)}`));
        if (l) loc = { func: fn, file: l.file, line: l.line, relative: true }; else if (fn) loc = { func: fn, file: "", line: 0 };
      } catch (e) { /* senza simboli */ }
    }
    const a = faults.analyze({ cfsr, hfsr, mmfar, bfar, frame, sp });
    return { ...a, loc, lr, text: faults.format(a, loc) };
  }
  async stepInstruction(over) { await this._need()[over ? "nexti" : "stepi"](); return { ok: true }; }
  async writeMemory(addr, hex) { await this._need().writeMemory(addr, hex); return { ok: true }; }

  // ---- live watch ----
  liveOp({ op, expr, fmt, id, ms, on }) {
    this._need();
    switch (op) {
      case "add": return this.live.add(String(expr), fmt || "natural");
      case "remove": this.live.remove(Number(id)); return { ok: true };
      case "format": this.live.setFormat(Number(id), fmt); return { ok: true };
      case "clear": this.live.clear(); return { ok: true };
      case "interval": this.live.setInterval(ms); return { ok: true };
      case "halt": this.live.setHaltSampling(on); return { ok: true };
      case "snapshot": return this.live.snapshot();
      default: throw new Error("operazione live sconosciuta");
    }
  }

  _end() {
    if (!this.active) return;
    this.live.stop(); if (this.reader) { this.reader.close(); this.reader = null; } if (this.tcl) { this.tcl.close(); this.tcl = null; } this.state = "idle"; this.pauseWanted = false;
    this.active = false;
    const g = this.gdb; this.gdb = null;
    if (g) g.quit();
    const m = this.mdb; this.mdb = null;
    if (m) m.stop();
    if (this.openocd) { killTree(this.openocd); this.openocd = null; }
    this._emit("ended");
  }
  async stop() {
    if (!this.active && !this.gdb && !this.openocd && !this.mdb) return;
    this._end();
  }
}

module.exports = { DebugController, cubeProgrammerBin };
