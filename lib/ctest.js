// CTest: elenco dei test (--show-only=json-v1) e risultati (--output-junit).
"use strict";
const unesc = (s) => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** [{name, command, file, line}] dal JSON di `ctest --show-only=json-v1`; file/line = dove add_test() e' dichiarato. */
function parseList(text) {
  let j; try { j = JSON.parse(text); } catch (e) { return []; }
  const g = j.backtraceGraph || { files: [], nodes: [] };
  return (j.tests || []).map((t) => {
    const n = (g.nodes || [])[t.backtrace];
    return { name: t.name, command: (t.command || []).join(" "), file: n && g.files ? g.files[n.file] || "" : "", line: (n && n.line) || 0 };
  });
}

/** [{name, status:"pass"|"fail"|"skip", time, output}] dal file JUnit di ctest. */
function parseJunit(xml) {
  const out = [];
  const re = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = re.exec(String(xml)))) {
    const a = m[1], body = m[2] || "";
    const g = (k) => { const r = new RegExp("\\b" + k + '="([^"]*)"').exec(a); return r ? unesc(r[1]) : ""; };
    const status = /<failure\b|<error\b/.test(body) || g("status") === "fail" ? "fail" : /<skipped\b/.test(body) || g("status") === "notrun" ? "skip" : "pass";
    const so = /<system-out>([\s\S]*?)<\/system-out>/.exec(body);
    out.push({ name: g("name"), status, time: parseFloat(g("time")) || 0, output: so ? unesc(so[1]).replace(/^\n/, "") : "" });
  }
  return out;
}

/** Espressione per `ctest -R` che seleziona esattamente i nomi dati. */
function selector(names) { return "^(" + names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")$"; }

module.exports = { parseList, parseJunit, selector };
