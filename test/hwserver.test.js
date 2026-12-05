"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { connectTcl, xsdbRunScript } = require("../lib/programmers");
const z = require("../lib/zynq");
const tools = require("../lib/tools");

test("connectTcl: host remoto solo connect -url, host locale avvia hw_server se manca", () => {
  assert.deepStrictEqual(connectTcl("192.168.1.10", 3121), ["connect -url tcp:192.168.1.10:3121"]);
  const loc = connectTcl("localhost", 3121, "C:\\AMD Tools\\bin\\hw_server.bat").join("\n");
  assert.match(loc, /catch \{connect -url tcp:localhost:3121\}/);
  assert.match(loc, /catch \{connect\} cannide_err/); // su 3121 xsdb lancia hw_server da solo
  assert.match(loc, /exec "C:\/AMD Tools\/bin\/hw_server\.bat" -s tcp::3121 &/);
  const p = connectTcl("127.0.0.1", 3200).join("\n");
  assert.ok(!/catch \{connect\} /.test(p)); // porta non standard: solo hw_server esplicito
  assert.match(p, /exec hw_server -s tcp::3200 &/);
  assert.match(xsdbRunScript({ elf: "/a/b.elf", host: "localhost" }), /lo avvio/);
});

test("launchScript/debugPlan: connessione automatica e segnale di pronto del server gdb", () => {
  const cfg = { programFpga: false, initFlow: "none", apps: [{ core: 0, elf: "/a/app.elf" }] };
  const s = z.launchScript(cfg, { mode: "debug", hwServer: "/opt/x/hw_server" });
  assert.match(s, /exec "\/opt\/x\/hw_server" -s tcp::3121 &/);
  assert.match(s, /CANNIDE-READY/);
  assert.ok(s.indexOf("lo avvio") < s.indexOf("xsdbserver start"));
  const re = new RegExp(z.debugPlan(cfg).config.server.ready, "i");
  assert.ok(re.test("Connect to this XSDB server use host pc and port 3000")); // messaggio reale di xsdb 2026.2
  assert.ok(!re.test("hw_server non raggiungibile su tcp:localhost:3121: lo avvio..."));
});

test("detectVitis: struttura 2025+ <radice>/<versione>/Vitis (AMDDesignTools)", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "amd-"));
  fs.mkdirSync(path.join(d, "2026.2", "Vitis", "bin"), { recursive: true });
  fs.mkdirSync(path.join(d, "Vivado", "2023.2", "bin"), { recursive: true });
  const vs = tools.detectVitis({ roots: [d], platform: "linux" }).map((v) => `${v.product} ${v.version}`);
  assert.deepStrictEqual(vs, ["Vitis 2026.2", "Vivado 2023.2"]);
  assert.ok(tools.vitisRoots("win32", {}).some((x) => /AMDDesignTools/.test(x)));
  fs.rmSync(d, { recursive: true, force: true });
});
