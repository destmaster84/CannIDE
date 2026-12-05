const test = require("node:test");
const assert = require("node:assert");

test("util.mjs", async () => {
  const u = await import("../src/renderer/util.mjs");
  assert.equal(u.basename("E:\\a b\\c.txt"), "c.txt");
  assert.equal(u.dirname("E:\\a b\\c.txt"), "E:\\a b");
  assert.equal(u.dirname("/a/b/c.txt"), "/a/b");
  assert.equal(u.joinPath("E:\\x", "y", "z.c"), "E:\\x\\y\\z.c");
  assert.equal(u.joinPath("/x/", "y"), "/x/y");
  assert.equal(u.extname("a/B.CPP"), "cpp");
  assert.equal(u.extname(".config"), "");
  assert.equal(u.relPath("E:\\p", "E:\\p\\src\\a.c"), "src\\a.c");
  assert.ok(u.samePath("e:\\P\\a.c", "E:/p/a.c"));
  assert.equal(u.pathToUri("E:\\Sviluppi Software\\a.c"), "file:///E:/Sviluppi%20Software/a.c");
  assert.equal(u.uriToPath("file:///E:/Sviluppi%20Software/a.c", true), "E:\\Sviluppi Software\\a.c");
  assert.equal(u.uriToPath("file:///home/u/a%20b.c", false), "/home/u/a b.c");
  // fuzzy
  assert.ok(u.fuzzyScore("mnc", "src/main.c") > 0);
  assert.equal(u.fuzzyScore("zzz", "src/main.c"), 0);
  assert.ok(u.fuzzyScore("main", "src/main.c") > u.fuzzyScore("main", "src/domain/xx.c"));
  // posizioni
  const t = "ab\ncde\n\nf";
  assert.equal(u.lineColToOffset(t, 1, 2), 5);
  assert.equal(u.lineColToOffset(t, 1, 99), 6);
  assert.deepEqual(u.offsetToLineCol(t, 5), { line: 1, character: 2 });
  assert.deepEqual(u.offsetToLineCol(t, 8), { line: 3, character: 0 });
  // edit
  const out = u.applyTextEdits("int foo = 1;\nfoo++;\n", [
    { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } }, newText: "barbaz" },
    { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } }, newText: "barbaz" }]);
  assert.equal(out, "int barbaz = 1;\nbarbaz++;\n");
  const m = u.workspaceEditChanges({ documentChanges: [{ textDocument: { uri: "file:///a" }, edits: [1] }], changes: { "file:///b": [2] } });
  assert.deepEqual([...m.keys()], ["file:///b", "file:///a"]);
  // snippet
  assert.equal(u.lspSnippetToCm("foo(${1:int a}, ${2:b})$0"), "foo(${1:int a}, ${2:b})");
  assert.equal(u.lspSnippetToCm("if ($1) {\n\t$0\n}"), "if (${1}) {\n\t\n}");
  assert.equal(u.completionType(3), "function");
  assert.equal(u.lspLanguageId("x.c"), "c");
  assert.equal(u.lspLanguageId("x.h"), "cpp");
  assert.equal(u.isCppFile("a.txt"), false);
  const hb = u.hoverBlocks({ kind: "markdown", value: "### function\n---\n```cpp\nint f(int x)\n```\ndocs" });
  assert.deepEqual(hb.map((b) => b.code), [false, true, false]);
});

// B1: il pannello Problemi si rompeva con 2+ diagnostiche per file (comparatore con variabile non ancora inizializzata).
test("groupProblems: 2+ diagnostiche nello stesso file, ordine e filtro", async () => {
  const { groupProblems } = await import("../src/renderer/util.mjs");
  const d = (file, line, severity, message = "m") => ({ file, line, col: 1, severity, message });
  const byFile = new Map([
    ["a", [d("/p/b.c", 9, "warning"), d("/p/b.c", 3, "error"), d("/p/b.c", 1, "info")]],
    ["b", [d("/p/a.c", 5, "error", "undeclared x"), d("/p/a.c", 2, "error", "expected ;")]],
  ]);
  const g = groupProblems(byFile);
  assert.deepEqual(g.map((x) => x[0]), ["/p/a.c", "/p/b.c"], "file in ordine alfabetico");
  assert.deepEqual(g[0][2].map((x) => x.line), [2, 5], "stessa gravita': per riga");
  assert.deepEqual(g[1][2].map((x) => x.severity), ["error", "warning", "info"], "errori prima");
  assert.equal(g[1][1], 3);
  assert.deepEqual(groupProblems(byFile, "UNDECLARED").map((x) => x[0]), ["/p/a.c"], "filtro senza distinzione maiuscole");
  assert.deepEqual(groupProblems(new Map()), []);
  assert.equal(groupProblems(byFile, "", 1)[1][2].length, 1, "limite per file");
  assert.equal(byFile.get("a")[0].line, 9, "non modifica i dati originali");
});
