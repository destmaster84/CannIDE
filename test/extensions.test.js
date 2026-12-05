const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path"), zlib = require("zlib"), http = require("http");
const X = require("../lib/extensions");

const { makeZip } = require("./zipmaker");
const vsix = (version = "1.0.0", extra = {}) => makeZip({
  "extension.vsixmanifest": "<x/>",
  "extension/package.json": JSON.stringify({ name: "mytheme", publisher: "Acme", version, displayName: "My Theme", engines: { vscode: "^1.80.0" }, contributes: { themes: [{ label: "Acme Light", uiTheme: "vs", path: "./themes/light.json" }], snippets: [{ language: "c", path: "./snippets/c.json" }] } }),
  "extension/themes/light.json": '{ // commento\n "type":"light", "colors": {"editor.background":"#ffffff","editor.foreground":"#111111", "focusBorder":"#0090f0",}, "tokenColors":[{"scope":["keyword.control","storage"],"settings":{"foreground":"#aa0000"}},{"scope":"comment","settings":{"foreground":"#00aa00"}}] }',
  "extension/snippets/c.json": '{ "for": { "prefix": "fori", "body": ["for (int ${1:i} = 0; $1 < ${2:n}; $1++) {", "\\t$0", "}"], "description": "ciclo" } }',
  ...extra,
});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ext-"));

test("cmpVersion", () => { assert.equal(X.cmpVersion("1.2.0", "1.10.0"), -1); assert.equal(X.cmpVersion("2.0.0", "2.0.0"), 0); assert.equal(X.cmpVersion("2.0.1", "2.0.0"), 1); });
test("parseJsonc accetta commenti e virgole finali, non tocca le stringhe", () => { assert.deepEqual(X.parseJsonc('{"a":"//x", /* c */ "b":[1,],}'), { a: "//x", b: [1] }); });
test("conversione degli snippet", () => {
  assert.equal(X.convertSnippetBody(["a $1 ${2:x}", "$0"]), "a ${1} ${2:x}\n${}");
  assert.equal(X.convertSnippetBody("for (${1:i}; $1 < ${2:n}; $1++)"), "for (${1:i}; ${1:i} < ${2:n}; ${1:i}++)");
  assert.equal(X.convertSnippetBody("${1|uno,due|} $TM_FILENAME"), "${1:uno} ");
});
test("installa un .vsix, elenca, legge tema e snippet, disinstalla", () => {
  const dir = tmp(), m = X.createManager({ dir });
  const e = m.installBuffer(vsix());
  assert.equal(e.id, "acme.mytheme"); assert.equal(e.hasCode, false);
  assert.equal(m.list().length, 1);
  const t = m.themeVars("acme.mytheme::Acme Light");
  assert.equal(t.base, "light"); assert.equal(t.vars["bg-editor"], "#ffffff"); assert.equal(t.vars["tok-keyword"], "#aa0000"); assert.equal(t.vars["tok-comment"], "#00aa00"); assert.equal(t.vars.accent, "#0090f0");
  const sn = m.allSnippets(); assert.equal(sn.length, 1); assert.equal(sn[0].prefix, "fori"); assert.match(sn[0].body, /\$\{1:i\}/);
  assert.equal(m.uninstall("acme.mytheme"), 1); assert.equal(m.list().length, 0);
  assert.throws(() => m.uninstall("acme.mytheme"));
});
test("l'aggiornamento sostituisce la versione precedente", () => {
  const dir = tmp(), m = X.createManager({ dir });
  m.installBuffer(vsix("1.0.0")); m.installBuffer(vsix("1.1.0"));
  const l = m.list(); assert.equal(l.length, 1); assert.equal(l[0].version, "1.1.0");
});
test("rifiuta percorsi fuori dalla cartella (zip-slip) e pacchetti senza manifest", () => {
  const dir = tmp(), m = X.createManager({ dir });
  assert.throws(() => m.installBuffer(vsix("1.0.0", { "extension/../../evil.txt": "x" })), /non sicuro/);
  assert.equal(fs.existsSync(path.join(dir, "..", "evil.txt")), false);
  assert.throws(() => m.installBuffer(makeZip({ "a.txt": "x" })), /package.json/);
  assert.throws(() => m.installBuffer(Buffer.from("non e' uno zip")), /zip/);
});
test("ricerca, installazione e aggiornamenti tramite un registro (server locale)", async () => {
  let latest = "1.0.0", url;
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith("/api/-/search")) { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ totalSize: 1, extensions: [{ namespace: "acme", name: "mytheme", version: latest, displayName: "My Theme", downloadCount: 5, files: { download: url + "/file/x.vsix" } }] })); }
    if (req.url.startsWith("/api/acme/mytheme")) return res.end(JSON.stringify({ namespace: "acme", name: "mytheme", version: latest, files: { download: url + "/file/x.vsix" } }));
    if (req.url === "/file/x.vsix") return res.end(vsix(latest));
    res.statusCode = 404; res.end("no");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r)); url = "http://127.0.0.1:" + srv.address().port;
  try {
    const m = X.createManager({ dir: tmp(), registry: () => url });
    const s = await m.search("theme"); assert.equal(s.items[0].id, "acme.mytheme");
    await m.install("acme.mytheme"); assert.equal(m.list()[0].version, "1.0.0");
    assert.deepEqual((await m.updates()).updates, []);
    latest = "1.2.0";
    const u = await m.updates(); assert.deepEqual(u.updates, [{ id: "acme.mytheme", from: "1.0.0", to: "1.2.0" }]);
    await m.install("acme.mytheme"); assert.equal(m.list()[0].version, "1.2.0");
    await assert.rejects(() => m.install("acme.inesistente"), /404/);
  } finally { srv.close(); }
});

