"use strict";
// CubeIDE 2.x non scrive -mcpu nel .cproject: senza -mcpu gcc resta su Thumb-1 e con -mfloat-abi=hard si ferma su
// «Thumb-1 'hard-float' VFP ABI». Il core va dedotto dal codice del micro (target_mcu).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cube = require("../lib/cubeide");
const tools = require("../lib/tools");

test("coreFromMcu: famiglia STM32 -> core Cortex", () => {
  const cases = {
    STM32F767ZITx: "cortex-m7", STM32H743ZITx: "cortex-m7", STM32F407VGTx: "cortex-m4",
    STM32F103C8Tx: "cortex-m3", STM32L476RGTx: "cortex-m4", STM32G071RBTx: "cortex-m0plus",
    STM32F030F4Px: "cortex-m0", STM32L552ZETx: "cortex-m33", STM32U575ZITx: "cortex-m33",
  };
  for (const [mcu, core] of Object.entries(cases)) assert.strictEqual(cube.coreFromMcu(mcu), core, mcu);
  assert.strictEqual(cube.coreFromMcu("ATMEGA328P"), null);
  assert.strictEqual(cube.coreFromMcu(""), null);
});

test("scan: .cproject senza option.cpu ricava il core da target_mcu (caso FW2623)", () => {
  // Copia del fixture reale senza la riga option.cpu: è ciò che scrive CubeIDE 2.x, che il core lo deduce dal micro.
  const src = path.join(__dirname, "fixtures", "cube", "f407");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cube-"));
  for (const f of [".project", ".cproject"]) fs.copyFileSync(path.join(src, f), path.join(d, f));
  const cp = path.join(d, ".cproject");
  fs.writeFileSync(cp, fs.readFileSync(cp, "utf8").split(/\r?\n/).filter((l) => !/managedbuild\.option\.cpu\./.test(l)).join("\n"));
  const p = cube.scan(d).projects[0];
  const c = p.configs[0];
  assert.strictEqual(c.cpu, "cortex-m4", "core dedotto da target_mcu STM32F407VGTx");
  assert.strictEqual(c.fpu, "fpv4-sp-d16");
  assert.strictEqual(c.floatAbi, "hard");
  const g = cube.generate(p, { onlyConfigs: ["Debug"] });
  assert.match(g.files["cmake/toolchain.cmake"], /-mcpu=cortex-m4 -mthumb -mfloat-abi=hard -mfpu=fpv4-sp-d16/);
  fs.rmSync(d, { recursive: true, force: true });
});

const haveCmake = (() => { try { return require("child_process").spawnSync("cmake", ["--version"]).status === 0; } catch (e) { return false; } })();

// Esegue davvero il toolchain generato con cmake -P: con un altro arm-none-eabi-gcc nel PATH (come Vitis)
// deve comunque essere scelto quello di CubeIDE. Un controllo sull'ordine delle righe non basta.
test("toolchain generato: CubeIDE vince su un arm-none-eabi-gcc nel PATH", { skip: !haveCmake && "cmake non disponibile" }, () => {
  const cp = require("child_process");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "tc-"));
  const ext = process.platform === "win32" ? ".exe" : "";
  const mk = (sub) => { const b = path.join(d, sub); fs.mkdirSync(b, { recursive: true }); fs.writeFileSync(path.join(b, "arm-none-eabi-gcc" + ext), ""); return b.replace(/\\/g, "/"); };
  const stBin = mk("st/tools/bin"), amdBin = mk("amd/bin");
  const p = cube.scan(path.join(__dirname, "fixtures", "cube", "f407")).projects[0];
  const tcFile = path.join(d, "toolchain.cmake");
  fs.writeFileSync(tcFile, cube.generate(p, { onlyConfigs: ["Debug"], cubeBin: stBin }).files["cmake/toolchain.cmake"]);
  const script = path.join(d, "probe.cmake");
  fs.writeFileSync(script, `include("${tcFile.replace(/\\/g, "/")}")\nmessage(STATUS "CC=\${CMAKE_C_COMPILER}")\n`);
  const run = (extraEnv) => {
    const env = { ...process.env, ...extraEnv };
    delete env.TOOLCHAIN_DIR;
    const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
    env[key] = amdBin + path.delimiter + (env[key] || "");
    if (extraEnv.TOOLCHAIN_DIR) env.TOOLCHAIN_DIR = extraEnv.TOOLCHAIN_DIR;
    const r = cp.spawnSync("cmake", ["-P", script], { env, encoding: "utf8" });
    return /CC=(.*)/.exec(r.stdout + r.stderr)[1].trim();
  };
  assert.strictEqual(run({}), `${stBin}/arm-none-eabi-gcc${ext}`, "con AMD nel PATH deve vincere CubeIDE");
  assert.strictEqual(run({ TOOLCHAIN_DIR: amdBin }), `${amdBin}/arm-none-eabi-gcc${ext}`, "TOOLCHAIN_DIR resta la scelta esplicita");
  fs.rmSync(d, { recursive: true, force: true });
});

test("detectCubeIde: ignora i .jar omonimi dei plugin (CubeIDE 2.x)", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cubeide-"));
  const plug = path.join(d, "STM32CubeIDE_2.2.0", "STM32CubeIDE", "plugins");
  const gcc = path.join(plug, "com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.14.3.rel1.win32_1.0.100", "tools", "bin");
  fs.mkdirSync(gcc, { recursive: true });
  fs.writeFileSync(path.join(gcc, "arm-none-eabi-gcc.exe"), "");
  fs.writeFileSync(path.join(plug, "com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32_2.2.100.jar"), "");
  // Il codice produce percorsi Windows (C:\ST\...): per il filesystem reale si mappa la radice sul temp e i "\" in "/",
  // così il test passa anche su Linux/macOS, dove "\" non è un separatore.
  const fakeFs = (p) => p.replace(/^C:\\ST/, d).replace(/\\/g, "/");
  const r = cube.detectCubeIde({ platform: "win32", env: {}, exists: (p) => fs.existsSync(fakeFs(p)), readdir: (p) => fs.readdirSync(fakeFs(p)) })[0];
  assert.ok(r && r.gccBin, "gccBin non rilevato");
  assert.match(r.gccBin, /gnu-tools-for-stm32\.14\.3\.rel1\.win32_1\.0\.100\\tools\\bin$/);
  fs.rmSync(d, { recursive: true, force: true });
});

test("findInInstallDirs: cerca solo nelle cartelle di installazione, non nel PATH", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "inst-"));
  const bin = path.join(d, "plugins", "com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.1.0", "tools", "bin");
  fs.mkdirSync(bin, { recursive: true });
  const exe = path.join(bin, "arm-none-eabi-gcc.exe");
  fs.writeFileSync(exe, "");
  const hit = tools.findInInstallDirs(["arm-none-eabi-gcc"], { platform: "win32", dirs: [bin] });
  assert.strictEqual(hit, exe);
  assert.strictEqual(tools.findInInstallDirs(["non-esiste-mai"], { platform: "win32", dirs: [bin] }), "");
  fs.rmSync(d, { recursive: true, force: true });
});
