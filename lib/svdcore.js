// Parte pura (senza fs) della gestione SVD, usata anche dal renderer: decodifica dei campi e scrittura di un campo.
"use strict";

/** Scompone il valore di un registro nei suoi campi: [{name, lo, width, value, text}]. */
function decode(reg, value) {
  const v = BigInt.asUintN(reg.size || 32, BigInt(value));
  return (reg.fields || []).map((f) => {
    const val = Number((v >> BigInt(f.lo)) & ((1n << BigInt(f.width)) - 1n));
    return { name: f.name, lo: f.lo, width: f.width, value: val, text: f.enums && f.enums[val] ? f.enums[val] : "" };
  });
}
/** Nuovo valore del registro dopo aver scritto `val` nel campo `field` (lettura-modifica-scrittura). */
function withField(reg, current, fieldName, val) {
  const f = (reg.fields || []).find((x) => x.name === fieldName);
  if (!f) throw new Error("campo non trovato: " + fieldName);
  const w = BigInt(f.width), mask = ((1n << w) - 1n) << BigInt(f.lo);
  const nv = BigInt.asUintN(reg.size || 32, (BigInt(current) & ~mask) | ((BigInt(val) << BigInt(f.lo)) & mask));
  return Number(nv);
}
const canRead = (r) => !/write-only/.test(r.access || "") && !r.readAction;
const canWrite = (r) => !/read-only/.test(r.access || "");

module.exports = { decode, withField, canRead, canWrite };
