"use strict";
const test = require("node:test");
const assert = require("node:assert");
const probes = require("../lib/probes");

const build = (params) => probes.buildConfig("stlink-gdbserver", { path: "C:/ST/x/ST-LINK_gdbserver.exe", port: "61234", ...params }, { platform: "win32" });

test("stlink-gdbserver: un numero di serie booleano non finisce negli argomenti", () => {
  for (const sn of [false, true, null, undefined, ""]) {
    const args = build({ serial: sn }).server.args;
    assert.ok(!args.includes("-i"), `-i presente con serial=${JSON.stringify(sn)}: ${JSON.stringify(args)}`);
    assert.ok(!args.includes("false"), `"false" presente con serial=${JSON.stringify(sn)}: ${JSON.stringify(args)}`);
  }
});

test("stlink-gdbserver: un numero di serie valido resta", () => {
  const args = build({ serial: "1234ABCD" }).server.args;
  assert.deepStrictEqual(args.slice(-2), ["-i", "1234ABCD"]);
});

test("stlink-gdbserver: interfaccia JTAG toglie -d, SWD lo mette", () => {
  assert.ok(build({ iface: "SWD" }).server.args.includes("-d"));
  assert.ok(!build({ iface: "JTAG" }).server.args.includes("-d"));
});

test("st-util: un numero di serie booleano non finisce negli argomenti", () => {
  const args = probes.buildConfig("stutil", { serial: false, port: "4242" }, { platform: "win32" }).server.args;
  assert.ok(!args.includes("--serial"), JSON.stringify(args));
});
