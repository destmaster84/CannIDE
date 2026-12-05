"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DebugController } = require("../lib/debugsession");

const WIN = process.platform === "win32";

// gdb MI finto ma coerente: un solo stato del thread, tutte le risposte lo rispettano.
// Con desync=1 riproduce ST-LINK: dopo la pausa -exec-next/-exec-step rifiutano finché non si riseleziona il thread.
const FAKE = `"use strict";
const readline = require("readline");
let running = false, desync = process.env.FAKE_DESYNC === "1";
const out = (s) => process.stdout.write(s + "\\n");
const frame = () => 'frame={level="0",addr="0x08000100",func="main",file="main.c",fullname="C:/p/main.c",line="42"}';
const stop = (r) => { running = false; out('*stopped,reason="' + r + '",thread-id="1",stopped-threads="all",' + frame()); };
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = /^(\\d+)(.*)$/.exec(line.trim()); if (!m) return;
  const tok = m[1], cmd = m[2].trim();
  const done = (x = "") => out(tok + "^done" + x);
  const err = (msg) => out(tok + '^error,msg="' + msg + '"');
  const busy = () => err("Cannot execute this command while the selected thread is running.");
  if (/^-gdb-set|^-environment-cd|^-file-exec-and-symbols|^-break-|^-gdb-exit/.test(cmd)) return done();
  if (/^-target-select/.test(cmd)) { running = false; return done(',thread-id="1"'); }
  if (/^-thread-select/.test(cmd)) { desync = false; return done(); }
  if (/^-thread-info/.test(cmd)) return done(',threads=[{id="1",state="' + (running ? "running" : "stopped") + '",name="Thread 1"}],current-thread-id="1"');
  if (/^-interpreter-exec console "load"/.test(cmd)) { running = false; return done(); }
  if (/^-interpreter-exec console "monitor reset/.test(cmd)) { running = true; return done(); }
  if (/^-interpreter-exec console/.test(cmd)) return done();
  if (/^-exec-continue/.test(cmd)) { if (running) return busy(); running = true; return out(tok + "^running"); }
  if (/^-exec-(next|step|nexti|stepi|finish)/.test(cmd)) {
    if (running || desync) return busy();
    running = true; out(tok + "^running"); setTimeout(() => stop("end-stepping-range"), 10); return;
  }
  if (/^-exec-interrupt/.test(cmd)) {
    if (!running) return busy();
    done(); if (process.env.FAKE_DESYNC === "1") desync = true;
    setTimeout(() => stop("signal-received"), 10); return;
  }
  if (/^-stack-list-frames/.test(cmd)) return done(",stack=[" + frame() + "]");
  if (/^-stack-list-variables/.test(cmd)) return done(",variables=[]");
  if (/^-file-list-exec-source-files/.test(cmd)) return done(',files=[{file="main.c",fullname="C:/p/main.c"}]');
  if (/^-data-evaluate-expression/.test(cmd)) return done(',value="0"');
  return done();
});
process.stdin.on("end", () => process.exit(0));
`;

const SERVER = `"use strict";
const net = require("net");
const port = Number(process.argv[process.argv.indexOf("-p") + 1] || 61234);
net.createServer((s) => s.on("error", () => {})).listen(port, "127.0.0.1", () => console.log("Waiting for debugger connection..."));
setInterval(() => {}, 1000);
`;

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cannide-step-"));
  fs.writeFileSync(path.join(dir, "fake-gdb.js"), FAKE);
  fs.writeFileSync(path.join(dir, "fake-server.js"), SERVER);
  // il controllo iniziale è solo di esistenza: basta un file che si chiami .elf
  fs.writeFileSync(path.join(dir, "app.elf"), "ELF");
  const gdb = path.join(dir, WIN ? "fake-gdb.cmd" : "fake-gdb.sh");
  fs.writeFileSync(gdb, WIN ? `@echo off\r\n"${process.execPath}" "%~dp0fake-gdb.js" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake-gdb.js" "$@"\n`);
  if (!WIN) fs.chmodSync(gdb, 0o755);
  return { dir, gdb };
}

async function start(desync) {
  const { dir, gdb } = setup();
  if (desync) process.env.FAKE_DESYNC = "1"; else delete process.env.FAKE_DESYNC;
  const port = await new Promise((res) => { const sv = require("net").createServer(); sv.listen(0, "127.0.0.1", () => { const p = sv.address().port; sv.close(() => res(p)); }); });
  const d = new DebugController();
  const r = await d.start({
    type: "server", gdbPath: gdb, program: path.join(dir, "app.elf"), ignoreNoSymbols: true,
    server: { path: process.execPath, args: [path.join(dir, "fake-server.js"), "-p", String(port)], port, load: true, reset: true, resetCmds: ["monitor reset halt"], ready: "Waiting for debugger" },
  }, [], {});
  return { d, r, dir };
}

const cleanup = async (d, dir) => { await d.stop().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); delete process.env.FAKE_DESYNC; };

test("start: dopo load + monitor reset la sessione resta attiva", async () => {
  const { d, r, dir } = await start(false);
  try { assert.deepStrictEqual(r, { ok: true }); assert.strictEqual(d.state, "running"); }
  finally { await cleanup(d, dir); }
});

test("pausa: ferma il programma e lo stato passa a stopped", async () => {
  const { d, dir } = await start(false);
  try {
    await d.ctl("pause");
    assert.strictEqual(d.state, "stopped");
  } finally { await cleanup(d, dir); }
});

test("passo: next, step, nexti, stepi funzionano con il thread disallineato", async () => {
  const { d, dir } = await start(true);
  try {
    await d.ctl("pause");
    assert.strictEqual(d.state, "stopped");
    for (const a of ["next", "step", "nexti", "stepi"]) {
      await d.ctl(a);
      await new Promise((r) => setTimeout(r, 60));
      assert.strictEqual(d.state, "stopped", `${a} ha lasciato lo stato ${d.state}`);
    }
  } finally { await cleanup(d, dir); }
});

test("passo: senza disallineamento resta invariato", async () => {
  const { d, dir } = await start(false);
  try {
    await d.ctl("pause");
    await d.ctl("next");
    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(d.state, "stopped");
  } finally { await cleanup(d, dir); }
});

test("passo: se il programma sta correndo l'errore è esplicito", async () => {
  const { d, dir } = await start(false);
  try {
    d.state = "stopped";
    const gdb = { next: async () => { throw new Error("Cannot execute this command while the selected thread is running."); }, threads: async () => ({ current: "1", threads: [{ id: "1", state: "running" }] }) };
    await assert.rejects(() => d._step(gdb, () => gdb.next()), /metti in pausa/);
  } finally { await cleanup(d, dir); }
});
