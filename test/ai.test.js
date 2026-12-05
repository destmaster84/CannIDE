const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const ai = require("../lib/ai");

function server(handler) { return new Promise((r) => { const s = http.createServer(handler); s.listen(0, "127.0.0.1", () => r({ s, url: "http://127.0.0.1:" + s.address().port })); }); }
const body = (req) => new Promise((r) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => r(JSON.parse(b || "{}"))); });

test("ai: parseSSE gestisce blocchi spezzati e CRLF", () => {
  let r = ai.parseSSE("event: a\ndata: 1\n\ndata: 2"); assert.deepStrictEqual(r.events, [{ event: "a", data: "1" }]); assert.strictEqual(r.rest, "data: 2");
  r = ai.parseSSE(r.rest + "\r\n\r\ndata: x\r\ndata: y\r\n\r\n"); assert.deepStrictEqual(r.events.map((e) => e.data), ["2", "x\ny"]);
});
test("ai: OpenAI-compatibile in streaming, con intestazioni e corpo corretti", async () => {
  let seen; const { s, url } = await server(async (req, res) => { seen = { url: req.url, auth: req.headers.authorization, body: await body(req) }; res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write('data: {"choices":[{"delta":{"content":"Ci"}}]}\n\n'); setTimeout(() => { res.write('data: {"choices":[{"delta":{"content":"ao"}}]}\n\ndata: {"usage":{"prompt_tokens":3,"completion_tokens":2},"choices":[]}\n\ndata: [DONE]\n\n'); res.end(); }, 20); });
  const parts = []; const r = await ai.chat({ provider: "custom", baseUrl: url + "/v1", apiKey: "k", model: "m", messages: [{ role: "user", content: "hi" }] }, (t) => parts.push(t));
  s.close(); assert.strictEqual(r.text, "Ciao"); assert.deepStrictEqual(parts, ["Ci", "ao"]); assert.deepStrictEqual(r.usage, { input: 3, output: 2 });
  assert.strictEqual(seen.url, "/v1/chat/completions"); assert.strictEqual(seen.auth, "Bearer k"); assert.strictEqual(seen.body.messages[0].role, "system"); assert.strictEqual(seen.body.stream, true);
});
test("ai: Anthropic (x-api-key, system a parte, delta di testo)", async () => {
  let seen; const { s, url } = await server(async (req, res) => { seen = { h: req.headers, url: req.url, body: await body(req) }; res.writeHead(200); res.write('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":5}}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Ok"}}\n\nevent: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":1}}\n\n'); res.end(); });
  const r = await ai.chat({ provider: "anthropic", baseUrl: url, apiKey: "sk", model: "claude-sonnet-5-5", messages: [{ role: "user", content: "x" }] }, () => {});
  s.close(); assert.strictEqual(r.text, "Ok"); assert.strictEqual(seen.url, "/v1/messages"); assert.strictEqual(seen.h["x-api-key"], "sk"); assert.ok(seen.h["anthropic-version"]); assert.ok(seen.body.system.length > 10); assert.ok(seen.body.messages.every((m) => m.role !== "system"));
});
test("ai: Ollama NDJSON, elenco modelli e rilevamento", async () => {
  const { s, url } = await server(async (req, res) => { if (req.url === "/api/tags") { res.end(JSON.stringify({ models: [{ name: "llama3.2:3b" }, { name: "qwen2.5-coder:7b" }] })); return; } await body(req); res.write('{"message":{"content":"a"}}\n{"message":{"content":"b"}}\n{"done":true,"prompt_eval_count":4,"eval_count":2}\n'); res.end(); });
  assert.deepStrictEqual(await ai.listModels({ provider: "ollama", baseUrl: url }), ["llama3.2:3b", "qwen2.5-coder:7b"]);
  const r = await ai.chat({ provider: "ollama", baseUrl: url, model: "llama3.2:3b", messages: [{ role: "user", content: "x" }] }, () => {}); assert.strictEqual(r.text, "ab"); assert.deepStrictEqual(r.usage, { input: 4, output: 2 });
  assert.strictEqual((await ai.probe({ provider: "ollama", baseUrl: url })).up, true); s.close();
  assert.strictEqual((await ai.probe({ provider: "ollama", baseUrl: "http://127.0.0.1:1" })).up, false);
});
test("ai: errori HTTP e validazioni", async () => {
  const { s, url } = await server((req, res) => { res.writeHead(401); res.end(JSON.stringify({ error: { message: "bad key" } })); });
  await assert.rejects(() => ai.chat({ provider: "openai", baseUrl: url, apiKey: "x", model: "m", messages: [] }, () => {}), /HTTP 401: bad key/); s.close();
  await assert.rejects(() => ai.chat({ provider: "openai", model: "m", messages: [] }, () => {}), /chiave API mancante/);
  await assert.rejects(() => ai.chat({ provider: "ollama", baseUrl: "file:///x", model: "m", messages: [] }, () => {}), /URL non valido/);
  await assert.rejects(() => ai.chat({ provider: "nope" }, () => {}), /sconosciuto/);
});
test("ai: annullamento con AbortSignal", async () => {
  const { s, url } = await server((req, res) => { res.writeHead(200); res.write('data: {"choices":[{"delta":{"content":"x"}}]}\n\n'); });
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 80);
  await assert.rejects(() => ai.chat({ provider: "custom", baseUrl: url, model: "m", messages: [], signal: ctl.signal }, () => {}), /abort/i); s.closeAllConnections && s.closeAllConnections(); s.close();
});

test("S5: la chiave API non viaggia su http verso host non locali", async () => {
  assert.throws(() => ai.assertSafeTransport("http://192.168.1.5:8000/v1", "k"), /non cifrata/);
  assert.throws(() => ai.assertSafeTransport("http://example.com", "k"), /non cifrata/);
  ai.assertSafeTransport("https://api.openai.com/v1", "k");
  ai.assertSafeTransport("http://localhost:11434", "k");
  ai.assertSafeTransport("http://127.0.0.1:1234/v1", "k");
  ai.assertSafeTransport("http://192.168.1.5:8000/v1", "");   // senza chiave nulla da proteggere
  await assert.rejects(() => ai.chat({ provider: "custom", baseUrl: "http://203.0.113.9/v1", apiKey: "k", model: "m", messages: [{ role: "user", content: "x" }] }, () => {}), /non cifrata/);
  await assert.rejects(() => ai.listModels({ provider: "custom", baseUrl: "http://203.0.113.9/v1", apiKey: "k" }), /non cifrata/);
});
