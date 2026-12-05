"use strict";
// Client Git: usa l'eseguibile `git` del sistema (nessuna dipendenza). Tutti gli argomenti passano come array (niente shell).
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

const MAX = 20 * 1024 * 1024;
function run(cwd, args, { input, env, ok = [0], timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const cp = execFile("git", args, { cwd, maxBuffer: MAX, timeout, windowsHide: true, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: process.env.GIT_ASKPASS || "", LC_ALL: "C", ...(env || {}) } }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : -1) : 0;
      if (err && err.code === "ENOENT") return reject(new Error("git non trovato: installalo e aggiungilo al PATH"));
      if (!ok.includes(code)) return reject(new Error((stderr || stdout || (err && err.message) || "git ha fallito").trim().slice(0, 4000)));
      resolve({ out: stdout, err: stderr, code });
    });
    if (input !== undefined) { cp.stdin.on("error", () => {}); cp.stdin.end(input); }
  });
}
const safePath = (root, p) => { const abs = path.resolve(root, p); if (abs !== path.resolve(root) && !abs.startsWith(path.resolve(root) + path.sep)) throw new Error("percorso fuori dal repository: " + p); return path.relative(root, abs).split(path.sep).join("/") || "."; };
const refOk = (n) => typeof n === "string" && /^[A-Za-z0-9][A-Za-z0-9._/#@+-]{0,200}$/.test(n) && !n.includes("..") && !n.endsWith("/") && !n.endsWith(".lock");

async function version() { try { return (await run(process.cwd(), ["--version"])).out.trim(); } catch (e) { return null; } }
async function repoRoot(dir) { try { const r = await run(dir, ["rev-parse", "--show-toplevel"]); return path.resolve(r.out.trim()); } catch (e) { return null; } }
async function init(dir) { await run(dir, ["init"]); return repoRoot(dir); }

const STAT = { M: "modified", A: "added", D: "deleted", R: "renamed", C: "copied", T: "typechange", U: "conflict", "?": "untracked" };
/** git status --porcelain=v2 --branch -z -> {branch:{head,oid,upstream,ahead,behind}, files:[{path,orig,index,work,staged,untracked,conflict}]} */
async function status(root) {
  const r = await run(root, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]);
  const parts = r.out.split("\0"); const branch = { head: "", oid: "", upstream: "", ahead: 0, behind: 0 }; const files = [];
  for (let i = 0; i < parts.length; i++) {
    const l = parts[i]; if (!l) continue;
    if (l.startsWith("# branch.head ")) branch.head = l.slice(14);
    else if (l.startsWith("# branch.oid ")) branch.oid = l.slice(13);
    else if (l.startsWith("# branch.upstream ")) branch.upstream = l.slice(18);
    else if (l.startsWith("# branch.ab ")) { const m = /\+(\d+) -(\d+)/.exec(l); if (m) { branch.ahead = +m[1]; branch.behind = +m[2]; } }
    else if (l[0] === "1") { const f = l.split(" "); const xy = f[1]; files.push({ path: f.slice(8).join(" "), index: xy[0], work: xy[1] }); }
    else if (l[0] === "2") { const f = l.split(" "); const xy = f[1]; files.push({ path: f.slice(9).join(" "), orig: parts[++i], index: xy[0], work: xy[1] }); }
    else if (l[0] === "u") { const f = l.split(" "); files.push({ path: f.slice(10).join(" "), index: "U", work: "U", conflict: true }); }
    else if (l[0] === "?") files.push({ path: l.slice(2), index: ".", work: "?", untracked: true });
  }
  for (const f of files) { f.staged = !f.untracked && f.index !== "." && !f.conflict; f.changed = f.untracked || f.conflict || f.work !== "."; f.label = STAT[f.conflict ? "U" : f.untracked ? "?" : f.index !== "." ? f.index : f.work] || "modified"; }
  return { branch, files, root };
}
async function diff(root, { file, staged, commit } = {}) {
  if (commit) { if (!/^[0-9a-f]{4,40}$/i.test(commit)) throw new Error("commit non valido"); return (await run(root, ["show", "--no-color", "--stat", "--patch", commit])).out; }
  const rel = file ? safePath(root, file) : null;
  if (file && !staged) { const st = await status(root); const f = st.files.find((x) => x.path === rel); if (f && f.untracked) return (await run(root, ["diff", "--no-color", "--no-index", "--", process.platform === "win32" ? "NUL" : "/dev/null", rel], { ok: [0, 1] })).out; }
  return (await run(root, ["diff", "--no-color", ...(staged ? ["--cached"] : []), ...(rel ? ["--", rel] : [])])).out;
}
async function hasHead(root) { try { await run(root, ["rev-parse", "--verify", "-q", "HEAD"]); return true; } catch (e) { return false; } }
const many = (root, paths) => (paths && paths.length ? paths.map((p) => safePath(root, p)) : []);
async function stage(root, paths) { const p = many(root, paths); if (!p.length) return; await run(root, ["add", "-A", "--", ...p]); }
async function unstage(root, paths) { const p = many(root, paths); if (!p.length) return; if (await hasHead(root)) await run(root, ["restore", "--staged", "--", ...p]); else await run(root, ["rm", "--cached", "-r", "-q", "--", ...p]); }
/** Annulla le modifiche del working tree (irreversibile); per i file non tracciati li elimina. */
async function discard(root, files) {
  const st = await status(root);
  for (const f of files || []) {
    const rel = safePath(root, f); const e = st.files.find((x) => x.path === rel);
    if (e && e.untracked) fs.rmSync(path.join(root, rel), { recursive: true, force: true });
    else await run(root, ["restore", "--worktree", "--", rel]);
  }
}
async function commit(root, message, { amend = false, all = false } = {}) {
  const msg = String(message || "").trim(); if (!msg && !amend) throw new Error("messaggio di commit vuoto");
  const st = await status(root); if (!amend && !all && !st.files.some((f) => f.staged)) throw new Error("nessuna modifica in stage");
  const args = ["commit", ...(all ? ["-a"] : []), ...(amend ? ["--amend"] : []), ...(msg ? ["-F", "-"] : ["--no-edit"])];
  const r = await run(root, args, { input: msg });
  return r.out.trim().split("\n")[0];
}
async function log(root, { limit = 50, file, skip = 0 } = {}) {
  if (!(await hasHead(root))) return [];
  const args = ["log", `-n${Math.min(Math.max(limit | 0, 1), 500)}`, `--skip=${skip | 0}`, "--date=relative", "--pretty=format:%H%x1f%h%x1f%an%x1f%ar%x1f%s%x1f%D%x1e"];
  if (file) args.push("--", safePath(root, file));
  const r = await run(root, args);
  return r.out.split("\x1e").map((x) => x.replace(/^\n/, "")).filter(Boolean).map((x) => { const [hash, short, author, when, subject, refs] = x.split("\x1f"); return { hash, short, author, when, subject, refs: refs || "" }; });
}
async function branches(root) {
  const r = await run(root, ["for-each-ref", "--format=%(refname:short)%1f%(HEAD)%1f%(refname)%1f%(upstream:short)", "refs/heads", "refs/remotes"]);
  return r.out.split("\n").filter(Boolean).map((l) => { const [name, head, ref, upstream] = l.split("\x1f"); return { name, current: head === "*", remote: ref.startsWith("refs/remotes/"), upstream: upstream || "" }; }).filter((b) => !b.name.endsWith("/HEAD"));
}
async function checkout(root, name, { create = false } = {}) {
  if (!refOk(name)) throw new Error("nome di branch non valido");
  const st = await status(root);
  if (!create && st.files.some((f) => f.conflict)) throw new Error("risolvi prima i conflitti");
  await run(root, create ? ["switch", "-c", name] : ["switch", name]);
}
async function remotes(root) { return (await run(root, ["remote"])).out.split("\n").filter(Boolean); }
const net = (root, args) => run(root, args, { timeout: 300000 });
async function fetch(root) { return (await net(root, ["fetch", "--all", "--prune"])).err.trim() || "ok"; }
async function pull(root) { return (await net(root, ["pull", "--ff-only"])).out.trim() || "ok"; }
async function push(root) {
  const st = await status(root);
  const args = st.branch.upstream ? ["push"] : ["push", "-u", (await remotes(root))[0] || "origin", st.branch.head];
  const r = await net(root, args); return (r.err + r.out).trim() || "ok";
}
async function stash(root, { pop = false } = {}) { return (await run(root, pop ? ["stash", "pop"] : ["stash", "push", "--include-untracked"])).out.trim(); }
async function showFile(root, file, rev = "HEAD") { return (await run(root, ["show", `${rev === ":" ? "" : rev}:${safePath(root, file)}`])).out; }
/** Linee modificate rispetto a HEAD (per il margine dell'editor): [{from,to,kind:'add'|'mod'|'del'}] numerate da 1. */
async function lineChanges(root, file) {
  const rel = safePath(root, file); if (!(await hasHead(root))) return [];
  const r = await run(root, ["diff", "--no-color", "-U0", "HEAD", "--", rel]);
  const out = []; for (const m of r.out.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) { const oc = m[2] === undefined ? 1 : +m[2], nc = m[4] === undefined ? 1 : +m[4], ns = +m[3]; out.push(nc === 0 ? { from: Math.max(ns, 1), to: Math.max(ns, 1), kind: "del" } : { from: ns, to: ns + nc - 1, kind: oc === 0 ? "add" : "mod" }); }
  return out;
}
/** Chi ha modificato una riga: {hash, short, author, date, summary, uncommitted}. */
async function blame(root, file, line) {
  const rel = safePath(root, file); if (!(await hasHead(root))) return null;
  const r = await run(root, ["blame", "--porcelain", "-L", `${Number(line)},${Number(line)}`, "--", rel], { ok: [0, 128] });
  const out = r.out || ""; const hash = (out.match(/^([0-9a-f]{40}) /) || [])[1]; if (!hash) return null;
  const f = (k) => ((out.match(new RegExp("^" + k + " (.*)$", "m")) || [])[1] || "");
  const t = Number(f("author-time"));
  return { hash, short: hash.slice(0, 8), author: f("author"), date: t ? new Date(t * 1000).toISOString().slice(0, 10) : "", summary: f("summary"), uncommitted: /^0+$/.test(hash) };
}
/** Clona in <parent>/<nome>; accetta solo https, ssh, git, file e la forma scp (utente@host:percorso). */
async function clone(url, parent, name) {
  url = String(url || "").trim();
  if (!/^(https?|ssh|git|file):\/\/[^\s]+$/i.test(url) && !/^[\w.-]+@[\w.-]+:[^\s]+$/.test(url)) throw new Error("URL del repository non valido");
  const base = (name || url.replace(/[\/:]+$/, "").split(/[\/:]/).pop() || "repo").replace(/\.git$/i, "");
  if (!/^[\w.-]+$/.test(base) || base.startsWith("-")) throw new Error("nome della cartella non valido");
  const dest = path.join(parent, base); if (fs.existsSync(dest)) throw new Error("la cartella esiste già: " + dest);
  await run(parent, ["-c", "protocol.ext.allow=never", "clone", "--", url, dest], { timeout: 600000 });
  return dest;
}
module.exports = { blame, clone, run, version, repoRoot, init, status, diff, stage, unstage, discard, commit, log, branches, checkout, remotes, fetch, pull, push, stash, showFile, lineChanges, refOk, safePath };
