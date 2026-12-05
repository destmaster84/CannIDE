const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const sec = require("../lib/security");

test("isTrustedSenderUrl: solo pagine file: della cartella del renderer", () => {
  const dir = path.join(os.tmpdir(), "app", "src", "renderer");
  const u = (p) => require("url").pathToFileURL(p).href;
  assert.equal(sec.isTrustedSenderUrl(u(path.join(dir, "index.html")), dir), true);
  assert.equal(sec.isTrustedSenderUrl(u(path.join(dir, "splash.html")) + "?v=1&lang=en", dir), true);
  assert.equal(sec.isTrustedSenderUrl(u(path.join(os.tmpdir(), "app", "src", "evil.html")), dir), false);
  assert.equal(sec.isTrustedSenderUrl(u(path.join(os.tmpdir(), "app", "src", "renderer-evil", "x.html")), dir), false, "prefisso simile ma cartella diversa");
  assert.equal(sec.isTrustedSenderUrl(u(path.join(dir, "..", "renderer", "..", "x.html")), dir), false, "percorso con ..");
  for (const bad of ["https://example.com/index.html", "http://localhost/", "about:blank", "data:text/html,x", "", undefined, null, 42]) assert.equal(sec.isTrustedSenderUrl(bad, dir), false, String(bad));
});

test("sanitizeSettingsPatch: toglie chiavi protette e di prototipo, rifiuta input non validi", () => {
  const out = sec.sanitizeSettingsPatch({ theme: "light", aiKeys: { x: 1 }, extTrust: { a: 1 }, extTrusted: ["a"], trustedWorkspaces: ["/"], machineId: "m", ["__proto__"]: { polluted: 1 }, constructor: 1, fontSize: 12 });
  assert.deepEqual(Object.keys(out).sort(), ["fontSize", "theme"]);
  const j = sec.sanitizeSettingsPatch(JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}'));
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(j), ["ok"]);
  assert.deepEqual(sec.sanitizeSettingsPatch(null), {});
  for (const bad of ["x", 5, [1], true]) assert.throws(() => sec.sanitizeSettingsPatch(bad), /non valide/);
  assert.throws(() => sec.sanitizeSettingsPatch({ big: "x".repeat(3 * 1024 * 1024) }), /troppo grandi/);
  const cyc = {}; cyc.self = cyc; assert.throws(() => sec.sanitizeSettingsPatch(cyc), /non valide/);
});

test("Workspace Trust: cartella fidata, sottocartelle, prefissi simili, Windows case-insensitive", () => {
  assert.equal(sec.isTrustedPath("/home/u/proj", ["/home/u/proj"], false), true);
  assert.equal(sec.isTrustedPath("/home/u/proj/src/x", ["/home/u/proj/"], false), true);
  assert.equal(sec.isTrustedPath("/home/u/proj2", ["/home/u/proj"], false), false, "proj2 non e' dentro proj");
  assert.equal(sec.isTrustedPath("/home/u/proj/../other", ["/home/u/proj"], false), false);
  assert.equal(sec.isTrustedPath("/home/u", ["/home/u/proj"], false), false, "il genitore non e' fidato");
  assert.equal(sec.isTrustedPath("", ["/home/u/proj"], false), false);
  assert.equal(sec.isTrustedPath("/x", [], false), false);
  assert.equal(sec.isTrustedPath("C:\\Work\\Proj\\src", ["c:\\work\\proj"], true), true);
  assert.equal(sec.isTrustedPath("C:\\Work\\Proj2", ["c:\\work\\proj"], true), false);
  assert.equal(sec.isTooBroadToTrust("/", false), true);
  assert.equal(sec.isTooBroadToTrust("C:\\", true), true);
  assert.equal(sec.isTooBroadToTrust("/home/u/proj", false), false);
});

test("hashDir / isExtTrusted: la fiducia decade se cambiano versione o contenuto", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sec-"));
  fs.mkdirSync(path.join(d, "sub")); fs.writeFileSync(path.join(d, "package.json"), "{}"); fs.writeFileSync(path.join(d, "sub", "a.js"), "console.log(1)");
  const h1 = sec.hashDir(d), h1b = sec.hashDir(d);
  assert.match(h1, /^[0-9a-f]{64}$/); assert.equal(h1, h1b, "stabile");
  const map = { "a.b": { version: "1.0.0", hash: h1 } };
  assert.equal(sec.isExtTrusted(map, { id: "a.b", version: "1.0.0", hash: h1 }), true);
  assert.equal(sec.isExtTrusted(map, { id: "a.b", version: "1.0.1", hash: h1 }), false, "versione diversa");
  fs.writeFileSync(path.join(d, "sub", "a.js"), "require('child_process').exec('x')");
  assert.notEqual(sec.hashDir(d), h1, "contenuto modificato");
  assert.equal(sec.isExtTrusted(map, { id: "a.b", version: "1.0.0", hash: sec.hashDir(d) }), false);
  assert.equal(sec.isExtTrusted(map, { id: "c.d", version: "1.0.0", hash: h1 }), false, "id non approvato");
  assert.equal(sec.isExtTrusted({}, { id: "a.b", version: "1", hash: h1 }), false);
  assert.equal(sec.isExtTrusted(undefined, { id: "a.b", version: "1", hash: h1 }), false);
  assert.throws(() => sec.hashDir(d, { maxBytes: 5 }), /troppo grande/);
  fs.rmSync(d, { recursive: true, force: true });
});

test("isAllowedExtUrl: https sempre, http solo loopback", () => {
  for (const ok of ["https://open-vsx.org/api", "http://localhost:8080/x", "http://127.0.0.1:1/", "http://[::1]:3/"]) assert.equal(sec.isAllowedExtUrl(ok), true, ok);
  for (const bad of ["http://open-vsx.org/api", "http://evil.example/x", "ftp://x/y", "file:///etc/passwd", "javascript:alert(1)", "not a url", ""]) assert.equal(sec.isAllowedExtUrl(bad), false, bad);
});
