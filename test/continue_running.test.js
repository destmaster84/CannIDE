"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { DebugController } = require("../lib/debugsession");

// gdb risponde così quando il target è già in corsa dopo load + monitor reset.
const ERR = () => Object.assign(new Error("Cannot execute this command while the selected thread is running."), { code: "MI" });

test("_continue: se il target è già in corsa non è un errore", async () => {
  const d = new DebugController();
  let chiamate = 0;
  const gdb = {
    cont: async () => { chiamate++; throw ERR(); },
    threads: async () => ({ current: "1", threads: [{ id: "1", state: "running" }] }),
  };
  await d._continue(gdb);
  assert.strictEqual(chiamate, 1);
  assert.strictEqual(d.state, "running");
});

test("_continue: se gdb dice fermo riprova una volta", async () => {
  const d = new DebugController();
  let chiamate = 0;
  const gdb = {
    cont: async () => { chiamate++; if (chiamate === 1) throw ERR(); },
    threads: async () => ({ current: "1", threads: [{ id: "1", state: "stopped" }] }),
  };
  await d._continue(gdb);
  assert.strictEqual(chiamate, 2);
});

test("_continue: un errore diverso viene propagato", async () => {
  const d = new DebugController();
  const gdb = { cont: async () => { throw new Error("Remote connection closed"); } };
  await assert.rejects(() => d._continue(gdb), /Remote connection closed/);
});

test("_continue: esecuzione normale", async () => {
  const d = new DebugController();
  let chiamate = 0;
  await d._continue({ cont: async () => { chiamate++; } });
  assert.strictEqual(chiamate, 1);
});

test("ctl('continue') usa il percorso tollerante", async () => {
  const d = new DebugController();
  const gdb = {
    cont: async () => { throw ERR(); },
    threads: async () => ({ current: "1", threads: [{ id: "1", state: "running" }] }),
  };
  d._need = () => gdb;
  d.session = { active: true };
  await d.ctl("continue");
  assert.strictEqual(d.state, "running");
});
