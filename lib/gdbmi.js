// Parser dell'output GDB/MI (record di risultato, asincroni e flussi).
"use strict";

function parseCString(s, i) {
  // s[i] === '"'; ritorna [stringa, indice dopo la virgolette di chiusura]
  const bytes = [];
  const enc = new TextEncoder();
  i++;
  while (i < s.length && s[i] !== '"') {
    const c = s[i];
    if (c === "\\") {
      const n = s[i + 1];
      if (n >= "0" && n <= "7") { let j = i + 1, o = ""; while (j < s.length && o.length < 3 && s[j] >= "0" && s[j] <= "7") o += s[j++]; bytes.push(parseInt(o, 8) & 0xff); i = j; continue; }
      const map = { n: 10, t: 9, r: 13, e: 27, a: 7, b: 8, f: 12, v: 11, '"': 34, "\\": 92, "'": 39 };
      bytes.push(n in map ? map[n] : n.charCodeAt(0));
      i += 2; continue;
    }
    for (const b of enc.encode(c)) bytes.push(b);
    i++;
  }
  return [new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bytes)), i + 1];
}

function parseValue(s, i) {
  const c = s[i];
  if (c === '"') return parseCString(s, i);
  if (c === "{") {
    const obj = {};
    i++;
    while (s[i] !== "}") {
      if (i >= s.length) throw new Error("tupla non chiusa");
      const [k, v, ni] = parseResult(s, i);
      obj[k] = v; i = ni;
      if (s[i] === ",") i++;
    }
    return [obj, i + 1];
  }
  if (c === "[") {
    const arr = [];
    const keys = new Set();
    i++;
    while (s[i] !== "]") {
      if (i >= s.length) throw new Error("lista non chiusa");
      if (s[i] === '"' || s[i] === "{" || s[i] === "[") { const [v, ni] = parseValue(s, i); arr.push(v); i = ni; }
      else { const [k, v, ni] = parseResult(s, i); keys.add(k); arr.push(v); i = ni; }
      if (s[i] === ",") i++;
    }
    return [arr, i + 1];
  }
  throw new Error("valore MI non valido in posizione " + i);
}

function parseResult(s, i) {
  const eq = s.indexOf("=", i);
  if (eq < 0) throw new Error("risultato senza '='");
  const key = s.slice(i, eq);
  const [v, ni] = parseValue(s, eq + 1);
  return [key, v, ni];
}

function parseResults(s, i) {
  const out = {};
  while (i < s.length) {
    if (s[i] === ",") { i++; continue; }
    const [k, v, ni] = parseResult(s, i);
    out[k] = v; i = ni;
  }
  return out;
}

const REC = /^(\d*)([\^*+=~@&])/;

/** Una riga MI -> {type, token, cls, data, text} oppure null se non e' MI (output del programma). */
function parseLine(line) {
  if (line === "(gdb)" || line === "(gdb) ") return { type: "prompt" };
  const m = REC.exec(line);
  if (!m) return null;
  const token = m[1] ? Number(m[1]) : null;
  const kind = m[2];
  const rest = line.slice(m[0].length);
  try {
    if (kind === "~" || kind === "@" || kind === "&") {
      if (rest[0] !== '"') return null;
      const [text] = parseCString(rest, 0);
      return { type: kind === "~" ? "console" : kind === "@" ? "target" : "log", token, text };
    }
    const comma = rest.indexOf(",");
    const cls = comma < 0 ? rest : rest.slice(0, comma);
    const data = comma < 0 ? {} : parseResults(rest, comma + 1);
    const type = kind === "^" ? "result" : kind === "*" ? "exec" : kind === "+" ? "status" : "notify";
    return { type, token, cls, data };
  } catch (e) {
    return { type: "error", token, text: line, error: e.message };
  }
}

/** Quota una stringa per un comando MI. */
const quote = (s) => '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';

module.exports = { parseLine, parseValue, parseCString, quote };
