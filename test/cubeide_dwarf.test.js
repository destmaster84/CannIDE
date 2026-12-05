"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const cube = require("../lib/cubeide");

const FIX = path.join(__dirname, "fixtures", "cube", "f407");
// Il fixture dichiara già -g3 nel .cproject: qui lo si toglie per riprodurre un progetto reale
// (CubeIDE 2.x aggiunge -g da sé e non lo scrive nelle opzioni).
const senzaG = () => {
  const p = cube.scan(FIX).projects[0];
  for (const c of p.configs) { c.cDbg = undefined; c.cxxDbg = undefined; c.cFlags = c.cFlags.filter((f) => !/^-g/.test(f)); c.cxxFlags = c.cxxFlags.filter((f) => !/^-g/.test(f)); }
  return p;
};

test("generate: la configurazione Debug riceve -g3 anche se il .cproject non lo elenca", () => {
  const g = cube.generate(senzaG(), { onlyConfigs: ["Debug"] });
  const t = g.files["CMakeLists.txt"];
  assert.match(t, /-g3/, "manca -g3: l'ELF non conterrebbe DWARF e gdb non vedrebbe i sorgenti");
  assert.match(t, /-g3\\;-O0/, "manca -g3 nella configurazione Debug");
});

test("generate: Release non riceve -g3", () => {
  const g = cube.generate(senzaG(), { onlyConfigs: ["Release"] });
  assert.ok(!/-g3/.test(g.files["CMakeLists.txt"]), "Release non deve compilare con i simboli di debug");
});

test("generate: un -g già presente nel .cproject non viene duplicato", () => {
  const p = senzaG();
  const d = p.configs.find((c) => /debug/i.test(c.name));
  d.cFlags = [...d.cFlags, "-g"];
  const t = cube.generate(p, { onlyConfigs: [d.name] }).files["CMakeLists.txt"];
  const rigaC = t.split("\n").find((l) => /COMPILE_LANGUAGE:C>/.test(l)) || "";
  assert.match(rigaC, /\\;-g>/, "il -g del .cproject deve restare: " + rigaC);
  assert.ok(!/-g3/.test(rigaC), "non deve aggiungere -g3 se c'è già -g: " + rigaC);
});
