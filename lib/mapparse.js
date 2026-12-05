// Analisi del file .map di GNU ld: uso di FLASH/RAM per regione, sezione e file oggetto, e confronto tra due build.
"use strict";
const { spawnSync } = require("child_process");

const hexn = (s) => parseInt(s, 16);
const baseName = (p) => String(p).replace(/\\/g, "/").split("/").pop();

/** Nome leggibile dell'origine: "libc_nano.a(lib_a-printf.o)" -> {name:"libc_nano.a", member:"printf.o"}; "build/x/main.c.obj" -> "main.c". */
function who(src) {
  const s = String(src).trim().replace(/\\/g, "/");
  const m = /^(.*\/)?([^/()]+\.a)\((.+)\)$/.exec(s);
  if (m) return { name: m[2], member: m[3].replace(/^lib_a-/, "") };
  const f = baseName(s).replace(/\.(obj|o)$/, "");
  return { name: f, member: "" };
}

function parse(text) {
  const lines = String(text).split(/\r?\n/);
  const regions = [];
  let i = lines.findIndex((l) => /^Memory Configuration/.test(l));
  if (i >= 0) for (i += 3; i < lines.length && lines[i].trim(); i++) {
    const m = /^(\S+)\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)\s*(\S*)/i.exec(lines[i]);
    if (m && m[1] !== "*default*") regions.push({ name: m[1], origin: hexn(m[2]), length: hexn(m[3]), attr: m[4] || "", used: 0 });
  }
  const regionOf = (a) => regions.find((r) => a >= r.origin && a < r.origin + r.length) || null;
  const start = lines.findIndex((l) => /^Linker script and memory map/.test(l));
  const sections = [], objs = new Map();
  let cur = null, pendingIn = null, pendingOut = null;
  const addIn = (name, addr, size, src) => {
    if (!cur || !size || !(regionOf(cur.vma) || regionOf(cur.lma))) return;
    const r = regionOf(addr); const w = who(src);
    const key = w.name + (w.member ? "(" + w.member + ")" : "");
    const o = objs.get(key) || { name: w.name, member: w.member, size: 0, regions: {} };
    o.size += size; if (r) o.regions[r.name] = (o.regions[r.name] || 0) + size;
    objs.set(key, o);
    cur.inputs += size;
  };
  for (let k = start + 1; start >= 0 && k < lines.length; k++) {
    const l = lines[k];
    if (/^\/DISCARD\/|^OUTPUT\(|^Cross Reference/.test(l)) { if (/^Cross Reference/.test(l)) break; continue; }
    let m;
    if (pendingOut) { m = /^\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)(?:\s+load address (0x[0-9a-f]+))?/i.exec(l); const nm = pendingOut; pendingOut = null; if (m) { cur = { name: nm, vma: hexn(m[1]), size: hexn(m[2]), lma: m[3] ? hexn(m[3]) : hexn(m[1]), inputs: 0 }; sections.push(cur); continue; } }
    if (/^\.\S+$/.test(l)) { pendingOut = l.trim(); continue; }
    if ((m = /^(\.\S+)\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)(?:\s+load address (0x[0-9a-f]+))?/i.exec(l))) { cur = { name: m[1], vma: hexn(m[2]), size: hexn(m[3]), lma: m[4] ? hexn(m[4]) : hexn(m[2]), inputs: 0 }; sections.push(cur); continue; }
    if (pendingIn) { m = /^\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)\s+(.+)$/i.exec(l); const nm = pendingIn; pendingIn = null; if (m) { addIn(nm, hexn(m[1]), hexn(m[2]), m[3]); continue; } }
    if ((m = /^ (\S+)\s*$/.exec(l)) && !/^\s*\*/.test(l)) { pendingIn = m[1]; continue; }
    if ((m = /^ (\S+)\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+)\s+(.+)$/i.exec(l))) addIn(m[1], hexn(m[2]), hexn(m[3]), m[4]);
  }
  const noload = (s) => /^\.(bss|heap|stack|noinit)|COMMON/.test(s.name) && s.lma === s.vma;
  for (const s of sections) {
    s.region = (regionOf(s.vma) || {}).name || "";
    if (!s.size) continue;
    const rv = regionOf(s.vma), rl = regionOf(s.lma);
    if (rv) rv.used += s.size;
    if (rl && s.lma !== s.vma) rl.used += s.size; // valori iniziali copiati dalla flash
    s.noload = noload(s);
  }
  for (const r of regions) r.pct = r.length ? Math.round((r.used / r.length) * 1000) / 10 : 0;
  return { regions, sections: sections.filter((s) => s.size > 0 && (s.region || regionOf(s.lma))), objects: [...objs.values()].sort((a, b) => b.size - a.size) };
}

/** Simboli piu' grandi (da `nm -S --size-sort`): [{name, size, type}] */
function symbols(elf, nm, limit = 40) {
  const r = spawnSync(nm || "nm", ["-S", "--size-sort", "-C", "-r", elf], { encoding: "utf8", timeout: 20000 });
  if (r.status !== 0) return [];
  return r.stdout.split("\n").map((l) => /^\S+\s+(\S+)\s+(\S)\s+(.+)$/.exec(l)).filter(Boolean).map((m) => ({ size: hexn(m[1]), type: m[2], name: m[3] })).slice(0, limit);
}

/** Differenza tra due analisi: regioni e file oggetto con variazione di dimensione. */
function compare(a, b) {
  const rm = new Map((a.regions || []).map((r) => [r.name, r]));
  const regions = b.regions.map((r) => ({ name: r.name, before: (rm.get(r.name) || {}).used || 0, after: r.used, delta: r.used - ((rm.get(r.name) || {}).used || 0) }));
  const key = (o) => o.name + (o.member ? "(" + o.member + ")" : "");
  const am = new Map((a.objects || []).map((o) => [key(o), o.size]));
  const seen = new Set();
  const objects = [];
  for (const o of b.objects) { const k = key(o); seen.add(k); const before = am.get(k) || 0; if (o.size !== before) objects.push({ name: k, before, after: o.size, delta: o.size - before }); }
  for (const [k, v] of am) if (!seen.has(k)) objects.push({ name: k, before: v, after: 0, delta: -v });
  objects.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  return { regions, objects };
}

module.exports = { parse, symbols, compare, who };
