const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const { writeFileAtomic } = require("../lib/fsutil");
const S = require("../lib/search");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "fsu-"));

test("writeFileAtomic: crea, sostituisce, non lascia temporanei, conserva i permessi", () => {
  const d = tmp(), f = path.join(d, "a.txt");
  writeFileAtomic(f, "uno");
  assert.equal(fs.readFileSync(f, "utf8"), "uno");
  if (process.platform !== "win32") fs.chmodSync(f, 0o750);
  writeFileAtomic(f, Buffer.from("dueè"));
  assert.equal(fs.readFileSync(f, "utf8"), "dueè");
  if (process.platform !== "win32") assert.equal(fs.statSync(f).mode & 0o777, 0o750, "permessi conservati");
  assert.deepEqual(fs.readdirSync(d), ["a.txt"], "nessun file temporaneo");
  fs.rmSync(d, { recursive: true, force: true });
});
test("writeFileAtomic: file grande e un fallimento non tocca l'originale", () => {
  const d = tmp(), f = path.join(d, "big.bin");
  const big = Buffer.alloc(5 * 1024 * 1024, 7);
  writeFileAtomic(f, big);
  assert.equal(fs.statSync(f).size, big.length);
  assert.throws(() => writeFileAtomic(path.join(d, "no", "dir", "x"), "x"));
  assert.equal(fs.statSync(f).size, big.length);
  assert.deepEqual(fs.readdirSync(d), ["big.bin"]);
  fs.rmSync(d, { recursive: true, force: true });
});
test("writeFileAtomic: un link simbolico resta un link e il bersaglio viene aggiornato", { skip: process.platform === "win32" }, () => {
  const d = tmp(), real = path.join(d, "real.txt"), link = path.join(d, "link.txt");
  fs.writeFileSync(real, "vecchio"); fs.symlinkSync(real, link);
  writeFileAtomic(link, "nuovo");
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.readFileSync(real, "utf8"), "nuovo");
  fs.rmSync(d, { recursive: true, force: true });
});

test("search: ricerca e sostituzione in worker con regex valide", async () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "a.c"), "int foo = 1;\r\nint Foo = 2;\r\n");
  fs.writeFileSync(path.join(d, "b.c"), "nessuna corrispondenza");
  const r = await S.runJob("search", { root: d, query: "foo", caseSensitive: false });
  assert.equal(r.hits.length, 2);
  const rep = await S.runJob("replace", { files: [path.join(d, "a.c")], replacement: "bar", query: "foo", caseSensitive: true });
  assert.deepEqual(rep, { changed: 1, count: 1 });
  assert.equal(fs.readFileSync(path.join(d, "a.c"), "utf8"), "int bar = 1;\r\nint Foo = 2;\r\n", "i file CRLF restano CRLF");
  fs.rmSync(d, { recursive: true, force: true });
});
test("search: regex non valida e parametri errati danno errori chiari", async () => {
  await assert.rejects(() => S.runJob("search", { root: "/tmp", query: "(", regex: true }), /espressione regolare non valida/);
  await assert.rejects(() => S.runJob("search", { root: "/tmp", query: "" }), /mancante/);
  await assert.rejects(() => S.runJob("replace", { files: "x", replacement: "y", query: "a" }), /elenco file/);
  await assert.rejects(() => S.runJob("rm -rf", {}), /operazione non valida/);
});
test("S6: una regex catastrofica (ReDoS) viene interrotta dal timeout senza bloccare il processo", async () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "evil.txt"), "a".repeat(40) + "!");
  let ticks = 0; const iv = setInterval(() => ticks++, 20);   // il loop principale deve continuare a girare
  const t0 = Date.now();
  await assert.rejects(() => S.runJob("search", { root: d, query: "^(a+)+$", regex: true }, { timeoutMs: 700 }), /troppo lenta/);
  clearInterval(iv);
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, "interrotta entro il timeout (" + ms + " ms)");
  assert.ok(ticks >= 10, "il thread principale non e' rimasto bloccato (tick=" + ticks + ")");
  fs.rmSync(d, { recursive: true, force: true });
});
