"use strict";
// Lato processo principale dell'extension host: avvia/riavvia il processo figlio, inoltra richieste e eventi.
const { fork } = require("child_process");
const path = require("path");

const HOST = path.join(__dirname, "host.js");

/** opts: {execPath?, env?, utilityProcess? (modulo di Electron: se presente l'host gira come utilityProcess, senza ELECTRON_RUN_AS_NODE), onEvent(name, payload), onRequest(kind, payload) -> Promise (UI nel renderer), getInit() -> {exts,folders,config,builtin,app,stateDir}} */
function createHost(opts) {
  let cp = null, rid = 0, restarts = 0, stopping = false, ready = null;
  const pending = new Map();
  const state = { running: false, providers: [], commands: [], activated: {}, errors: {}, logs: [] };
  const emit = (n, p) => { try { opts.onEvent && opts.onEvent(n, p); } catch (e) { /* il listener non deve fermare l'host */ } };
  const log = (level, ext, msg) => { state.logs.push({ level, ext, msg, t: Date.now() }); if (state.logs.length > 400) state.logs.shift(); emit("log", { level, ext, msg }); };

  function onMsg(m) {
    switch (m.t) {
      case "hello": ready && ready.helloResolve(m); break;
      case "ready": state.running = true; ready && ready.resolve(m); break;
      case "log": log(m.level, m.ext, m.msg); break;
      case "res": { const p = pending.get(m.rid); if (p) { pending.delete(m.rid); m.ok ? p.resolve(m.value) : p.reject(new Error(m.error)); } break; }
      case "req": {
        const done = (value, error) => { try { cp && cp.connected && cp.send({ t: "reply", rid: m.rid, value, error }); } catch (e) { /* host chiuso */ } };
        const { t, rid: r, kind, ...payload } = m;
        Promise.resolve().then(() => opts.onRequest(kind, payload)).then((v) => done(v === undefined ? null : v), (e) => done(null, String(e && e.message || e)));
        break;
      }
      case "providers": state.providers = m.list; emit("providers", m.list); break;
      case "commands": state.commands = m.ids; emit("commands", m.ids); break;
      case "activated": state.activated[m.id] = m.ok ? { ok: true, ms: m.ms } : { ok: false, error: m.error }; if (!m.ok) state.errors[m.id] = m.error; emit("activated", m); break;
      case "out": case "status": case "diag": case "reveal": case "cfgUpdate": emit(m.t, m); break;
    }
  }
  // Avvia il processo host e lo espone con la stessa interfaccia di un ChildProcess (send/connected/on/once/kill/stderr).
  function spawnHost() {
    if (opts.utilityProcess) {
      const up = opts.utilityProcess.fork(HOST, [], { env: { ...process.env, ...(opts.env || {}) }, stdio: ["ignore", "ignore", "pipe"], serviceName: "CannIDE extension host" });
      let alive = true;
      up.on("exit", () => { alive = false; });
      const wrap = (fn, ev) => (ev === "exit" ? (code) => fn(code, null) : fn);
      return {
        stderr: up.stderr, get connected() { return alive; },
        send: (m) => up.postMessage(m), kill: () => up.kill(),
        on: (ev, fn) => up.on(ev, wrap(fn, ev)), once: (ev, fn) => up.once(ev, wrap(fn, ev)),
      };
    }
    return fork(HOST, [], { execPath: opts.execPath || process.execPath, env: { ...process.env, ...(opts.env || {}), ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "json" });
  }
  function start() {
    if (cp) return ready.hello;
    stopping = false;
    let res; const promise = new Promise((r) => { res = r; }); let hres; const hello = new Promise((r) => { hres = r; }); ready = { promise, resolve: res, hello, helloResolve: hres };
    cp = spawnHost();
    const me = cp;
    me.stderr && me.stderr.on("data", (d) => log("error", "", String(d).slice(0, 2000)));
    me.on("message", onMsg);
    me.on("exit", (code, sig) => {
      if (cp !== me) return;
      cp = null; state.running = false; state.activated = {};
      for (const [, p] of pending) p.reject(new Error("extension host terminato"));
      pending.clear(); emit("exit", { code, sig, stopping });
      if (!stopping && restarts < 3) { restarts++; log("warn", "", `extension host terminato (codice ${code}); riavvio ${restarts}/3`); setTimeout(() => start().then(() => init()).catch(() => {}), 500 * restarts); }
      else if (!stopping) log("error", "", "extension host terminato troppe volte: non riavviato");
    });
    me.on("error", (e) => log("error", "", "avvio extension host: " + e.message));
    return hello;
  }
  const raw = (m) => { if (cp && cp.connected) cp.send(m); };
  function init() { const i = opts.getInit(); raw({ t: "init", ...i }); return ready.promise; }
  function call(t, extra, timeout = 30000) {
    return new Promise((resolve, reject) => {
      if (!cp) return reject(new Error("extension host non avviato"));
      const r = ++rid; const to = setTimeout(() => { pending.delete(r); reject(new Error("timeout " + (extra.cmd || extra.kind || t))); }, timeout);
      pending.set(r, { resolve: (v) => { clearTimeout(to); resolve(v); }, reject: (e) => { clearTimeout(to); reject(e); } });
      raw({ t, rid: r, ...extra });
    });
  }
  async function stop() {
    stopping = true; const me = cp; if (!me) return;
    await new Promise((r) => { const to = setTimeout(() => { try { me.kill(); } catch (e) { /* gia' chiuso */ } r(); }, 4000); me.once("exit", () => { clearTimeout(to); r(); }); try { me.send({ t: "shutdown" }); } catch (e) { me.kill(); } });
    cp = null; state.running = false;
  }
  return {
    state, start: async () => { restarts = 0; await start(); return init(); }, stop,
    restart: async () => { await stop(); restarts = 0; await start(); return init(); },
    exec: (cmd, args) => call("exec", { cmd, args: args || [] }), activate: (id) => call("activate", { id }),
    provide: (kind, params, timeout = 20000) => call("provide", { kind, params }, timeout),
    send: raw, isRunning: () => !!cp && state.running,
  };
}
module.exports = { createHost, HOST };
