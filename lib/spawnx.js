// Avvio di processi compatibile con gli script .bat/.cmd su Windows.
// Da Node 18.20.2/20.12.2 (CVE-2024-27980) spawn() di un .bat/.cmd senza shell fallisce con EINVAL:
// gli strumenti AMD (xsdb.bat, vitis.bat, bootgen.bat...) vanno quindi lanciati tramite cmd.exe.
"use strict";
const cp = require("child_process");

const isBatch = (cmd, platform = process.platform) => platform === "win32" && /\.(bat|cmd)$/i.test(String(cmd || "").trim());

// Quota un argomento per la riga di comando di cmd.exe (le virgolette interne si raddoppiano).
const q = (s) => `"${String(s).replace(/"/g, '""')}"`;

/** Restituisce {cmd, args, opts} da passare a spawn/execFile: invariati, oppure incapsulati in cmd.exe se si tratta di un .bat/.cmd. */
function wrap(cmd, args = [], opts = {}, platform = process.platform) {
  if (!isBatch(cmd, platform) || opts.shell) return { cmd, args, opts };
  // cmd /s /c "  "script" "arg1" "arg2"  ": con /s cmd toglie solo la prima e l'ultima virgoletta esterna.
  const line = [cmd, ...args].map(q).join(" ");
  return { cmd: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], opts: { ...opts, windowsVerbatimArguments: true } };
}

function spawn(cmd, args, opts) { const w = wrap(cmd, args || [], opts || {}); return cp.spawn(w.cmd, w.args, w.opts); }
function execFile(cmd, args, opts, cb) { const w = wrap(cmd, args || [], opts || {}); return cp.execFile(w.cmd, w.args, w.opts, cb); }

module.exports = { spawn, execFile, wrap, isBatch };
