const test = require("node:test");
const assert = require("node:assert");
const e = require("../lib/envcheck.js");

const ex = (...files) => (p) => files.includes(p.replace(/\\/g, "/"));

test("detectGenerator: Ninja, make, MinGW, NMake, nessuno", () => {
  assert.equal(e.detectGenerator({ pathVar: "/bin", platform: "linux", exists: ex("/bin/ninja", "/bin/make") }), "Ninja");
  assert.equal(e.detectGenerator({ pathVar: "/bin", platform: "linux", exists: ex("/bin/make") }), "Unix Makefiles");
  assert.equal(e.detectGenerator({ pathVar: "/bin", platform: "linux", exists: ex() }), null);
  assert.equal(e.detectGenerator({ pathVar: "C:\\w", platform: "win32", exists: ex("C:\\w\\mingw32-make.exe".replace(/\\/g, "/")) }), "MinGW Makefiles");
  assert.equal(e.detectGenerator({ pathVar: "C:\\w", platform: "win32", exists: ex() }), null);
  assert.equal(e.detectGenerator({ pathVar: "C:\\w", platform: "win32", exists: ex("C:\\w\\ninja.exe".replace(/\\/g, "/")) }), "Ninja");
});

test("analyzeCMakeFailure: l'errore reale riportato dall'utente", () => {
  const real = 'CMake Error: CMake was unable to find a build program corresponding to "Ninja".  CMAKE_MAKE_PROGRAM is not set.  You probably need to select a different build tool.\nCMake Error: CMAKE_C_COMPILER not set, after EnableLanguage\n-- Configuring incomplete, errors occurred!';
  const a = e.analyzeCMakeFailure(real, 1);
  assert.equal(a.missingGenerator, "Ninja");
  assert.equal(a.noCompiler, true);
  assert.equal(a.noBuildDir, false);
  assert.equal(e.analyzeCMakeFailure("Error: C:/x/build/debug is not a directory", 1).noBuildDir, true);
  assert.equal(e.analyzeCMakeFailure("cmake: comando non trovato", -1).noCMake, true);
  assert.equal(e.analyzeCMakeFailure("CMake Error: Error: generator : Ninja\nDoes not match the generator used previously: Unix Makefiles", 1).generatorMismatch, true);
  assert.deepEqual(Object.values(e.analyzeCMakeFailure("tutto bene", 0)), [null, false, false, false, false, false]);
  assert.equal(e.analyzeCMakeFailure(`<CL Condition="'%(ClCompile.PrecompiledHeader)' != 'Create' and '%(ClCompile.CompilerIteration)' == ''"`, 1).msbuild, true);
  assert.equal(e.analyzeCMakeFailure("error MSB4019: The imported project was not found", 1).msbuild, true);
});

test("checkTools: obbligatori, suggerimenti per piattaforma, toolchain attiva", () => {
  const t = e.checkTools({ env: { PATH: "/bin" }, platform: "linux", exists: ex("/bin/cmake", "/bin/gcc", "/bin/make") });
  const by = Object.fromEntries(t.map((x) => [x.id, x]));
  assert.ok(by.cmake.found && by.cc.found && by.make.found);
  assert.equal(by.ninja.found, null);
  assert.match(by.ninja.hint, /ninja-build/);
  const w = e.checkTools({ env: { Path: "C:\\x" }, platform: "win32", exists: ex() });
  assert.ok(!w.some((x) => x.id === "valgrind"));
  assert.match(w.find((x) => x.id === "ninja").hint, /winget install Ninja-build\.Ninja/);
  assert.equal(w.find((x) => x.id === "cmake").found, null);
  const tc = e.checkTools({ env: { PATH: "" }, platform: "linux", resolved: { cc: "/opt/x-gcc", gdb: "/opt/x-gdb" }, exists: ex() });
  assert.equal(tc.find((x) => x.id === "cc").found, "/opt/x-gcc");
  assert.equal(tc.find((x) => x.id === "gdb").found, "/opt/x-gdb");
});
