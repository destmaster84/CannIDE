const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const git = require("../lib/git");
let hasGit = true; try { execFileSync("git", ["--version"]); } catch (e) { hasGit = false; }
const T = { skip: !hasGit && "git non disponibile" };
const mk = async () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "git-")); await git.init(d); for (const [k, v] of [["user.email", "t@t.t"], ["user.name", "T"], ["commit.gpgsign", "false"]]) await git.run(d, ["config", k, v]); return fs.realpathSync(d); };

test("git: stato, stage, commit, log", T, async () => {
  const d = await mk(); assert.strictEqual(await git.repoRoot(d), d);
  fs.writeFileSync(path.join(d, "a.txt"), "uno\n"); fs.mkdirSync(path.join(d, "sub")); fs.writeFileSync(path.join(d, "sub", "b file.txt"), "due\n");
  let st = await git.status(d); assert.deepStrictEqual(st.files.map((f) => f.path).sort(), ["a.txt", "sub/b file.txt"]); assert.ok(st.files.every((f) => f.untracked && !f.staged));
  assert.match(await git.diff(d, { file: "a.txt" }), /\+uno/);
  await git.stage(d, ["a.txt"]); st = await git.status(d); assert.ok(st.files.find((f) => f.path === "a.txt").staged);
  await assert.rejects(() => git.commit(d, ""), /vuoto/);
  await git.commit(d, "primo"); assert.strictEqual((await git.log(d)).length, 1);
  fs.writeFileSync(path.join(d, "a.txt"), "uno\ndue\n"); st = await git.status(d);
  const f = st.files.find((x) => x.path === "a.txt"); assert.ok(f.changed && !f.staged && f.label === "modified");
  assert.deepStrictEqual(await git.lineChanges(d, "a.txt"), [{ from: 2, to: 2, kind: "add" }]);
  await git.stage(d, ["a.txt"]); assert.match(await git.diff(d, { file: "a.txt", staged: true }), /\+due/);
  await git.unstage(d, ["a.txt"]); assert.ok(!(await git.status(d)).files.find((x) => x.path === "a.txt").staged);
  await git.discard(d, ["a.txt"]); assert.strictEqual(fs.readFileSync(path.join(d, "a.txt"), "utf8").replace(/\r\n/g, "\n"), "uno\n");
  await git.discard(d, ["sub/b file.txt"]); assert.ok(!fs.existsSync(path.join(d, "sub", "b file.txt")));
  assert.match(await git.showFile(d, "a.txt"), /^uno/);
});
test("git: primo commit senza HEAD, unstage, messaggio multilinea", T, async () => {
  const d = await mk(); fs.writeFileSync(path.join(d, "x"), "1"); await git.stage(d, ["x"]); await git.unstage(d, ["x"]);
  assert.ok((await git.status(d)).files.every((f) => !f.staged));
  await git.stage(d, ["x"]); await git.commit(d, "titolo\n\ncorpo con \"virgolette\" e $variabili");
  assert.strictEqual((await git.log(d))[0].subject, "titolo");
});
test("git: branch, checkout, validazione e percorsi", T, async () => {
  const d = await mk(); fs.writeFileSync(path.join(d, "x"), "1"); await git.stage(d, ["x"]); await git.commit(d, "c1");
  await git.checkout(d, "feature/uno", { create: true });
  const bs = await git.branches(d); assert.ok(bs.find((b) => b.name === "feature/uno" && b.current));
  await assert.rejects(() => git.checkout(d, "--evil"), /non valido/); await assert.rejects(() => git.checkout(d, "a..b"), /non valido/);
  await assert.rejects(() => git.stage(d, ["../fuori"]), /fuori dal repository/);
  assert.strictEqual((await git.status(d)).branch.head, "feature/uno");
});
test("git: push/pull verso un remoto locale e rinominazioni", T, async () => {
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "gitr-")); execFileSync("git", ["init", "--bare", "-q", remote]);
  const d = await mk(); await git.run(d, ["remote", "add", "origin", remote]); fs.writeFileSync(path.join(d, "x"), "1"); await git.stage(d, ["x"]); await git.commit(d, "c1");
  await git.push(d); let st = await git.status(d); assert.ok(st.branch.upstream && st.branch.ahead === 0);
  fs.writeFileSync(path.join(d, "y"), "2"); await git.stage(d, ["y"]); await git.commit(d, "c2"); st = await git.status(d); assert.strictEqual(st.branch.ahead, 1);
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "gitc-")); execFileSync("git", ["clone", "-q", remote, d2]); assert.ok(fs.existsSync(path.join(d2, "x")));
  await git.push(d); await git.fetch(d);
  await git.run(d, ["mv", "x", "z"]); st = await git.status(d); const r = st.files.find((f) => f.path === "z"); assert.ok(r && r.orig === "x" && r.staged);
});
