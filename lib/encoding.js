// Codifiche dei file di testo: rilevamento (BOM, UTF-8 valido, ripiego Windows-1252), decodifica e codifica.
"use strict";
const iconv = require("iconv-lite");

/** Codifiche proposte nell'interfaccia: [id, etichetta]. Gli id sono quelli di iconv-lite. */
const ENCODINGS = [
  ["utf8", "UTF-8"], ["utf8bom", "UTF-8 con BOM"], ["utf16le", "UTF-16 LE"], ["utf16be", "UTF-16 BE"],
  ["windows-1252", "Windows-1252 (Europa occidentale)"], ["iso-8859-1", "ISO-8859-1 (Latin-1)"], ["iso-8859-15", "ISO-8859-15 (Latin-9)"], ["windows-1250", "Windows-1250 (Europa centrale)"],
  ["windows-1251", "Windows-1251 (cirillico)"], ["koi8-r", "KOI8-R"], ["windows-1253", "Windows-1253 (greco)"], ["windows-1254", "Windows-1254 (turco)"],
  ["cp437", "CP437 (DOS)"], ["cp850", "CP850 (DOS Europa occidentale)"], ["shift_jis", "Shift_JIS"], ["euc-jp", "EUC-JP"], ["gbk", "GBK"], ["gb18030", "GB18030"], ["big5", "Big5"], ["euc-kr", "EUC-KR"],
];
const IDS = new Set(ENCODINGS.map((e) => e[0]));
const label = (id) => (ENCODINGS.find((e) => e[0] === id) || [id, id])[1];
const isKnown = (id) => IDS.has(id);

const isUtf8 = (buf) => { try { new TextDecoder("utf-8", { fatal: true }).decode(buf); return true; } catch (e) { return false; } };

/** Rileva la codifica di un buffer. Ritorna {id, bomLength}. */
function detect(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { id: "utf8bom", bomLength: 3 };
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { id: "utf16le", bomLength: 2 };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { id: "utf16be", bomLength: 2 };
  // UTF-16 senza BOM: molti byte nulli alternati nei primi byte
  const n = Math.min(buf.length, 400);
  if (n >= 8) {
    let even = 0, odd = 0;
    for (let i = 0; i < n; i++) if (buf[i] === 0) { if (i % 2) odd++; else even++; }
    if (odd > n / 4 && even === 0) return { id: "utf16le", bomLength: 0 };
    if (even > n / 4 && odd === 0) return { id: "utf16be", bomLength: 0 };
  }
  if (isUtf8(buf)) return { id: "utf8", bomLength: 0 };
  return { id: "windows-1252", bomLength: 0 };
}

/** Un file e' binario se contiene byte nulli e non e' UTF-16. */
function looksBinary(buf) {
  const d = detect(buf);
  if (d.id === "utf16le" || d.id === "utf16be") return false;
  return buf.subarray(0, 8000).includes(0);
}

function decode(buf, id) {
  switch (id) {
    case "utf8bom": return buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.toString("utf8", 3) : buf.toString("utf8");
    case "utf8": return new TextDecoder("utf-8").decode(buf).replace(/^﻿/, "");
    case "utf16le": return iconv.decode(buf, "utf16le", { stripBOM: true });
    case "utf16be": return iconv.decode(buf, "utf16-be", { stripBOM: true });
    default: if (!iconv.encodingExists(id)) throw new Error("codifica non supportata: " + id); return iconv.decode(buf, id);
  }
}

function encode(text, id) {
  switch (id) {
    case "utf8bom": return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, "utf8")]);
    case "utf8": return Buffer.from(text, "utf8");
    case "utf16le": return Buffer.concat([Buffer.from([0xff, 0xfe]), iconv.encode(text, "utf16le")]);
    case "utf16be": return Buffer.concat([Buffer.from([0xfe, 0xff]), iconv.encode(text, "utf16-be")]);
    default: if (!iconv.encodingExists(id)) throw new Error("codifica non supportata: " + id); return iconv.encode(text, id);
  }
}

/** Il testo e' rappresentabile nella codifica? (altrimenti iconv sostituisce i caratteri con '?'). */
function canRepresent(text, id) {
  if (id === "utf8" || id === "utf8bom" || id === "utf16le" || id === "utf16be") return true;
  try { return decode(encode(text, id), id) === text; } catch (e) { return false; }
}

module.exports = { ENCODINGS, label, isKnown, detect, decode, encode, looksBinary, canRepresent };
