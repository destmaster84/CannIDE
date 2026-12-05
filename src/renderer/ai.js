// Pannello chat AI: Claude, OpenAI e compatibili, GitHub Models, Ollama/LM Studio locali. Le chiavi restano nel processo principale.
import { extend } from "../../lib/i18n.js";
import { h, clear, toast, modal, formDialog } from "./ui.js";
import { S, apiT as api, registerCommand } from "./state.js";

const EX = {};
const T = (it, en) => { EX[it] = en; return it; };
const L = {
  title: T("ASSISTENTE AI", "AI ASSISTANT"), ph: T("Chiedi qualcosa… (Invio per inviare, Maiusc+Invio per andare a capo)", "Ask something… (Enter to send, Shift+Enter for a new line)"),
  send: T("Invia", "Send"), stop: T("Interrompi", "Stop"), clear: T("Nuova chat", "New chat"), file: T("File corrente", "Current file"), sel: T("Selezione", "Selection"),
  you: T("Tu", "You"), ai: T("Assistente", "Assistant"), setup: T("Impostazioni del provider…", "Provider settings…"), detect: T("Rileva modelli locali", "Detect local models"),
  copy: T("Copia", "Copy"), insert: T("Inserisci", "Insert"), replace: T("Sostituisci selezione", "Replace selection"), nokey: T("Chiave API mancante: apri le impostazioni del provider (ingranaggio).", "API key missing: open the provider settings (gear)."),
  sendNote: T("Il contenuto spuntato viene inviato a: ", "Checked content is sent to: "), plain: T("⚠ La chiave API è salvata in chiaro nelle impostazioni (cifratura del sistema non disponibile).", "⚠ The API key is stored in plain text in settings (system encryption unavailable)."),
  empty: T("Nessuna conversazione. Scegli un provider, imposta la chiave (o usa Ollama in locale) e scrivi un messaggio.", "No conversation yet. Pick a provider, set the key (or use Ollama locally) and type a message."),
};
T("Chiave API", "API key"); T("Lascia vuoto per non modificarla; scrivi - per cancellarla.", "Leave empty to keep it; type - to delete it."); T("URL base (opzionale)", "Base URL (optional)"); T("Istruzioni di sistema (opzionale)", "System prompt (optional)");
T("Salva", "Save"); T("Annulla", "Cancel"); T("Impostazioni salvate.", "Settings saved."); T("Modello", "Model"); T("Provider", "Provider");
T("Chiave salvata cifrata con il sistema operativo.", "Key stored encrypted by the operating system."); T("Cifratura del sistema non disponibile: la chiave è salvata in chiaro nelle impostazioni.", "System encryption unavailable: the key is stored in plain text in the settings.");
T("Ollama: {} modelli trovati", "Ollama: {} models found"); T("LM Studio: {} modelli trovati", "LM Studio: {} models found"); T("Nessun server locale trovato (Ollama su :11434, LM Studio su :1234).", "No local server found (Ollama on :11434, LM Studio on :1234).");
T("Copiato", "Copied"); T("Nessun editor attivo.", "No active editor."); T("Assistente AI: apri il pannello", "AI assistant: open panel"); T("Assistente AI: spiega la selezione", "AI assistant: explain selection"); T("Assistente AI: correggi la selezione", "AI assistant: fix selection"); T("Assistente AI: nuova chat", "AI assistant: new chat");
T("Spiega questo codice.", "Explain this code."); T("Trova e correggi i problemi in questo codice; mostra il codice corretto.", "Find and fix the problems in this code; show the corrected code."); T("Errore", "Error"); T("token: {} in, {} out", "tokens: {} in, {} out");
extend(EX);

const A = { cfg: null, msgs: [], busy: null, provider: "anthropic", models: {}, remote: {}, ctxFile: false, ctxSel: false }; // il codice parte verso il provider solo se l'utente lo spunta
let el = null, listEl = null, input = null, runId = 0;
const prov = () => (A.cfg ? A.cfg.providers[A.provider] : null);
const model = () => A.models[A.provider] || (prov() && prov().models[0]) || "";
const clean = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");

