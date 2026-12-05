"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const git = require("../lib/git");

const hasGit = spawnSync("git", ["--version"]).status === 0;
test("blame e righe cambiate rispetto a HEAD", { skip: !hasGit && "git assente" }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "gb-"));
  try {
    const sh = (...a) => assert.strictEqual(spawnSync("git", a, { cwd: d, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "a@x", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "a@x" } }).status, 0, a.join(" "));
    sh("init", "-q"); fs.writeFileSync(path.join(d, "a.c"), "uno\ndue\ntre\n"); sh("add", "."); sh("commit", "-q", "-m", "primo");
    const b = await git.blame(d, "a.c", 2);
    assert.strictEqual(b.author, "Ada"); assert.strictEqual(b.summary, "primo"); assert.strictEqual(b.uncommitted, false);
    fs.writeFileSync(path.join(d, "a.c"), "uno\nDUE\ntre\nquattro\n");
    const ch = await git.lineChanges(d, "a.c");
    assert.deepStrictEqual(ch.map((c) => [c.from, c.to, c.kind]), [[2, 2, "mod"], [4, 4, "add"]]);
    assert.strictEqual((await git.blame(d, "a.c", 4)).uncommitted, true);
    fs.writeFileSync(path.join(d, "n.c"), "x\n"); assert.strictEqual(await git.blame(d, "n.c", 1), null);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
