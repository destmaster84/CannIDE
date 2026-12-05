// Parser dell'output di bitbake e tracker dei task.
"use strict";
const path = require("path");

const RUN = /^NOTE: Running (setscene )?task (\d+) of (\d+) \((.+):(do_\w+?)(?:_setscene)?\)\s*$/;
const FAIL = /^ERROR: Task \((.+):(do_\w+?)(?:_setscene)?\) failed with exit code '(-?\d+)'/;
const ERR = /^ERROR: (.*)$/;
const WARN = /^WARNING: (.*)$/;
const SUMMARY = /^Summary: (.*)$/;

function recipeFromFile(file) {
  const f = file.replace(/^((virtual|mc):[^:]*:)+/, "");
  const base = path.basename(f).replace(/\.(bb|bbappend)$/, "");
  return base.split("_")[0];
}

function parseLine(line) {
  let m = RUN.exec(line);
  if (m) return { type: "progress", setscene: !!m[1], n: +m[2], total: +m[3], file: m[4], recipe: recipeFromFile(m[4]), task: m[5] };
  m = FAIL.exec(line);
  if (m) return { type: "fail", file: m[1], recipe: recipeFromFile(m[1]), task: m[2], code: +m[3] };
  m = SUMMARY.exec(line);
  if (m) return { type: "summary", text: m[1] };
  m = ERR.exec(line);
  if (m) return { type: "error", text: m[1] };
  m = WARN.exec(line);
  if (m) return { type: "warning", text: m[1] };
  return null;
}

class TaskTracker {
  constructor() { this.reset(); }
  reset() { this.tasks = new Map(); this.n = 0; this.total = 0; this.errors = 0; this.warnings = 0; this.summary = ""; this.finished = null; }
  feed(line) {
    const ev = parseLine(line.trim());
    if (!ev) return null;
    if (ev.type === "progress") {
      this.n = Math.max(this.n, ev.n); this.total = ev.total;
      this.tasks.set(`${ev.file}:${ev.task}${ev.setscene ? ":s" : ""}`, { recipe: ev.recipe, task: ev.task, setscene: ev.setscene, status: "running", seq: ev.n });
    } else if (ev.type === "fail") {
      this.errors++;
      for (const [k, t] of this.tasks) if (k.startsWith(`${ev.file}:${ev.task}`) && !t.setscene) t.status = "failed";
      if (![...this.tasks.keys()].some((k) => k.startsWith(`${ev.file}:${ev.task}`))) this.tasks.set(`${ev.file}:${ev.task}`, { recipe: ev.recipe, task: ev.task, setscene: false, status: "failed", seq: this.n });
    } else if (ev.type === "error") this.errors++;
    else if (ev.type === "warning") this.warnings++;
    else if (ev.type === "summary") this.summary = ev.text;
    return ev;
  }
  finish(code) {
    this.finished = code;
    for (const t of this.tasks.values()) if (t.status === "running") t.status = code === 0 ? "done" : "stopped";
  }
  // Quando un task successivo parte, quelli precedenti sono molto probabilmente finiti: li marchiamo "done" solo a fine build.
  snapshot(limit = 300) {
    const rank = { failed: 0, running: 1, stopped: 2, done: 3 };
    return [...this.tasks.values()].sort((a, b) => rank[a.status] - rank[b.status] || b.seq - a.seq).slice(0, limit);
  }
}

module.exports = { parseLine, recipeFromFile, TaskTracker };
