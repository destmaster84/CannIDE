// Client della porta TCL RPC di OpenOCD (protocollo: comandi e risposte terminati da 0x1a).
// Serve a leggere la memoria del target MENTRE gira (live watch), cosa che gdb in modalita' all-stop non puo' fare.
"use strict";
const net = require("net");

const TERM = "\x1a";

class OpenOcdTcl {
  constructor({ host = "127.0.0.1", port = 6666, timeoutMs = 4000 } = {}) {
    this.host = host; this.port = port; this.timeoutMs = timeoutMs;
    this.sock = null; this.buf = ""; this.queue = []; this.connected = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const s = net.createConnection({ host: this.host, port: this.port });
      const fail = (e) => { s.destroy(); reject(e); };
      const t = setTimeout(() => fail(new Error("OpenOCD: timeout di connessione alla porta TCL")), this.timeoutMs);
      s.setEncoding("latin1");
      s.once("error", (e) => { clearTimeout(t); if (!this.connected) reject(e); else this._failAll(e); });
      s.once("connect", () => { clearTimeout(t); this.connected = true; this.sock = s; resolve(this); });
      s.on("data", (d) => this._data(d));
      s.on("close", () => { this.connected = false; this._failAll(new Error("connessione OpenOCD chiusa")); });
    });
  }

  _data(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf(TERM)) >= 0) {
      const reply = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      const p = this.queue.shift();
      if (p) { clearTimeout(p.timer); p.resolve(reply); }
    }
  }
  _failAll(e) { for (const p of this.queue.splice(0)) { clearTimeout(p.timer); p.reject(e); } }

  /** Esegue un comando TCL e ritorna il testo della risposta. */
  cmd(text) {
    return new Promise((resolve, reject) => {
      if (!this.connected) return reject(new Error("OpenOCD non connesso"));
      const p = { resolve, reject, timer: setTimeout(() => { const i = this.queue.indexOf(p); if (i >= 0) this.queue.splice(i, 1); reject(new Error("OpenOCD: timeout su " + text.split(" ")[0])); }, this.timeoutMs) };
      this.queue.push(p);
      this.sock.write(text + TERM, "latin1");
    });
  }

  /** Legge `size` byte dall'indirizzo (stringa esadecimale o numero) con il target in esecuzione. */
  async readBytes(addr, size) {
    const out = Buffer.alloc(size);
    let done = 0;
    while (done < size) {
      const n = Math.min(4096, size - done);
      const a = "0x" + (BigInt(addr) + BigInt(done)).toString(16);
      const r = await this.cmd(`read_memory ${a} 8 ${n}`);
      const vals = r.trim().split(/\s+/).filter(Boolean).map((x) => Number(x));
      if (vals.length !== n || vals.some((v) => !Number.isFinite(v))) throw new Error("risposta di OpenOCD non valida: " + r.trim().slice(0, 80));
      for (let i = 0; i < n; i++) out[done + i] = vals[i] & 0xff;
      done += n;
    }
    return out;
  }
  close() { try { if (this.sock) this.sock.destroy(); } catch (e) { /* ignorato */ } this.connected = false; }
}

module.exports = { OpenOcdTcl };
