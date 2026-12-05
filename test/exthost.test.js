const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { createHost } = require("../lib/exthost/manager");

const EXT = `
const vscode = require("vscode");
exports.activate = async (ctx) => {
  const out = vscode.window.createOutputChannel("Demo"); out.appendLine("hello");
  ctx.subscriptions.push(vscode.commands.registerCommand("demo.hi", async (n) => {
    const pick = await vscode.window.showInformationMessage("Ciao " + n, "Si", "No");
    return { pick, cfg: vscode.workspace.getConfiguration("demo").get("greeting"), ws: vscode.workspace.workspaceFolders[0].name };
  }));
  ctx.subscriptions.push(vscode.languages.registerCompletionItemProvider("c", { provideCompletionItems(doc, pos) {
    const it = new vscode.CompletionItem("foo_bar", vscode.CompletionItemKind.Function); it.detail = doc.lineAt(pos.line).text; it.insertText = new vscode.SnippetString("foo_bar(\${1:x})"); return [it]; } }, "."));
  ctx.subscriptions.push(vscode.languages.registerHoverProvider({ language: "c" }, { provideHover(doc, pos) { const r = doc.getWordRangeAtPosition(pos); return new vscode.Hover(new vscode.MarkdownString("**" + doc.getText(r) + "**")); } }));
  ctx.subscriptions.push(vscode.languages.registerDefinitionProvider("c", { provideDefinition(doc) { return new vscode.Location(doc.uri, new vscode.Position(0, 1)); } }));
  ctx.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider("c", { provideDocumentFormattingEdits(doc) { return [vscode.TextEdit.replace(new vscode.Range(0, 0, 0, 1), "X")]; } }));
  const dc = vscode.languages.createDiagnosticCollection("demo");
  dc.set(vscode.Uri.file("/tmp/x.c"), [new vscode.Diagnostic(new vscode.Range(1, 0, 1, 3), "boom", vscode.DiagnosticSeverity.Warning)]);
  const sb = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left); sb.text = "demo"; sb.show();
  ctx.globalState.update("n", (ctx.globalState.get("n", 0)) + 1);
  vscode.commands.registerCommand("demo.unsupported", () => { let t = ""; try { vscode.window.createWebviewPanel("a", "b", 1); } catch (e) { t = e.message; } vscode.window.createTreeView("x", {}); return t; });
  vscode.commands.registerCommand("demo.docs", async () => { const d = vscode.workspace.textDocuments.map((x) => x.uri.fsPath + ":" + x.languageId + ":" + x.lineCount); return d; });
  vscode.workspace.onDidChangeTextDocument((e) => out.appendLine("chg " + e.contentChanges[0].text));
  return { api: 1 };
};
exports.deactivate = () => {};
`;

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "exth-"));
  const ext = path.join(root, "demo.hello-1.0.0"); fs.mkdirSync(ext, { recursive: true });
  fs.writeFileSync(path.join(ext, "package.json"), JSON.stringify({ name: "hello", publisher: "demo", version: "1.0.0", main: "./extension.js", activationEvents: ["onCommand:demo.hi", "onLanguage:c"], contributes: { commands: [{ command: "demo.hi", title: "Hi" }, { command: "demo.unsupported", title: "U" }, { command: "demo.docs", title: "D" }], configuration: { properties: { "demo.greeting": { type: "string", default: "salve" } } } } }));
  fs.writeFileSync(path.join(ext, "extension.js"), EXT);
  const ws = path.join(root, "ws"); fs.mkdirSync(ws);
  const events = [], reqs = [];
  const host = createHost({
    onEvent: (n, p) => events.push([n, p]),
    onRequest: async (kind, p) => { reqs.push([kind, p]); if (kind === "message") return 0; return null; },
    getInit: () => ({ exts: [{ id: "demo.hello", folder: ext, pkg: JSON.parse(fs.readFileSync(path.join(ext, "package.json"), "utf8")), enabled: true }], folders: [ws], config: {}, builtin: { "editor.tabSize": 2 }, app: { language: "en" }, stateDir: path.join(root, "state") }),
  });
  return { root, ws, host, events, reqs };
}

