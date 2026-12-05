"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, execFile, wrap, isBatch } = require("../lib/spawnx");

test("isBatch/wrap: solo i .bat/.cmd su Windows passano da cmd.exe", () => {
  assert.ok(isBatch("C:/Xilinx/Vitis/2023.2/bin/xsdb.bat", "win32"));
  assert.ok(isBatch("x.CMD", "win32"));
  assert.ok(!isBatch("xsdb.bat", "linux"));
  assert.ok(!isBatch("gdb.exe", "win32"));
  const w = wrap("C:/A B/xsdb.bat", ["C:/t m p/debug.tcl"], {}, "win32");
  assert.deepStrictEqual(w.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.strictEqual(w.args[3], '""C:/A B/xsdb.bat" "C:/t m p/debug.tcl""');
  assert.strictEqual(w.opts.windowsVerbatimArguments, true);
  assert.strictEqual(wrap("gdb", ["-q"], {}, "win32").cmd, "gdb");
});

test("spawn/execFile di un .bat con spazi nel percorso e negli argomenti (niente EINVAL)", { skip: process.platform !== "win32" && "solo Windows" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spawn x "));
  const bat = path.join(dir, "fake xsdb.bat");
  fs.writeFileSync(bat, "@echo off\r\necho ARG1=[%~1] ARG2=%2\r\nexit /b 3\r\n");
  const out = await new Promise((res, rej) => {
    const p = spawn(bat, ["C:/t m p/debug.tcl", "a&b"], { windowsHide: true });
    let s = ""; p.stdout.on("data", (d) => { s += d; }); p.on("error", rej); p.on("close", (code) => res({ s, code }));
  });
  assert.match(out.s, /ARG1=\[C:\/t m p\/debug\.tcl\] ARG2="a&b"/);
  assert.strictEqual(out.code, 3);
  const so = await new Promise((res) => execFile(bat, ["v"], { windowsHide: true }, (_e, o) => res(String(o))));
  assert.match(so, /ARG1=\[v\]/);
  fs.rmSync(dir, { recursive: true, force: true });
});
