"use strict";
// Chat AI: Anthropic (Claude), OpenAI e compatibili (OpenRouter, LM Studio, endpoint personalizzato), GitHub Models, Ollama.
// Le chiavi restano nel processo principale; la risposta arriva a pezzi (streaming) tramite callback.

const PROVIDERS = {
  anthropic: { label: "Anthropic (Claude)", kind: "anthropic", baseUrl: "https://api.anthropic.com", keyRequired: true, models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "claude-fable-5-2"], keyUrl: "https://console.anthropic.com/settings/keys" },
  openai: { label: "OpenAI", kind: "openai", baseUrl: "https://api.openai.com/v1", keyRequired: true, models: ["gpt-4.1", "gpt-4o", "gpt-4o-mini", "o4-mini"], keyUrl: "https://platform.openai.com/api-keys" },
  github: { label: "GitHub Models (token GitHub / Copilot)", kind: "openai", baseUrl: "https://models.github.ai/inference", keyRequired: true, models: ["openai/gpt-4.1", "openai/gpt-4o", "meta/llama-3.3-70b-instruct", "deepseek/deepseek-v3-0324"], keyUrl: "https://github.com/settings/personal-access-tokens", note: "GitHub Copilot Chat non ha un'API pubblica: qui si usa GitHub Models con un token personale (permesso models:read)." },
  openrouter: { label: "OpenRouter", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", keyRequired: true, models: ["anthropic/claude-sonnet-4.5", "openai/gpt-4o", "google/gemini-2.5-pro"], keyUrl: "https://openrouter.ai/keys" },
  ollama: { label: "Ollama (locale)", kind: "ollama", baseUrl: "http://localhost:11434", keyRequired: false, models: [] },
  lmstudio: { label: "LM Studio (locale)", kind: "openai", baseUrl: "http://localhost:1234/v1", keyRequired: false, models: [] },
  custom: { label: "Endpoint compatibile OpenAI", kind: "openai", baseUrl: "http://localhost:8000/v1", keyRequired: false, models: [] },
};
const SYSTEM = "Sei un assistente di programmazione integrato in CannIDE, un IDE per firmware embedded (STM32, Microchip PIC, Xilinx/Vitis, Yocto) e C/C++. Rispondi nella lingua dell'utente, in modo conciso e tecnico. Quando proponi codice, usa blocchi di codice con il linguaggio indicato. Non inventare API: se non sei sicuro, dillo.";

/** Estrae gli eventi di un flusso SSE da un buffer; ritorna {events:[{event,data}], rest}. */
function parseSSE(buf) {
  const events = []; let i;
  buf = buf.replace(/\r\n/g, "\n");
  while ((i = buf.indexOf("\n\n")) >= 0) {
    const block = buf.slice(0, i); buf = buf.slice(i + 2); let event = "", data = [];
    for (const l of block.split("\n")) { if (l.startsWith("event:")) event = l.slice(6).trim(); else if (l.startsWith("data:")) data.push(l.slice(5).replace(/^ /, "")); }
    if (data.length) events.push({ event, data: data.join("\n") });
  }
  return { events, rest: buf };
}
const trimUrl = (u) => String(u || "").replace(/\/+$/, "");
const authHeaders = (p, key) => (p.kind === "anthropic" ? { "x-api-key": key, "anthropic-version": "2023-06-01" } : key ? { Authorization: "Bearer " + key } : {});

async function errorText(res) { let t = ""; try { t = await res.text(); } catch (e) { /* senza corpo */ } let m = t; try { const j = JSON.parse(t); m = (j.error && (j.error.message || j.error)) || j.message || t; } catch (e) { /* non JSON */ } return `HTTP ${res.status}: ${String(m).slice(0, 600)}`; }


