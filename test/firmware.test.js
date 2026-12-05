const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const f = require("../lib/firmware.js");
const an = require("../lib/analysis.js");

test("generateProject cortex-m: file attesi e validazione", () => {
  const p = f.generateProject({ name: "blink", target: "cortex-m", core: "cortex-m4" });
  for (const k of ["CMakeLists.txt", "cmake/toolchain.cmake", "CMakePresets.json", "linker.ld", "src/startup.c", "src/main.c"]) assert.ok(p.files[k], k);
  assert.ok(p.files["cmake/toolchain.cmake"].includes("-mcpu=cortex-m4"));
  assert.ok(p.files["linker.ld"].includes("LENGTH = 256K"));
  assert.throws(() => f.generateProject({ name: "a b", target: "cortex-m" }));
  assert.throws(() => f.generateProject({ name: "x", target: "nope" }));
  assert.throws(() => f.generateProject({ name: "x", target: "cortex-m", flashOrigin: "08000000" }));
  const z = f.generateProject({ name: "zy", target: "zynqmp-a53" });
  assert.ok(!z.files["linker.ld"]);
  assert.ok(z.files["cmake/toolchain.cmake"].includes("aarch64-none-elf-"));
  JSON.parse(z.files["CMakePresets.json"]);
});

test("stripJsonc e mergeLaunch", () => {
  const ex = '{\n // commento\n "version": "0.2.0", "configurations": [ {"name":"a","type":"x",}, ] }';
  assert.equal(JSON.parse(f.stripJsonc(ex)).configurations.length, 1);
  const cfg = f.debugConfig("openocd", { elf: "${workspaceFolder}/build/debug/x.elf", configFiles: ["interface/stlink.cfg", "target/stm32f4x.cfg"] });
  const out = JSON.parse(f.mergeLaunch(ex, cfg));
  assert.equal(out.configurations.length, 2);
  const again = JSON.parse(f.mergeLaunch(JSON.stringify(out), { ...cfg, runToEntryPoint: "reset" }));
  assert.equal(again.configurations.length, 2);
  assert.equal(f.mergeLaunch("{ non json", cfg), null);
  assert.equal(JSON.parse(f.mergeLaunch("", cfg)).configurations[0].servertype, "openocd");
  assert.equal(f.debugConfig("gdbserver", { elf: "e", target: "10.0.0.2:3333" }).remote, true);
});

test("openocdFlashArgs rifiuta input pericolosi", () => {
  assert.deepEqual(f.openocdFlashArgs(["a.cfg"], "/b/x.elf").slice(0, 2), ["-f", "a.cfg"]);
  assert.throws(() => f.openocdFlashArgs(["a.cfg; rm -rf /"], "/b/x.elf"));
  assert.throws(() => f.openocdFlashArgs([], "/b/x.elf"));
  assert.throws(() => f.openocdFlashArgs(["a.cfg"], '/b/x".elf'));
});

const have = (c) => spawnSync("which", [c]).status === 0;
test("il progetto Cortex-M generato compila davvero", { skip: !(have("cmake") && have("ninja") && have("arm-none-eabi-gcc")) }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "fw-"));
  const p = f.generateProject({ name: "blink", target: "cortex-m", core: "cortex-m4" });
  for (const [rel, c] of Object.entries(p.files)) { const fp = path.join(d, rel); fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, c); }
  const run = (args) => spawnSync("cmake", args, { cwd: d, encoding: "utf8", env: { ...process.env, CMAKE_GENERATOR: "Ninja" } });
  let r = run(["--preset", "debug"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = run(["--build", "--preset", "debug"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(path.join(d, "build/debug/blink.elf")));
  assert.ok(fs.existsSync(path.join(d, "build/debug/blink.bin")));
});

test("progetto host: file, preset e analisi", () => {
  const p = f.generateProject({ name: "app", target: "host" });
  for (const k of ["CMakeLists.txt", "src/mathx.c", "tests/test_mathx.c", ".clangd", ".clang-format"]) assert.ok(p.files[k], k);
  assert.ok(!p.files["cmake/toolchain.cmake"]);
  const pr = JSON.parse(p.files["CMakePresets.json"]);
  assert.deepEqual(pr.configurePresets.map((c) => c.name), ["debug", "release", "asan", "ubsan", "tsan", "coverage"]);
  assert.equal(pr.testPresets.length, 6);
  assert.ok(JSON.parse(f.generateProject({ name: "z", target: "cortex-m" }).files["CMakePresets.json"]).configurePresets[0].cacheVariables.CMAKE_EXPORT_COMPILE_COMMANDS === "ON");
});

test("progetto host: build, ctest, sanitizer e coverage reali", { skip: !(have("cmake") && have("ninja") && have("gcc")) }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "host-"));
  const p = f.generateProject({ name: "app", target: "host" });
  for (const [rel, c] of Object.entries(p.files)) { const fp = path.join(d, rel); fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, c); }
  const sh = (cmd, args) => spawnSync(cmd, args, { cwd: d, encoding: "utf8" });
  for (const preset of ["debug", "asan", "coverage"]) {
    let r = sh("cmake", ["--preset", preset]); assert.equal(r.status, 0, r.stdout + r.stderr);
    r = sh("cmake", ["--build", "--preset", preset]); assert.equal(r.status, 0, r.stdout + r.stderr);
    r = sh("ctest", ["--preset", preset]); assert.equal(r.status, 0, preset + r.stdout + r.stderr);
  }
  assert.ok(fs.existsSync(path.join(d, "build/debug/compile_commands.json")));
  if (have("gcovr")) {
    const r = sh("gcovr", an.gcovrArgs("build/coverage"));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /lines: [1-9]/);
  }
});

