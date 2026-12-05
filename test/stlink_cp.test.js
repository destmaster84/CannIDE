"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DebugController, cubeProgrammerBin } = require("../lib/debugsession");

const WIN = process.platform === "win32";

test("cubeProgrammerBin: trova la cartella bin di STM32CubeProgrammer da CubeIDE", () => {
  const bin = cubeProgrammerBin();
  if (!bin) return; // macchina senza CubeIDE: nulla da verificare
  assert.match(bin.replace(/\\/g, "/"), /cubeprogrammer/i);
  assert.ok(fs.existsSync(path.join(bin, WIN ? "STM32_Programmer_CLI.exe" : "STM32_Programmer_CLI")), "manca STM32_Programmer_CLI in " + bin);
});

test("cubeProgrammerBin: rispetta la variabile d'ambiente e ignora cartelle senza il CLI", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cubeprog-"));
  const cli = path.join(dir, WIN ? "STM32_Programmer_CLI.exe" : "STM32_Programmer_CLI");
  fs.writeFileSync(cli, "");
  const env = { ...process.env, STM32_CUBEPROGRAMMER: dir, PATH: "" };
  assert.strictEqual(cubeProgrammerBin({ env, platform: process.platform, exists: fs.existsSync }).replace(/\\/g, "/"), dir.replace(/\\/g, "/"));
  const vuota = fs.mkdtempSync(path.join(os.tmpdir(), "vuota-"));
  const r = cubeProgrammerBin({ env: { ...env, STM32_CUBEPROGRAMMER: vuota }, platform: process.platform, exists: fs.existsSync });
  assert.notStrictEqual(r && r.replace(/\\/g, "/"), vuota.replace(/\\/g, "/"), "una cartella senza STM32_Programmer_CLI non va usata");
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(vuota, { recursive: true, force: true });
});

test("_stlinkCubeArgs: aggiunge -cp solo a ST-LINK_gdbserver e solo se manca", () => {
  const d = new DebugController();
  const bin = cubeProgrammerBin();
  const sv = { path: "C:/ST/plugins/tools/bin/ST-LINK_gdbserver.exe", args: ["-p", "61234", "-l", "1", "-d"] };
  const out = d._stlinkCubeArgs(sv);
  if (bin) {
    assert.deepStrictEqual(out.slice(0, 5), ["-p", "61234", "-l", "1", "-d"]);
    assert.deepStrictEqual(out.slice(5), ["-cp", bin]);
  } else assert.deepStrictEqual(out, sv.args);
  // già presente: non si duplica
  assert.deepStrictEqual(d._stlinkCubeArgs({ path: "C:/x/ST-LINK_gdbserver.exe", args: ["-cp", "D:/gia"] }), ["-cp", "D:/gia"]);
  // altro server: invariato
  assert.deepStrictEqual(d._stlinkCubeArgs({ path: "C:/x/openocd.exe", args: ["-f", "a.cfg"] }), ["-f", "a.cfg"]);
});

test("_startServer: un server ST-LINK senza -cp parte lo stesso (argomento aggiunto in automatico)", { skip: (!WIN && "script .bat di prova solo su Windows") || (!cubeProgrammerBin() && "STM32CubeProgrammer non installato") }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stlink-"));
  const bat = path.join(dir, "ST-LINK_gdbserver.bat");
  fs.writeFileSync(bat, [
    "@echo off",
    "set CP=",
    ":loop",
    'if "%~1"=="" goto done',
    'if "%~1"=="-cp" set CP=%~2',
    "shift",
    "goto loop",
    ":done",
    'if "%CP%"=="" (',
    "  echo ERROR: Couldn't locate STM32CubeProgrammer in '..\\STM32CubeProgrammer\\bin\\', use -cp ^<path^>",
    "  exit /b 1",
    ")",
    "echo Listening on port 61234 for gdb connections",
    "ping -n 30 127.0.0.1 >nul",
    "",
  ].join("\r\n"));
  const d = new DebugController();
  const log = [];
  d.on("event", (e) => { if (e.type === "console") log.push(e.text); });
  try {
    // configurazione salvata prima della correzione: nessun -cp
    await d._startServer({ server: { path: bat, args: ["-p", "61234", "-l", "1"], port: 61234, settleMs: 3000 } }, process.env, dir);
    assert.ok(log.some((t) => /aggiungo -cp/.test(t)), "manca l'aggiunta di -cp: " + log.join("|"));
    assert.ok(log.some((t) => /Listening on port 61234/.test(t)), "il server non è diventato pronto: " + log.join("|"));
  } finally { d.stop(); await new Promise((r) => setTimeout(r, 500)); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* il processo può ancora tenere la cartella */ } }
});