async function load() {
  A.cfg = await api.invoke("ai:config"); const c = A.cfg.cfg || {};
  A.provider = c.provider && A.cfg.providers[c.provider] ? c.provider : A.provider; A.models = { ...(c.models || {}) };
  draw();
}
const save = (patch) => api.invoke("ai:setConfig", patch).catch((e) => toast(clean(e), "error"));
const editorCtx = () => {
  const t = S.fn.activeFileTab(); const v = S.fn.getView(); if (!t || !v) return null;
  const st = v.state; const sel = st.selection.main; const text = st.doc.toString();
  return { path: t.path || t.title, lang: t.langName || "", text, sel: sel.empty ? "" : st.sliceDoc(sel.from, sel.to), v };
};
const fence = (lang, body) => "```" + (lang || "") + "\n" + body.replace(/```/g, "'''") + "\n```";
function buildPrompt(text) {
  const c = editorCtx(); const parts = [];
  if (c && A.ctxFile && c.text) parts.push(`File: ${c.path}${c.lang ? " (" + c.lang + ")" : ""}\n` + fence(c.lang.toLowerCase(), c.text.length > 40000 ? c.text.slice(0, 40000) + "\n/* … troncato … */" : c.text));
  if (c && A.ctxSel && c.sel) parts.push("Selezione:\n" + fence(c.lang.toLowerCase(), c.sel.slice(0, 20000)));
  return parts.length ? parts.join("\n\n") + "\n\n" + text : text;
}
async function send(text) {
  text = (text || "").trim(); if (!text || A.busy) return;
  if (prov().keyRequired && !A.cfg.hasKey[A.provider]) return toast(L.nokey, "warn", 6000);
  const id = "ai" + ++runId; const user = { role: "user", content: text, api: buildPrompt(text) }; const bot = { role: "assistant", content: "", pending: true, id };
  A.msgs.push(user, bot); A.busy = id; input.value = ""; draw();
  const history = A.msgs.slice(0, -1).slice(-20).map((m) => ({ role: m.role, content: m.api || m.content })).filter((m) => m.content);
  try { await api.invoke("ai:chat", { id, provider: A.provider, model: model(), messages: history }); } catch (e) { bot.pending = false; bot.error = clean(e); A.busy = null; draw(); }
}
function onEvent(m) {
  const bot = A.msgs.find((x) => x.id === m.id); if (!bot) return;
  if (m.t === "delta") bot.content += m.text; else if (m.t === "done") { bot.pending = false; bot.usage = m.usage; A.busy = null; } else if (m.t === "error") { bot.pending = false; bot.error = m.error; A.busy = null; }
  drawMsgs(m.t === "delta");
}
const copy = (t) => { window.cannide.copy(t); toast("Copiato", "info", 1200); };
function codeBlock(lang, code) {
  const c = editorCtx();
  const b = (txt, fn) => h("button", { class: "ai-cb", text: txt, on: { click: fn } });
  return h("div", { class: "ai-code" }, h("div", { class: "ai-codehead" }, h("span", { text: lang || "code" }), h("span", { class: "spacer" }), b("Copia", () => copy(code)),
    b("Inserisci", () => { const e = editorCtx(); if (!e) return toast("Nessun editor attivo.", "warn"); const p = e.v.state.selection.main.head; e.v.dispatch({ changes: { from: p, insert: code }, selection: { anchor: p + code.length } }); e.v.focus(); }),
    b("Sostituisci selezione", () => { const e = editorCtx(); if (!e) return toast("Nessun editor attivo.", "warn"); const s = e.v.state.selection.main; e.v.dispatch({ changes: { from: s.from, to: s.to, insert: code }, selection: { anchor: s.from + code.length } }); e.v.focus(); })), h("pre", { text: code }));
}
function renderText(txt) {
  const root = h("div", { class: "ai-text" }); const re = /```([\w+#.-]*)\n([\s\S]*?)(```|$)/g; let last = 0, m;
  while ((m = re.exec(txt))) { if (m.index > last) root.append(h("div", { class: "ai-p", text: txt.slice(last, m.index).trim() })); root.append(codeBlock(m[1], m[2].replace(/\n$/, ""))); last = re.lastIndex; if (m[3] === "") break; }
  if (last < txt.length) { const rest = txt.slice(last).trim(); if (rest) root.append(h("div", { class: "ai-p", text: rest })); }
  return root;
}
function drawMsgs(stick) {
  if (!listEl) return; const near = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 60; clear(listEl);
  if (!A.msgs.length) listEl.append(h("div", { class: "ext-note", text: L.empty }));
  for (const m of A.msgs) {
    const isU = m.role === "user";
    listEl.append(h("div", { class: "ai-msg " + (isU ? "user" : "bot") }, h("div", { class: "ai-who" }, h("span", { text: isU ? L.you : L.ai }), !isU && m.pending ? h("span", { class: "ai-dots", text: "…" }) : null, !isU && m.content && !m.pending ? h("button", { class: "ai-cb", text: "Copia", on: { click: () => copy(m.content) } }) : null),
      isU ? h("div", { class: "ai-p", text: m.content }) : renderText(m.content), m.error ? h("div", { class: "ext-warn", text: "⚠ " + m.error }) : null,
      m.usage && (m.usage.input || m.usage.output) ? h("div", { class: "ai-usage" }, h("span", { text: "token: " }), h("span", { text: `${m.usage.input || "?"} in, ${m.usage.output || "?"} out` })) : null));
  }
  if (near || stick) listEl.scrollTop = listEl.scrollHeight;
}
async function settingsDialog() {
  const p = prov(); const base = ((A.cfg.cfg || {}).baseUrls || {})[A.provider] || "";
  const fields = [{ key: "key", label: "Chiave API", type: "password", value: "", hint: A.cfg.hasKey[A.provider] ? "••••••••" : (p.keyRequired ? "" : "(opzionale)") }, { key: "i0", type: "info", label: "Lascia vuoto per non modificarla; scrivi - per cancellarla." },
    { key: "base", label: "URL base (opzionale)", value: base, hint: p.baseUrl }, { key: "sys", label: "Istruzioni di sistema (opzionale)", type: "textarea", rows: 4, value: (A.cfg.cfg || {}).system || "", hint: A.cfg.system },
    ...(p.note ? [{ key: "n", type: "info", label: p.note }] : []), { key: "n2", type: "info", label: A.cfg.encrypted ? "Chiave salvata cifrata con il sistema operativo." : "Cifratura del sistema non disponibile: la chiave è salvata in chiaro nelle impostazioni." }];
  const r = await formDialog({ title: p.label, okLabel: "Salva", fields }); if (!r) return;
  try {
    if (r.key.trim()) await api.invoke("ai:setKey", { provider: A.provider, key: r.key.trim() === "-" ? "" : r.key.trim() });
    await api.invoke("ai:setConfig", { baseUrls: { [A.provider]: r.base.trim() }, system: r.sys });
    toast("Impostazioni salvate.", "info"); await load(); refreshModels();
  } catch (e) { toast(clean(e), "error"); }
}
async function refreshModels() { try { A.remote[A.provider] = await api.invoke("ai:models", { provider: A.provider }); } catch (e) { A.remote[A.provider] = []; } draw(); }
async function detect() {
  try {
    const d = await api.invoke("ai:detect"); const msgs = [];
    if (d.ollama.up) { A.remote.ollama = d.ollama.models; msgs.push(`Ollama: ${d.ollama.models.length} modelli trovati`); if (!A.models.ollama && d.ollama.models[0]) A.models.ollama = d.ollama.models[0]; }
    if (d.lmstudio.up) { A.remote.lmstudio = d.lmstudio.models; msgs.push(`LM Studio: ${d.lmstudio.models.length} modelli trovati`); if (!A.models.lmstudio && d.lmstudio.models[0]) A.models.lmstudio = d.lmstudio.models[0]; }
    if (!msgs.length) return toast("Nessun server locale trovato (Ollama su :11434, LM Studio su :1234).", "warn", 6000);
    for (const k of ["ollama", "lmstudio"]) if (d[k].up && !A.cfg.cfg.provider) A.provider = k;
    save({ provider: A.provider, models: A.models }); toast(msgs.join(" · "), "info", 6000); draw();
  } catch (e) { toast(clean(e), "error"); }
}
const effBase = () => ((A.cfg.cfg || {}).baseUrls || {})[A.provider] || prov().baseUrl || "";
const hostOf = () => { try { return new URL(effBase()).host; } catch (e) { return effBase(); } };
const sendsRemote = () => { try { const h = new URL(effBase()).hostname; return !["localhost", "127.0.0.1", "::1", "[::1]"].includes(h); } catch (e) { return true; } };
function draw() {
  if (!el || !A.cfg) return; const prevText = input ? input.value : ""; clear(el);
  const sel = h("select", { class: "ai-sel", title: "Provider" }, ...Object.entries(A.cfg.providers).map(([k, v]) => h("option", { value: k, text: v.label, selected: k === A.provider })));
  sel.addEventListener("change", () => { A.provider = sel.value; save({ provider: A.provider }); if (!A.remote[A.provider]) refreshModels(); draw(); });
  const list = [...new Set([...(A.remote[A.provider] || []), ...prov().models])]; const dl = h("datalist", { id: "ai-models" }, ...list.map((m) => h("option", { value: m })));
  const mi = h("input", { class: "ai-model", list: "ai-models", value: model(), placeholder: "Modello", spellcheck: false }); mi.addEventListener("change", () => { A.models[A.provider] = mi.value.trim(); save({ models: { [A.provider]: A.models[A.provider] } }); });
  listEl = h("div", { class: "ai-list" });
  input = h("textarea", { class: "ai-input", rows: 3, placeholder: L.ph, spellcheck: false }); input.value = prevText;
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(input.value); } });
  const cf = h("input", { type: "checkbox" }); cf.checked = A.ctxFile; cf.addEventListener("change", () => { A.ctxFile = cf.checked; });
  const cs = h("input", { type: "checkbox" }); cs.checked = A.ctxSel; cs.addEventListener("change", () => { A.ctxSel = cs.checked; });
  el.append(h("div", { class: "side-title", text: L.title }), h("div", { class: "ai-head" }, sel, h("button", { class: "git-tb", title: "Impostazioni del provider…", text: "⚙", on: { click: settingsDialog } }), h("button", { class: "git-tb", title: "Rileva modelli locali", text: "⌖", on: { click: detect } }), h("button", { class: "git-tb", title: "Nuova chat", text: "＋", on: { click: () => { A.msgs = []; A.busy = null; draw(); } } })),
    h("div", { class: "ai-head" }, mi, dl), listEl,
    h("div", { class: "ai-ctx" }, h("label", {}, cf, h("span", { text: L.file })), h("label", {}, cs, h("span", { text: L.sel }))),
    ...(sendsRemote() ? [h("div", { class: "ai-note", text: L.sendNote + hostOf() })] : []),
    ...(A.cfg.plainKeys && A.cfg.plainKeys.includes(A.provider) ? [h("div", { class: "ai-warn", text: L.plain })] : []),
    input, h("div", { class: "ai-bar" }, A.busy ? h("button", { class: "git-commit", text: L.stop, on: { click: () => api.invoke("ai:abort", { id: A.busy }) } }) : h("button", { class: "git-commit", text: L.send, on: { click: () => send(input.value) } })));
  drawMsgs(true);
}
export function onShowAi() { if (!A.cfg) load().then(() => { if (!A.remote[A.provider]) refreshModels(); }); else if (input) input.focus(); }
function withSel(prompt) { const c = editorCtx(); if (!c || !c.sel) return toast("Nessun editor attivo.", "warn"); S.fn.showSide("ai"); A.ctxSel = true; if (!A.cfg) load().then(() => send(prompt)); else send(prompt); }
export function initAi(root) {
  el = root; api.on("ai:event", onEvent); load();
  registerCommand("ai.open", "Assistente AI: apri il pannello", () => S.fn.showSide("ai"), "Ctrl+Alt+I");
  registerCommand("ai.new", "Assistente AI: nuova chat", () => { A.msgs = []; A.busy = null; draw(); });
  registerCommand("ai.explain", "Assistente AI: spiega la selezione", () => withSel("Spiega questo codice."));
  registerCommand("ai.fix", "Assistente AI: correggi la selezione", () => withSel("Trova e correggi i problemi in questo codice; mostra il codice corretto."));
}