/** Una chiave API non deve viaggiare in chiaro: con http e' ammesso solo l'host locale (Ollama, LM Studio, server di prova). */
function assertSafeTransport(base, apiKey) {
  if (!apiKey) return;
  let u; try { u = new URL(base); } catch (e) { throw new Error("URL non valido: " + base); }
  if (u.protocol === "http:" && !["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname))
    throw new Error("Chiave API su connessione non cifrata (http) rifiutata: usa un indirizzo https oppure un endpoint locale");
}

/** cfg: {provider, baseUrl?, apiKey?, model, system?, messages:[{role,content}], maxTokens?, signal?, fetch?} ; onDelta(text) */
async function chat(cfg, onDelta) {
  const p = PROVIDERS[cfg.provider]; if (!p) throw new Error("provider sconosciuto: " + cfg.provider);
  const base = trimUrl(cfg.baseUrl || p.baseUrl); const f = cfg.fetch || fetch;
  if (p.keyRequired && !cfg.apiKey) throw new Error(`chiave API mancante per ${p.label}`);
  if (!cfg.model) throw new Error("modello non indicato");
  if (!/^https?:\/\//i.test(base)) throw new Error("URL non valido: " + base);
  assertSafeTransport(base, cfg.apiKey);
  const msgs = (cfg.messages || []).filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string");
  const sys = cfg.system === undefined ? SYSTEM : cfg.system;
  let url, body;
  if (p.kind === "anthropic") { url = base + "/v1/messages"; body = { model: cfg.model, max_tokens: cfg.maxTokens || 4096, stream: true, system: sys, messages: msgs }; }
  else if (p.kind === "ollama") { url = base + "/api/chat"; body = { model: cfg.model, stream: true, messages: [...(sys ? [{ role: "system", content: sys }] : []), ...msgs] }; }
  else { url = base + "/chat/completions"; body = { model: cfg.model, stream: true, messages: [...(sys ? [{ role: "system", content: sys }] : []), ...msgs] }; }
  const res = await f(url, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders(p, cfg.apiKey) }, body: JSON.stringify(body), signal: cfg.signal });
  if (!res.ok) throw new Error(await errorText(res));
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ""; let total = ""; let usage = null;
  const push = (t) => { if (t) { total += t; onDelta(t); } };
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    if (p.kind === "ollama") {
      let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; let j; try { j = JSON.parse(line); } catch (e) { continue; } if (j.error) throw new Error(String(j.error)); if (j.message && j.message.content) push(j.message.content); if (j.done) usage = { input: j.prompt_eval_count, output: j.eval_count }; }
    } else {
      const r = parseSSE(buf); buf = r.rest;
      for (const e of r.events) {
        if (e.data === "[DONE]") continue; let j; try { j = JSON.parse(e.data); } catch (x) { continue; }
        if (p.kind === "anthropic") { if (j.type === "content_block_delta" && j.delta && j.delta.type === "text_delta") push(j.delta.text); else if (j.type === "error") throw new Error((j.error && j.error.message) || "errore Anthropic"); else if (j.type === "message_delta" && j.usage) usage = { output: j.usage.output_tokens }; else if (j.type === "message_start" && j.message && j.message.usage) usage = { input: j.message.usage.input_tokens }; }
        else { if (j.error) throw new Error(j.error.message || String(j.error)); const d = j.choices && j.choices[0] && j.choices[0].delta; if (d && d.content) push(d.content); if (j.usage) usage = { input: j.usage.prompt_tokens, output: j.usage.completion_tokens }; }
      }
    }
  }
  return { text: total, usage };
}
/** Elenco modelli: Ollama installati (/api/tags), altrimenti /models del provider; in caso di errore ritorna l'elenco predefinito. */
async function listModels(cfg) {
  const p = PROVIDERS[cfg.provider]; if (!p) throw new Error("provider sconosciuto");
  const base = trimUrl(cfg.baseUrl || p.baseUrl); const f = cfg.fetch || fetch;
  assertSafeTransport(base, cfg.apiKey);
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), cfg.timeout || 4000);
  try {
    if (p.kind === "ollama") { const r = await f(base + "/api/tags", { signal: ctl.signal }); if (!r.ok) throw new Error(await errorText(r)); const j = await r.json(); return (j.models || []).map((m) => m.name); }
    if (p.kind === "anthropic") { if (!cfg.apiKey) return p.models; const r = await f(base + "/v1/models?limit=100", { headers: authHeaders(p, cfg.apiKey), signal: ctl.signal }); if (!r.ok) return p.models; const j = await r.json(); const l = (j.data || []).map((m) => m.id); return l.length ? l : p.models; }
    if (cfg.provider === "github") return p.models;
    const r = await f(base + "/models", { headers: authHeaders(p, cfg.apiKey), signal: ctl.signal }); if (!r.ok) return p.models; const j = await r.json(); const l = (j.data || j.models || []).map((m) => m.id || m.name).filter(Boolean); return l.length ? l : p.models;
  } finally { clearTimeout(to); }
}
/** Verifica se un provider locale risponde (per il rilevamento automatico). */
async function probe(cfg) { try { const l = await listModels({ ...cfg, timeout: 1500 }); return { up: true, models: l }; } catch (e) { return { up: false, models: [] }; } }
module.exports = { assertSafeTransport, PROVIDERS, SYSTEM, parseSSE, chat, listModels, probe };
