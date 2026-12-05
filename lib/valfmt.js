// Formattazione di valori per il watch: esadecimale, decimale, binario, ottale, ASCII, carattere, virgola mobile.
// Lavora su byte grezzi (little-endian) cosi' serve sia al live watch (lettura diretta della memoria) sia ai test.
"use strict";

const FORMATS = [
  ["natural", "Naturale"], ["hex", "Esadecimale"], ["dec", "Decimale con segno"], ["udec", "Decimale senza segno"], ["bin", "Binario"], ["oct", "Ottale"],
  ["char", "Carattere (c)"], ["ascii", "Stringa ASCII"], ["float", "Virgola mobile"],
];
const FORMAT_IDS = FORMATS.map((f) => f[0]);
/** Lettera del formato di print/output di gdb. */
const GDB_LETTER = { hex: "x", dec: "d", udec: "u", bin: "t", oct: "o", char: "c", float: "f", ascii: "s" };

const toBig = (bytes, signed) => {
  let v = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i]);
  if (signed && bytes.length && (bytes[bytes.length - 1] & 0x80)) v -= 1n << BigInt(8 * bytes.length);
  return v;
};
const printable = (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : null);
const charText = (b) => {
  const p = printable(b);
  if (p !== null) return p === "'" ? "'\\''" : `'${p}'`;
  const esc = { 0: "\\0", 7: "\\a", 8: "\\b", 9: "\\t", 10: "\\n", 11: "\\v", 12: "\\f", 13: "\\r", 27: "\\e" }[b];
  return `'${esc || "\\" + b.toString(8).padStart(3, "0")}'`;
};
const escChar = (x) => (x === 34 ? "\\\"" : x === 92 ? "\\\\" : printable(x) !== null ? String.fromCharCode(x) : "\\" + x.toString(8).padStart(3, "0"));
const floatOf = (bytes) => {
  const dv = new DataView(Uint8Array.from(bytes).buffer);
  if (bytes.length === 4) return dv.getFloat32(0, true);
  if (bytes.length === 8) return dv.getFloat64(0, true);
  return null;
};
const fmtFloat = (x) => (Number.isNaN(x) ? "nan" : !Number.isFinite(x) ? (x < 0 ? "-inf" : "inf") : String(Number(x.toPrecision(x === Math.fround(x) && Math.abs(x) < 3.4e38 ? 9 : 17))));

/**
 * Formatta uno scalare.
 * @param {number[]|Uint8Array} bytes  valore little-endian
 * @param {"natural"|"hex"|"dec"|"udec"|"bin"|"oct"|"char"|"ascii"|"float"} fmt
 * @param {{signed?:boolean, kind?:string}} [opt]  kind: int|uint|float|bool|char|ptr|enum
 */
function formatScalar(bytes, fmt, opt = {}) {
  const b = Array.from(bytes);
  if (!b.length) return "";
  const kind = opt.kind || (opt.signed ? "int" : "uint");
  const signed = kind === "int" || kind === "enum" ? opt.signed !== false : kind === "char" ? !!opt.signed : false;
  const u = toBig(b, false), s = toBig(b, true);
  const bits = b.length * 8;
  switch (fmt) {
    case "hex": return "0x" + u.toString(16).padStart(b.length * 2, "0");
    case "dec": return s.toString();
    case "udec": return u.toString();
    case "oct": return "0" + u.toString(8);
    case "bin": return "0b" + u.toString(2).padStart(bits, "0");
    case "char": return `${s}  ${charText(Number(u & 0xffn))}`;
    case "ascii": return "\"" + b.filter((x) => x !== 0).map(escChar).join("") + "\"";
    case "float": { const f = floatOf(b); return f === null ? formatScalar(b, "hex") : fmtFloat(f); }
    default: break; // natural
  }
  switch (kind) {
    case "float": { const f = floatOf(b); return f === null ? "0x" + u.toString(16) : fmtFloat(f); }
    case "bool": return u === 0n ? "false" : "true";
    case "char": return `${signed ? s : u} ${charText(Number(u & 0xffn))}`;
    case "ptr": return "0x" + u.toString(16).padStart(b.length * 2, "0");
    case "int": return s.toString();
    default: return (signed ? s : u).toString();
  }
}

/** Ripete la formattazione su un array di elementi uguali: "{1, 2, 3}"; per i char in ASCII ritorna una stringa. */
function formatArray(bytes, elemSize, fmt, opt = {}, limit = 256) {
  const b = Array.from(bytes);
  const count = Math.floor(b.length / elemSize);
  if (elemSize === 1 && (fmt === "ascii" || (fmt === "natural" && opt.kind === "char"))) {
    const end = b.indexOf(0);
    const used = end >= 0 ? b.slice(0, end) : b;
    return "\"" + used.slice(0, limit).map(escChar).join("") + "\"" + (used.length > limit || (end < 0 && count > limit) ? "…" : "");
  }
  const items = [];
  for (let i = 0; i < Math.min(count, limit); i++) items.push(formatScalar(b.slice(i * elemSize, (i + 1) * elemSize), fmt, opt));
  return "{" + items.join(", ") + (count > limit ? `, … (${count} elementi)` : "") + "}";
}

/** Dump esadecimale classico (16 byte per riga) di un buffer a partire da un indirizzo. */
function hexDump(bytes, base = 0n, width = 16) {
  const b = Array.from(bytes);
  const lines = [];
  for (let i = 0; i < b.length; i += width) {
    const ch = b.slice(i, i + width);
    lines.push("0x" + (BigInt(base) + BigInt(i)).toString(16).padStart(8, "0") + "  " + ch.map((x) => x.toString(16).padStart(2, "0")).join(" ").padEnd(width * 3 - 1) + "  " + ch.map((x) => (printable(x) !== null ? String.fromCharCode(x) : ".")).join(""));
  }
  return lines.join("\n");
}

/** Valore numerico (Number) di uno scalare, per i grafici; null se non rappresentabile (puntatori restano numeri: indirizzi). */
function numericOf(bytes, opt = {}) {
  const b = Array.from(bytes);
  if (!b.length) return null;
  const kind = opt.kind || (opt.signed ? "int" : "uint");
  if (kind === "float") { const f = floatOf(b); return f === null || !Number.isFinite(f) ? null : f; }
  const signed = kind === "int" || kind === "enum" ? opt.signed !== false : kind === "char" ? !!opt.signed : false;
  const v = Number(toBig(b, signed));
  return Number.isFinite(v) ? v : null;
}

module.exports = { numericOf, FORMATS, FORMAT_IDS, GDB_LETTER, formatScalar, formatArray, hexDump, charText };
