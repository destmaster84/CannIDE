// finto server LSP per i test
let buf = Buffer.alloc(0);
const send = (o) => { const s = JSON.stringify(o); process.stdout.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`); };
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const i = buf.indexOf("\r\n\r\n"); if (i < 0) return;
    const len = +/Content-Length: *(\d+)/i.exec(buf.slice(0, i).toString())[1];
    if (buf.length < i + 4 + len) return;
    const m = JSON.parse(buf.slice(i + 4, i + 4 + len).toString()); buf = buf.slice(i + 4 + len);
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { capabilities: {} } });
    else if (m.method === "textDocument/hover") { send({ jsonrpc: "2.0", id: 900, method: "workspace/configuration", params: { items: [{}] } }); send({ jsonrpc: "2.0", id: m.id, result: { contents: "ciao è" } }); }
    else if (m.method === "textDocument/didOpen") send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: m.params.textDocument.uri, diagnostics: [{ message: "x", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] } });
    else if (m.method === "shutdown") send({ jsonrpc: "2.0", id: m.id, result: null });
    else if (m.method === "exit") process.exit(0);
    else if (m.id !== undefined && m.method) send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no" } });
  }
});
