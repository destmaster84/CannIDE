const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { LspClient, pathToUri, uriToPath } = require("../lib/lsp.js");

test("URI <-> percorso", () => {
  assert.equal(pathToUri("E:\\Sviluppi Software\\a b.c", "win32"), "file:///E:/Sviluppi%20Software/a%20b.c");
  assert.equal(uriToPath("file:///E:/Sviluppi%20Software/a%20b.c", "win32"), "E:\\Sviluppi Software\\a b.c");
  assert.equal(pathToUri("/home/u/x y.c", "linux"), "file:///home/u/x%20y.c");
  assert.equal(uriToPath("file:///home/u/x%20y.c", "linux"), "/home/u/x y.c");
});

test("client LSP con server finto: init, richiesta, notifica, risposta a richiesta del server", async () => {
  const notes = [];
  const c = new LspClient({ command: process.execPath, args: [path.join(__dirname, "fixtures", "fake-lsp-server.js")], onNotify: (m, p) => notes.push([m, p]) });
  const init = await c.initialize("file:///tmp", "/tmp");
  assert.deepEqual(init, { capabilities: {} });
  c.notify("textDocument/didOpen", { textDocument: { uri: "file:///tmp/a.c", languageId: "c", version: 1, text: "x" } });
  const hv = await c.request("textDocument/hover", { textDocument: { uri: "file:///tmp/a.c" }, position: { line: 0, character: 0 } });
  assert.equal(hv.contents, "ciao è");
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(notes.some(([m, p]) => m === "textDocument/publishDiagnostics" && p.uri === "file:///tmp/a.c"));
  await assert.rejects(c.request("sconosciuto", {}), /no/);
  await c.shutdown();
});

test("server inesistente: errore gestibile", async () => {
  let code = null;
  const c = new LspClient({ command: "comando-che-non-esiste-xyz", onExit: (cd) => { code = cd; } });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(c.alive, false);
  assert.equal(code, -1);
  await assert.rejects(c.request("x", {}), /non attivo/);
});
