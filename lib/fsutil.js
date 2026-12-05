// Scrittura "atomica": si scrive su un file temporaneo nella stessa cartella, si forza su disco (fsync) e si rinomina sul file di destinazione.
// Un crash o un'interruzione di corrente durante il salvataggio lascia il file vecchio intatto invece di un file troncato.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const sleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) { /* ambiente senza SharedArrayBuffer */ } };

function renameWithRetry(from, to) {
  // su Windows un antivirus/indicizzatore puo' tenere aperto il file per pochi ms: EPERM/EBUSY/EACCES transitori
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (e) { if (i >= 6 || !["EPERM", "EBUSY", "EACCES"].includes(e.code) || process.platform !== "win32") throw e; sleepSync(25 * (i + 1)); }
  }
}

function writeFileAtomic(file, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");
  let target = file;
  try { target = fs.realpathSync(file); } catch (e) { /* file nuovo */ }   // un link simbolico resta un link: si sostituisce il file reale
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomBytes(5).toString("hex")}.tmp`);
  let mode; try { mode = fs.statSync(target).mode & 0o7777; } catch (e) { /* nuovo */ }
  let fd;
  try {
    fd = fs.openSync(tmp, "wx", mode === undefined ? 0o666 : 0o600);
    let off = 0; while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
    try { fs.fsyncSync(fd); } catch (e) { /* alcuni file system non supportano fsync */ }
    fs.closeSync(fd); fd = undefined;
    if (mode !== undefined) fs.chmodSync(tmp, mode);
    renameWithRetry(tmp, target);
  } catch (e) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (x) { /* gia' chiuso */ } }
    try { fs.rmSync(tmp, { force: true }); } catch (x) { /* pulizia best effort */ }
    // cartella non scrivibile (ma file scrivibile) o file system senza rename atomico: ripiega sulla scrittura diretta
    if (["EACCES", "EPERM", "EXDEV", "EROFS", "ENOTSUP"].includes(e.code) && fs.existsSync(target)) { fs.writeFileSync(target, buf); return; }
    throw e;
  }
}

module.exports = { writeFileAtomic };