// B2: lo startup generato deve abilitare la FPU (CPACR) prima di main, altrimenti la prima istruzione float
// genera UsageFault/NOCP e il codice finisce in Default_Handler. Prova reale: compila, esegue in QEMU, interroga con gdb.
const hasTool = (cmd) => spawnSync(cmd, ["--version"], { encoding: "utf8" }).status === 0;
const haveFpuTools = hasTool("arm-none-eabi-gcc") && hasTool("cmake") && hasTool("ninja") && hasTool("qemu-system-arm") && hasTool("gdb-multiarch");
test("B2: startup Cortex-M4F abilita la FPU (build + QEMU + gdb)", { skip: !haveFpuTools && "servono arm-none-eabi-gcc, cmake, ninja, qemu-system-arm, gdb-multiarch", timeout: 90000 }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "fpu-"));
  let qemu;
  try {
    const p = f.generateProject({ name: "fpu", target: "cortex-m", core: "cortex-m4", flashKB: 1024, ramKB: 128 });
    for (const [k, v] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); }
    fs.writeFileSync(path.join(d, "src/main.c"), "volatile float result;\nvolatile unsigned counter;\nint main(void) {\n  volatile float a = 1.5f, b = 2.0f;\n  result = a * b;\n  counter = 1;\n  for (;;) { counter++; }\n}\n");
    const sh = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: d, encoding: "utf8" }); assert.equal(r.status, 0, cmd + " " + args.join(" ") + "\n" + r.stdout + r.stderr); return r.stdout; };
    sh("cmake", ["-S", ".", "-B", "build/debug", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Debug", "-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain.cmake"]);
    sh("cmake", ["--build", "build/debug"]);
    const port = String(34000 + Math.floor(Math.random() * 2000));
    qemu = require("child_process").spawn("qemu-system-arm", ["-M", "netduinoplus2", "-kernel", path.join(d, "build/debug/fpu.elf"), "-S", "-gdb", "tcp::" + port, "-display", "none", "-serial", "none", "-monitor", "none"], { stdio: "ignore" });
    spawnSync("sleep", ["1"]);
    const g = spawnSync("gdb-multiarch", ["-batch", "-q", path.join(d, "build/debug/fpu.elf"), "-ex", "target remote :" + port, "-ex", "break Default_Handler", "-ex", "break main.c:7", "-ex", "continue",
      "-ex", 'printf "RESULT cpacr=%#x counter=%u cfsr=%#x\\n", *(unsigned*)0xE000ED88, counter, *(unsigned*)0xE000ED28', "-ex", "print result"], { encoding: "utf8", timeout: 40000 });
    const out = g.stdout + g.stderr;
    assert.match(out, /RESULT cpacr=0xf00000 counter=1 cfsr=0\b/, out);
    assert.match(out, /\$1 = 3\b/, "1.5f * 2.0f deve valere 3\n" + out);
    assert.doesNotMatch(out, /Default_Handler \(\)/, "il codice non deve finire in Default_Handler");
  } finally { if (qemu) qemu.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});

test("B2: startup senza FPU (Cortex-M3) non tocca CPACR in modo incondizionato", () => {
  const p = f.generateProject({ name: "m3", target: "cortex-m", core: "cortex-m3" });
  assert.match(p.files["src/startup.c"], /#if defined\(__ARM_FP\)[\s\S]*0xE000ED88[\s\S]*#endif/);
});
