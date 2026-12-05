"use strict";
// Il pulsante pausa durante il campionamento del live watch «con breve pausa»: il campionamento ferma e riprende il
// programma ogni pochi ms, quindi la pausa dell'utente veniva annullata dalla ripresa e la fermata non arrivava
// all'interfaccia (sembrava che il pulsante non rispondesse e servivano più clic).
const test = require("node:test");
const assert = require("node:assert");
const { EventEmitter } = require("events");
const { DebugController } = require("../lib/debugsession");

class FakeGdb extends EventEmitter {
  constructor() { super(); this.alive = true; this.running = true; this.contCount = 0; this.intCount = 0; this.failInterrupt = false; }
  async interrupt() {
    this.intCount++;
    if (this.failInterrupt) { // gdb rifiuta perché è già fermo: la fermata arriva comunque come notifica
      setTimeout(() => { this.running = false; this.emit("stopped", { reason: "signal-received", frame: null }); }, 5);
      throw new Error("-exec-interrupt: già fermo");
    }
    setTimeout(() => { if (this.running) { this.running = false; this.emit("stopped", { reason: "signal-received", frame: null }); } }, 20);
    return {};
  }
  async cont() { this.contCount++; this.running = true; this.emit("running"); return {}; }
}

function make() {
  const d = new DebugController();
  d.gdb = new FakeGdb();
  d.active = true;
  d.state = "running";
  d.gdb.on("stopped", (e) => d._onStopped(e)); // stessi gestori usati da start()
  d.gdb.on("running", () => { d.state = "running"; });
  const events = [];
  d.on("event", (e) => events.push(e.type));
  return { d, events };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("pausa durante il campionamento con pausa: il programma resta fermo e la fermata arriva all'interfaccia", async () => {
  const { d, events } = make();
  const halt = d.withHalt(() => wait(60)); // un tick del live watch
  await wait(10);
  const r = await d.ctl("pause"); // un solo clic
  await halt;
  await wait(50);
  assert.deepStrictEqual(r, { ok: true });
  assert.strictEqual(d.state, "stopped");
  assert.strictEqual(d.gdb.contCount, 0, "il campionamento non deve riprendere l'esecuzione dopo la pausa");
  assert.ok(events.includes("stopped"), "l'interfaccia deve ricevere l'evento di fermata");
  assert.strictEqual(d.pauseWanted, true);
});

test("pausa già fermo: nessun interrupt e nessun errore", async () => {
  const { d } = make();
  d.state = "stopped";
  assert.deepStrictEqual(await d.ctl("pause"), { ok: true });
  assert.strictEqual(d.gdb.intCount, 0);
});

test("pausa con interrupt rifiutato da gdb (programma già fermo dal campionamento): resta fermo", async () => {
  const { d, events } = make();
  d.gdb.failInterrupt = true;
  const halt = d.withHalt(() => wait(40));
  await wait(10);
  const r = await d.ctl("pause");
  await halt;
  await wait(30);
  assert.deepStrictEqual(r, { ok: true });
  assert.strictEqual(d.state, "stopped");
  assert.strictEqual(d.gdb.contCount, 0);
  assert.ok(events.includes("stopped"));
});

test("continua dopo la pausa: riprende e azzera la richiesta", async () => {
  const { d } = make();
  const halt = d.withHalt(() => wait(40));
  await wait(10);
  await d.ctl("pause");
  await halt;
  assert.strictEqual(d.gdb.contCount, 0);
  await d.ctl("continue");
  assert.strictEqual(d.gdb.contCount, 1);
  assert.strictEqual(d.pauseWanted, false);
});

test("senza pausa il campionamento riprende come prima", async () => {
  const { d, events } = make();
  await d.withHalt(() => wait(30));
  assert.strictEqual(d.gdb.contCount, 1);
  assert.strictEqual(d.state, "running");
  assert.ok(!events.includes("stopped"), "le fermate interne del campionamento non vanno mostrate");
});

test("live watch «con breve pausa»: un solo clic su pausa ferma il programma (percorso reale del campionamento)", async () => {
  const { d, events } = make();
  // gdb finto con il minimo per risolvere e leggere una variabile int
  Object.assign(d.gdb, {
    typeOf: async () => "int", sizeOf: async () => 4, addressOf: async () => "0x2000",
    readMemory: async () => ({ contents: "2a000000" }),
  });
  d.live.setHaltSampling(true);
  d.live.setInterval(50);
  await d.live.add("contatore");
  await wait(120); // qualche giro di campionamento
  assert.ok(d.gdb.contCount > 0, "il campionamento deve fermare e riprendere il programma");
  const before = d.gdb.contCount;
  await d.ctl("pause"); // un solo clic
  await wait(200); // altri giri di campionamento dopo la pausa
  assert.strictEqual(d.state, "stopped");
  assert.strictEqual(d.gdb.contCount, before, "dopo la pausa il campionamento non deve più riprendere l'esecuzione");
  assert.ok(events.includes("stopped"));
  d.live.stop();
});

test("in pausa il grafico continua a ricevere campioni (live-tick) senza ridisegnare l'albero", async () => {
  const { d, events } = make();
  Object.assign(d.gdb, {
    typeOf: async () => "int", sizeOf: async () => 4, addressOf: async () => "0x2000",
    readMemory: async () => ({ contents: "07000000" }), // valore costante: nessuna variazione da mostrare
  });
  d.live.setHaltSampling(true);
  d.live.setInterval(50);
  try {
    await d.live.add("contatore");
    await wait(120);
    await d.ctl("pause");
    const n0 = events.length;
    await wait(400); // ~8 tick a 50 ms con valore invariato
    const after = events.slice(n0);
    const ticks = after.filter((t) => t === "live-tick").length;
    assert.ok(ticks >= 5, `attesi almeno 5 campioni in pausa, ricevuti ${ticks}`);
    // l'unico ridisegno dell'albero ammesso è quello dovuto alla ri-risoluzione dopo la fermata
    assert.ok(after.filter((t) => t === "live").length <= 1, "con valore invariato l'albero non va ridisegnato a ogni tick");
  } finally { d.live.stop(); }
});
