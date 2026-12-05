const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const t = require("../lib/toolchain.js");

test("parseEnvZero e diffEnv", () => {
  const m = t.parseEnvZero(Buffer.from("A=1\0PATH=/x/bin:/usr/bin\0BASH_FUNC_f%%=() { :; }\0B=due\nlinee\0"));
  assert.equal(m.get("A"), "1");
  assert.ok(!m.has("BASH_FUNC_f%%"));
  assert.equal(m.get("B"), "due\nlinee");
  const base = new Map([["PATH", "/usr/bin"], ["A", "1"], ["SHLVL", "1"]]);
  const d = t.diffEnv(base, new Map([["PATH", "/x/bin:/usr/bin"], ["A", "1"], ["SHLVL", "2"], ["CC", "gcc"]]), "linux");
  assert.deepEqual(d, { set: { CC: "gcc" }, prepend: { PATH: ["/x/bin"] } });
  assert.equal(t.applyDiff({ PATH: "/usr/bin" }, d, "linux").PATH, "/x/bin:/usr/bin");
});

test("validateScriptPath e classifyScript", () => {
  assert.equal(t.validateScriptPath("/opt/x/env.sh", "linux"), null);
  assert.ok(t.validateScriptPath('C:\\a"&b.bat', "win32"));
  assert.equal(t.validateScriptPath("C:\\Sviluppi Software\\settings64.bat", "win32"), null);
  assert.ok(t.validateScriptPath("C:\\x\\settings64.sh", "win32")); // su Windows solo .bat/.cmd
  assert.ok(t.validateScriptPath("", "linux"));
  assert.equal(t.classifyScript("/o/environment-setup-aarch64-poky-linux"), "SDK Yocto");
  assert.equal(t.classifyScript("/o/settings64.sh"), "AMD Vitis/Vivado");
  assert.equal(t.classifyScript("/o/zephyr-env.sh"), "Zephyr");
  assert.equal(t.classifyScript("/o/mio.sh"), "Script personalizzato");
});

function fakeToolchain() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "tc-"));
  const bin = path.join(d, "sdk", "bin");
  fs.mkdirSync(bin, { recursive: true });
  for (const n of ["aarch64-none-elf-gcc", "aarch64-none-elf-g++", "aarch64-none-elf-gdb", "aarch64-none-elf-size"]) fs.writeFileSync(path.join(bin, n), "#!/bin/sh\n", { mode: 0o755 });
  const script = path.join(d, "settings.sh");
  fs.writeFileSync(script, `export PATH="${bin}:$PATH"\nexport MY_SDK="${d}"\nexport SDKTARGETSYSROOT="${d}/sysroot"\n`);
  return { d, bin, script };
}

test("captureEnv da script reale e rilevamento compilatori", { skip: process.platform === "win32" }, async () => {
  const { bin, script, d } = fakeToolchain();
  const after = await t.captureEnv(script);
  assert.equal(after.get("MY_SDK"), d);
  const diff = t.diffEnv(new Map(Object.entries(process.env)), after);
  assert.equal(diff.prepend.PATH[0], bin);
  const env = t.applyDiff(process.env, diff);
  const r = t.resolveToolchain({}, env);
  assert.equal(r.cc, path.join(bin, "aarch64-none-elf-gcc"));
  assert.equal(r.prefix, "aarch64-none-elf-");
  assert.equal(r.cxx, path.join(bin, "aarch64-none-elf-g++"));
  assert.equal(r.gdb, path.join(bin, "aarch64-none-elf-gdb"));
  assert.equal(r.size, path.join(bin, "aarch64-none-elf-size"));
  assert.equal(r.sysroot, `${d}/sysroot`);
  assert.equal(t.queryDriver(r), `${bin}/*`);
});

test("resolveToolchain: CC con --sysroot, prefisso esplicito, errori", async () => {
  const { bin } = fakeToolchain();
  const exists = (p) => fs.existsSync(p);
  const env = { PATH: bin, CC: `${path.join(bin, "aarch64-none-elf-gcc")} --sysroot=/x` };
  assert.equal(t.resolveToolchain({}, env, { exists }).source, "variabile CC");
  assert.equal(t.resolveToolchain({ prefix: "aarch64-none-elf-" }, { PATH: bin }, { exists }).cc, path.join(bin, "aarch64-none-elf-gcc"));
  assert.equal(t.resolveToolchain({ cCompiler: "nonexistent-gcc" }, { PATH: bin }, { exists }).cc, null);
  await assert.rejects(t.captureEnv("/non/esiste.sh"));
  const win = process.platform === "win32";
  const bad = path.join(os.tmpdir(), "bad-" + process.pid + (win ? ".bat" : ".sh"));
  fs.writeFileSync(bad, win ? "@echo off\r\nexit /b 3\r\n" : "exit 3\n");
  await assert.rejects(t.captureEnv(bad));
});

test("captureEnv da .bat (solo Windows)", { skip: process.platform !== "win32" }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "tcw-"));
  const bin = path.join(d, "sdk", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "aarch64-none-elf-gcc.exe"), "");
  const script = path.join(d, "settings.bat");
  fs.writeFileSync(script, `@echo off\r\nset "PATH=${bin};%PATH%"\r\nset MY_SDK=${d}\r\n`);
  const after = await t.captureEnv(script);
  assert.equal(after.get("MY_SDK"), d);
  const diff = t.diffEnv(new Map(Object.entries(process.env)), after);
  const r = t.resolveToolchain({}, t.applyDiff(process.env, diff));
  assert.equal(r.prefix, "aarch64-none-elf-");
  assert.ok(r.cc.toLowerCase().endsWith("aarch64-none-elf-gcc.exe"));
});