test("exthost: attivazione lazy, comando, messaggio, configurazione", async (t) => {
  const { host, events, reqs } = setup(); t.after(() => host.stop());
  await host.start();
  assert.ok(!host.state.activated["demo.hello"], "non attivata prima del comando (onCommand)");
  const r = await host.exec("demo.hi", ["Mondo"]);
  assert.deepStrictEqual(r, { pick: "Si", cfg: "salve", ws: "ws" });
  assert.ok(reqs.some(([k, p]) => k === "message" && p.text === "Ciao Mondo" && p.items.join() === "Si,No"));
  assert.ok(host.state.activated["demo.hello"].ok);
  assert.ok(host.state.commands.includes("demo.hi"));
  assert.ok(events.some(([n, p]) => n === "out" && p.text === "hello\n"), "output channel");
  await new Promise((r2) => setTimeout(r2, 120));
  assert.ok(events.some(([n, p]) => n === "status" && p.text === "demo" && p.visible), "barra di stato");
  await new Promise((r2) => setTimeout(r2, 120));
  const d = events.find(([n]) => n === "diag"); assert.ok(d && d[1].files[0].diags[0].message === "boom" && d[1].files[0].diags[0].severity === 1);
});

test("exthost: provider (completamento, hover, definizione, formattazione) e documenti", async (t) => {
  const { host, ws, events } = setup(); t.after(() => host.stop());
  await host.start(); await host.activate("demo.hello");
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(host.state.providers.some((p) => p.kind === "completion" && p.triggers.includes(".")));
  const f = path.join(ws, "a.c"); const text = "int foo;\nbar.";
  const comp = await host.provide("completion", { path: f, text, position: { line: 1, character: 4 }, trigger: "." });
  assert.strictEqual(comp[0].label, "foo_bar"); assert.strictEqual(comp[0].snippet, true); assert.strictEqual(comp[0].detail, "bar.");
  const hov = await host.provide("hover", { path: f, text, position: { line: 0, character: 5 } });
  assert.strictEqual(hov[0].text, "**foo**");
  const def = await host.provide("definition", { path: f, text, position: { line: 0, character: 1 } });
  assert.deepStrictEqual(def[0], { path: f, range: { start: { line: 0, character: 1 }, end: { line: 0, character: 1 } } });
  const fmt = await host.provide("formatting", { path: f, text });
  assert.strictEqual(fmt[0].newText, "X");
  // una modifica del documento arriva agli ascoltatori con il testo cambiato (diff minimo)
  host.send({ t: "doc", op: "change", path: f, text: "int fooZ;\nbar.", version: 3, dirty: true });
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(events.some(([n, p]) => n === "out" && /chg Z/.test(p.text)));
  assert.deepStrictEqual(await host.exec("demo.docs"), [f + ":c:2"]);
});

test("exthost: API non supportate non fanno cadere l'host", async (t) => {
  const { host, events } = setup(); t.after(() => host.stop());
  await host.start();
  const r = await host.exec("demo.unsupported");
  assert.match(r, /webview/i);
  assert.ok(events.some(([n, p]) => n === "log" && /viste ad albero/.test(p.msg)));
  assert.ok(host.isRunning());
});

test("exthost: attivazione per linguaggio all'apertura di un documento", async (t) => {
  const { host, ws } = setup(); t.after(() => host.stop());
  await host.start();
  host.send({ t: "doc", op: "open", path: path.join(ws, "x.c"), text: "int a;", version: 1 });
  for (let i = 0; i < 30 && !host.state.activated["demo.hello"]; i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(host.state.activated["demo.hello"] && host.state.activated["demo.hello"].ok);
});
