"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
const preload = fs.readFileSync(path.join(root, "preload.js"), "utf8");

const allowed = new Set([...preload.matchAll(/"([A-Za-z0-9]+:[A-Za-z0-9:_-]+)"/g)].map((m) => m[1]));
const handled = [...new Set([...main.matchAll(/H\("([^"]+)"/g)].map((m) => m[1]))];
const direct = [...new Set([...main.matchAll(/ipcMain\.handle\("([^"]+)"/g)].map((m) => m[1]))];
const events = new Set([...preload.matchAll(/EVENTS = new Set\(\[([\s\S]*?)\]\)/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1])));
// canali sincroni usati da preload stesso, non dal renderer
const SYNC = new Set(["i18n:boot", "clipboard:write", "clipboard:read"]);

test("ogni canale IPC gestito in main.js è consentito da preload.js", () => {
  const missing = [...handled, ...direct].filter((c) => !allowed.has(c));
  assert.deepEqual(missing, [], "canali non raggiungibili dal renderer: " + missing.join(", "));
});

test("preload.js non elenca canali che main.js non gestisce", () => {
  const known = new Set([...handled, ...direct, ...events, ...SYNC]);
  const extra = [...allowed].filter((c) => !known.has(c));
  assert.deepEqual(extra, [], "canali consentiti ma non gestiti: " + extra.join(", "));
});

test("gli eventi ascoltati dal renderer sono consentiti da preload.js", () => {
  const dir = path.join(root, "src", "renderer");
  const used = new Set();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/api\.on\("([^"]+)"/g)) used.add(m[1]);
  }
  const missing = [...used].filter((e) => !events.has(e));
  assert.deepEqual(missing, [], "eventi non consentiti: " + missing.join(", "));
});

test("cambio progetto: il gdb della toolchain vale solo per il progetto che l'ha attivata", () => {
  // dbg:start risolve il gdb con pickGdb: toolchain solo se la cartella coincide, altrimenti il gdb nativo della famiglia
  assert.match(main, /const resolveGdb = \(root, config\) =>/, "manca resolveGdb in dbg:start");
  assert.match(main, /projLib\.pickGdb\(\{ config, root, tcRoot: tcState\.root, tcGdb: tcState\.resolved && tcState\.resolved\.gdb, family, amdGdb, stGdb \}\)/, "dbg:start non usa pickGdb con la cartella della toolchain");
  assert.match(main, /gdbPath: resolveGdb\(root, config\)/, "dbg:start non risolve il gdb per progetto");
  assert.match(main, /H\("proj:close"/, "manca il canale proj:close");
  assert.match(main, /if \(tcState\.root && tcState\.root !== root\) await resetProjectState\(\);/, "proj:load non azzera lo stato al cambio cartella");
  assert.match(preload, /"proj:close"/, "proj:close non è consentito da preload.js");
  const dbg = fs.readFileSync(path.join(root, "src", "renderer", "debug.js"), "utf8");
  assert.strictEqual((dbg.match(/dbg:start"[\s\S]{0,220}?root: S\.root \}/g) || []).length, 3, "dbg:start non passa root in tutte le chiamate");
  const st = fs.readFileSync(path.join(root, "src", "renderer", "state.js"), "utf8");
  assert.match(st, /if \(S\.root\) return \(S\.projSettings && S\.projSettings\.debugConfig\) \|\| null;/, "getDebugConfig ripiega ancora sulla configurazione globale con un progetto aperto");
  assert.match(st, /api\.invoke\("proj:settings", \{ root, patch: \{ debugConfig: cfg \} \}\)/, "setDebugConfig non salva nella cartella del progetto");
  assert.match(main, /H\("proj:settings"/, "manca il canale proj:settings");
  assert.match(preload, /"proj:settings"/, "proj:settings non è consentito da preload.js");
  assert.match(main, /settings: projLib\.readSettings\(root\)/, "proj:load non restituisce le impostazioni del progetto");
});
