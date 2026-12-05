// Ispezione di un eseguibile: formato e riferimento al file .pdb (Visual Studio / MSVC), che gdb non sa leggere.
"use strict";
const fs = require("fs");

function inspectExecutable(file) {
  const out = { format: "unknown", pdb: null, size: 0 };
  let fd;
  try {
    const st = fs.statSync(file);
    out.size = st.size;
    fd = fs.openSync(file, "r");
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    if (head[0] === 0x4d && head[1] === 0x5a) out.format = "pe";
    else if (head[0] === 0x7f && head.toString("latin1", 1, 4) === "ELF") out.format = "elf";
    else if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(head.readUInt32BE(0))) out.format = "macho";
    if (out.format === "pe") {
      // directory di debug CodeView: "RSDS" + GUID(16) + age(4) + percorso del .pdb terminato da NUL
      const MAX = 64 * 1024 * 1024;
      const len = Math.min(st.size, MAX);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, 0);
      let i = 0;
      while ((i = buf.indexOf("RSDS", i, "latin1")) >= 0) {
        const start = i + 24;
        const end = buf.indexOf(0, start);
        if (end > start && end - start < 520) {
          const p = buf.toString("latin1", start, end);
          if (/\.pdb$/i.test(p) && /^[\x20-\x7e]+$/.test(p)) { out.pdb = p; break; }
        }
        i += 4;
      }
    }
  } catch (e) { out.error = e.message; } finally { if (fd !== undefined) fs.closeSync(fd); }
  return out;
}

module.exports = { inspectExecutable };