// ---- S1: limiti contro le zip bomb ----
test("S1: readZip rifiuta un rapporto di compressione sospetto", () => {
  const bomb = makeZip({ "extension/package.json": "{}", "extension/big.bin": Buffer.alloc(5 * 1024 * 1024) });
  assert.throws(() => X.readZip(bomb, { maxRatio: 100 }), /rapporto di compressione/);
});
test("S1: readZip rifiuta file e pacchetti oltre i limiti e troppe voci", () => {
  const z = makeZip({ "a": Buffer.alloc(3000, 1), "b": Buffer.alloc(3000, 2) });
  assert.throws(() => X.readZip(z, { maxEntryBytes: 2000 }), /troppo grande/);
  assert.throws(() => X.readZip(z, { maxTotalBytes: 5000 }), /decompresso/);
  assert.throws(() => X.readZip(z, { maxEntries: 1 }), /troppe voci/);
  assert.equal(X.readZip(z).length, 2, "con i limiti di default uno zip normale passa");
});
test("S1: usize falsificato (piu' piccolo del reale) non fa allocare memoria e viene rifiutato", () => {
  const z = Buffer.from(makeZip({ "extension/x.bin": Buffer.alloc(1024 * 1024, 7) }));
  const cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  z.writeUInt32LE(10, cd + 24); // la directory centrale dichiara 10 byte
  const [e] = X.readZip(z);
  assert.equal(e.usize, 10);
  assert.throws(() => e.data(), /piu' grandi del dichiarato|non validi/);
});
test("S1: usize falsificato (piu' grande del reale) viene rifiutato", () => {
  const z = Buffer.from(makeZip({ "extension/x.txt": "ciao" }));
  const cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  z.writeUInt32LE(100, cd + 24);
  assert.throws(() => X.readZip(z)[0].data(), /dimensione decompressa diversa/);
});
test("S1: metodo non supportato, zip troncato e zip64 rifiutati", () => {
  const z = Buffer.from(makeZip({ "extension/x.txt": "ciao" }));
  const cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  const m = Buffer.from(z); m.writeUInt16LE(12, cd + 10);
  assert.throws(() => X.readZip(m), /non supportato/);
  const t = Buffer.from(z); t.writeUInt32LE(0xffffffff, cd + 20);
  assert.throws(() => X.readZip(t), /zip64/);
  assert.throws(() => X.readZip(z.subarray(0, 20)), /non valido|danneggiato/);
});
test("S1: installBuffer con bomba non installa nulla e non lascia file temporanei", () => {
  const dir = tmp(), m = X.createManager({ dir });
  const bomb = makeZip({
    "extension/package.json": JSON.stringify({ name: "bomb", publisher: "Evil", version: "1.0.0" }),
    "extension/big.bin": Buffer.alloc(8 * 1024 * 1024),
  });
  const z = Buffer.from(bomb);
  // dichiara 1 KB per un file da 8 MB: inflate deve fermarsi al limite dichiarato
  z.writeUInt32LE(1024, z.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24);
  assert.throws(() => m.installBuffer(z));
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(m.list().length, 0);
});

// ---- S2: integrita' e canale sicuro ----
test("S2: lo sha256 pubblicato dal registro deve corrispondere al pacchetto scaricato", async () => {
  const crypto = require("crypto");
  const pkg = vsix("1.0.0");
  let sha = crypto.createHash("sha256").update(pkg).digest("hex"), url;
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith("/api/acme/mytheme")) return res.end(JSON.stringify({ namespace: "acme", name: "mytheme", version: "1.0.0", files: { download: url + "/file/x.vsix", sha256: url + "/file/x.sha256" } }));
    if (req.url === "/file/x.vsix") return res.end(pkg);
    if (req.url === "/file/x.sha256") return res.end(sha + "  x.vsix\n");
    res.statusCode = 404; res.end("no");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r)); url = "http://127.0.0.1:" + srv.address().port;
  try {
    const dir = tmp(), m = X.createManager({ dir, registry: () => url });
    await m.install("acme.mytheme");
    assert.equal(m.list().length, 1, "hash corretto: installato");
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
    sha = "0".repeat(64);
    await assert.rejects(() => m.install("acme.mytheme"), /hash del pacchetto non corrispondente/);
    assert.equal(m.list().length, 0, "hash errato: niente installato");
    sha = "non-un-hash";
    await assert.rejects(() => m.install("acme.mytheme"), /hash del pacchetto non corrispondente/);
  } finally { srv.close(); }
});
test("S2: un registro http non locale viene rifiutato prima di qualunque connessione", async () => {
  const m = X.createManager({ dir: tmp(), registry: () => "http://registry.example.invalid" });
  await assert.rejects(() => m.search("x"), /connessione non sicura rifiutata/);
  await assert.rejects(() => m.latest ? m.latest("a.b") : m.install("a.b"), /connessione non sicura rifiutata/);
});
