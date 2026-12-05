// Logpoint: messaggio con segnaposto {espressione} o {espressione:x} (esadecimale) -> formato printf per dprintf di gdb.
// I valori sono passati come (long): vanno bene per interi, enumerazioni e puntatori; i float vengono troncati.
"use strict";

function toPrintf(msg) {
  const args = []; let fmt = "";
  const re = /\{([^{}]+?)(?::([xdu]))?\}/g;
  let last = 0, m;
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\n/g, "\\n");
  while ((m = re.exec(msg))) {
    fmt += esc(msg.slice(last, m.index));
    const conv = m[2] === "x" ? "0x%lx" : m[2] === "u" ? "%lu" : "%ld";
    fmt += conv; args.push(`(long)(${m[1].trim()})`);
    last = m.index + m[0].length;
  }
  fmt += esc(msg.slice(last)) + "\\n";
  return { fmt, args };
}
module.exports = { toPrintf };
