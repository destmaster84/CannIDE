"use strict";
const test = require("node:test");
const assert = require("node:assert");
const y = require("../lib/yocto");

test("toWslPath: percorsi Windows verso /mnt, POSIX invariati", () => {
  assert.equal(y.toWslPath("C:\\Users\\me\\poky"), "/mnt/c/Users/me/poky");
  assert.equal(y.toWslPath("d:/work/build"), "/mnt/d/work/build");
  assert.equal(y.toWslPath("/home/me/poky"), "/home/me/poky");
  assert.equal(y.toWslPath(""), "");
});

test("wslCommand e wslArgv: comando bitbake dentro WSL", () => {
  const cmd = y.wslCommand("C:\\poky", "C:\\build", "core-image-minimal", { distro: "Ubuntu" });
  assert.match(cmd, /^wsl\.exe -d Ubuntu -- bash -lc /);
  assert.match(cmd, /\/mnt\/c\/poky/); assert.match(cmd, /oe-init-build-env/); assert.match(cmd, /bitbake core-image-minimal/);
  const a = y.wslArgv("/opt/poky", "/opt/build", "-c cleanall busybox");
  assert.equal(a.exe, "wsl.exe");
  assert.deepEqual(a.args.slice(0, 3), ["--", "bash", "-lc"]);
  assert.match(a.args[3], /source oe-init-build-env/);
  const d = y.wslArgv("/opt/poky", "/opt/build", "x", { distro: "Debian" });
  assert.deepEqual(d.args.slice(0, 2), ["-d", "Debian"]);
});

test("bitbakeCapability: linux nativo, WSL su Windows, sola lettura altrove", () => {
  assert.deepEqual(y.bitbakeCapability({ platform: "linux" }), { canRun: true, mode: "native", reason: "" });
  const wsl = y.bitbakeCapability({ platform: "win32", wsl: { available: true, defaultDistro: "Ubuntu" } });
  assert.equal(wsl.canRun, true); assert.equal(wsl.mode, "wsl"); assert.equal(wsl.distro, "Ubuntu");
  const no = y.bitbakeCapability({ platform: "win32", wsl: { available: false } });
  assert.equal(no.canRun, false); assert.equal(no.mode, "none"); assert.match(no.reason, /WSL/);
  const mac = y.bitbakeCapability({ platform: "darwin" });
  assert.equal(mac.canRun, false); assert.match(mac.reason, /Linux/);
});
