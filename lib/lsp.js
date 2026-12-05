// Client LSP minimale (JSON-RPC su stdio). Nessuna dipendenza da Electron.
"use strict";
const { spawn } = require("./spawnx");

class LspClient {
  constructor({ command, args = [], cwd, env, onNotify, onExit, onLog }) {
    this.onNotify = onNotify || (() => {});
    this.onLog = onLog || (() => {});
    this.id = 0;
    this.pending = new Map();
    this.buf = Buffer.alloc(0);
    this.alive = false;
    this.proc = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    this.alive = true;
    this.proc.stdout.on("data", (d) => { this.buf = Buffer.concat([this.buf, d]); this._parse(); });
    this.proc.stderr.on("data", (d) => this.onLog(d.toString()));
    this.proc.on("exit", (code) => { this.alive = false; for (const [, p] of this.pending) p.reject(new Error("server terminato")); this.pending.clear(); if (onExit) onExit(code); });
    this.proc.on("error", (e) => { this.alive = false; this.onLog("errore avvio server: " + e.message); if (onExit) onExit(-1, e); });
    this.proc.stdin.on("error", () => {});
  }
  _parse() {
    for (;;) {
      const i = this.buf.indexOf("\r\n\r\n");
      if (i < 0) return;
      const m = /Content-Length: *(\d+)/i.exec(this.buf.slice(0, i).toString("ascii"));
      if (!m) { this.buf = this.buf.slice(i + 4); continue; }
      const len = +m[1];
      if (this.buf.length < i + 4 + len) return;
      const body = this.buf.slice(i + 4, i + 4 + len).toString("utf8");
      this.buf = this.buf.slice(i + 4 + len);
      try { this._handle(JSON.parse(body)); } catch (e) { this.onLog("messaggio LSP non valido: " + e.message); }
    }
  }
  _handle(msg) {
    if (msg.id !== undefined && (msg.result !== undefined || msg.error) && !msg.method) {
      const p = this.pending.get(msg.id);
      if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message || "errore LSP")) : p.resolve(msg.result); }
    } else if (msg.method && msg.id !== undefined) {
      // richiesta dal server: rispondiamo in modo neutro
      if (msg.method === "workspace/applyEdit") this.onNotify("workspace/applyEdit", msg.params); // le modifiche le applica l'editor
      const result = msg.method === "workspace/configuration" ? (msg.params.items || []).map(() => null) : msg.method === "workspace/applyEdit" ? { applied: true } : null;
      this._send({ jsonrpc: "2.0", id: msg.id, result });
    } else if (msg.method) this.onNotify(msg.method, msg.params);
  }
  _send(obj) {
    if (!this.alive) return;
    const s = JSON.stringify(obj);
    this.proc.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`);
  }
  request(method, params, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      if (!this.alive) return reject(new Error("server non attivo"));
      const id = ++this.id;
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error("timeout " + method)); }, timeoutMs);
      this.pending.set(id, { resolve: (r) => { clearTimeout(t); resolve(r); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this._send({ jsonrpc: "2.0", id, method, params });
    });
  }
  notify(method, params) { this._send({ jsonrpc: "2.0", method, params }); }
  async initialize(rootUri, rootPath) {
    const res = await this.request("initialize", {
      processId: process.pid, rootUri, rootPath, workspaceFolders: [{ uri: rootUri, name: "root" }],
      capabilities: {
        textDocument: {
          synchronization: { didSave: true },
          completion: { completionItem: { snippetSupport: true, documentationFormat: ["markdown", "plaintext"], labelDetailsSupport: true }, contextSupport: true },
          hover: { contentFormat: ["markdown", "plaintext"] },
          definition: { linkSupport: false }, references: {}, rename: { prepareSupport: false }, formatting: {},
          codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source"] } }, resolveSupport: { properties: ["edit"] } },
          publishDiagnostics: { relatedInformation: true },
        },
        workspace: { workspaceFolders: true, configuration: true, applyEdit: true, workspaceEdit: { documentChanges: false } },
      },
    }, 60000);
    this.notify("initialized", {});
    return res;
  }
  async shutdown() {
    try { await this.request("shutdown", null, 3000); this.notify("exit", null); } catch (e) { /* ignorato */ }
    setTimeout(() => { if (this.alive) this.proc.kill(); }, 1000);
  }
  kill() { if (this.alive) this.proc.kill(); }
}

function pathToUri(p, platform = process.platform) {
  const s = p.replace(/\\/g, "/");
  const enc = s.split("/").map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join("/");
  return platform === "win32" || /^[A-Za-z]:/.test(s) ? "file:///" + enc : "file://" + enc;
}
function uriToPath(u, platform = process.platform) {
  let p = decodeURIComponent(u.replace(/^file:\/\//, ""));
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
  return platform === "win32" ? p.replace(/\//g, "\\") : p;
}

module.exports = { LspClient, pathToUri, uriToPath };
