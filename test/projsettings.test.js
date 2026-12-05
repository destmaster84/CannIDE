"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const proj = require("../lib/project");

const root = path.join(__dirname, "..");

test("impostazioni di progetto: scrittura e rilettura in .cannide/settings.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "projset-"));
  try {
    assert.deepStrictEqual(proj.readSettings(dir), {}, "cartella senza file: nessuna impostazione");
    const file = proj.writeSettings(dir, { debugConfig: { type: "gdb", program: "a.elf" } });
    assert.strictEqual(file, path.join(dir, ".cannide", "settings.json"));
    assert.deepStrictEqual(proj.readSettings(dir).debugConfig, { type: "gdb", program: "a.elf" });
    proj.writeSettings(dir, { debugConfig: null, buildOptions: { opt: "-O2" } });
    const s = proj.readSettings(dir);
    assert.strictEqual(s.debugConfig, null);
    assert.strictEqual(s.buildOptions.opt, "-O2");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("impostazioni di progetto: file corrotto o assente non fa eccezioni", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "projbad-"));
  try {
    fs.mkdirSync(path.join(dir, ".cannide"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".cannide", "settings.json"), "{ non json");
    assert.deepStrictEqual(proj.readSettings(dir), {});
    assert.deepStrictEqual(proj.readSettings(""), {});
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("pulizia dei temporanei: main.js rimuove le cartelle cannide-* all'avvio e alla chiusura progetto", () => {
  const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
  assert.match(main, /function cleanTempDirs\(\)/, "manca cleanTempDirs");
  assert.match(main, /\^cannide-\(zynq\|vitis\|prog\|exthost\)-/, "cleanTempDirs non riconosce le cartelle cannide-*");
  assert.match(main, /if \(tmpDirs\.has\(d\)\) continue;/, "cleanTempDirs non preserva le cartelle della sessione corrente");
  assert.match(main, /app\.whenReady\(\)\.then\(async \(\) => \{\s*cleanTempDirs\(\);/, "cleanTempDirs non viene chiamata all'avvio");
  assert.match(main, /H\("proj:close", async \(\) => \{ await resetProjectState\(\); cleanTempDirs\(\);/, "proj:close non pulisce i temporanei");
});

test("pulsante Debug: i progetti AMD passano dal banco di lavoro, gli altri dal dialogo", () => {
  const dbg = fs.readFileSync(path.join(root, "src", "renderer", "debug.js"), "utf8");
  assert.match(dbg, /const AMD_FAMILIES = \["vitis", "zynq", "aarch64-none-elf", "armr5-none-eabi", "microblaze"\]/);
  assert.match(dbg, /if \(isAmdProject\(\) && !reconfigure && !fromWorkbench\) return runCommand\("zynq\.debug"\)/, "startDebug non smista i progetti AMD");
  assert.match(dbg, /isAmdProject\(\) \? runCommand\("zynq\.debug"\) : startDebug\(\{ reconfigure: true \}\)/, "debug.configure non smista i progetti AMD");
  const z = fs.readFileSync(path.join(root, "src", "renderer", "zynq.js"), "utf8");
  assert.match(z, /export async function amdDebug\(\) \{\s*if \(wbOpen\) return;/, "manca amdDebug o il blocco della seconda finestra");
  assert.match(z, /z\("loadLaunch"\)[\s\S]*?z\("validate", \{ config: saved, mode: "debug" \}\)[\s\S]*?startDebug\(\{ fromWorkbench: true \}\)/, "amdDebug deve avviare il debug con le ultime impostazioni senza aprire il banco");
  assert.match(z, /if \(pendingDebug\) \{ pendingDebug = false; setTimeout\(\(\) => act\("debug"\), 0\); \}/, "il banco non esegue il debug richiesto");
});
