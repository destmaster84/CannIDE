const test = require("node:test");
const assert = require("node:assert");
const km = require("../lib/keymap");

test("keymap: schema Visual Studio, accordi da evento, sequenze a due passi", () => {
  const map = km.effective();
  assert.deepEqual(map["debug.start"], ["F5"]);
  assert.deepEqual(map["debug.over"], ["F10"]);
  assert.deepEqual(map["debug.into"], ["F11"]);
  assert.deepEqual(map["debug.out"], ["Shift+F11"]);
  assert.deepEqual(map["debug.toggleBp"], ["F9"]);
  assert.deepEqual(map["cmake.build"], ["Ctrl+Shift+B", "F7"]);
  assert.deepEqual(map["bm.toggle"], ["Ctrl+K Ctrl+K"]);
  assert.deepEqual(map["edit.boxDown"], ["Shift+Alt+ArrowDown"]);
  assert.equal(km.chordFromEvent({ key: "F5", code: "F5", ctrlKey: false }), "F5");
  assert.equal(km.chordFromEvent({ key: "k", code: "KeyK", ctrlKey: true }), "Ctrl+K");
  assert.equal(km.chordFromEvent({ key: ">", code: "Period", altKey: true, shiftKey: true }), "Alt+Shift+.");
  assert.equal(km.chordFromEvent({ key: "ArrowDown", code: "ArrowDown", altKey: true, shiftKey: true }), "Alt+Shift+ArrowDown");
  assert.equal(km.chordFromEvent({ key: "Control", code: "ControlLeft", ctrlKey: true }), null);
  assert.equal(km.chordFromEvent({ key: "k", code: "KeyK", metaKey: true }), "Ctrl+K");
  assert.equal(km.normalizeChord("shift+ctrl+f5"), "Ctrl+Shift+F5");
  assert.equal(km.normalizeSeq("ctrl+k  ctrl+c"), "Ctrl+K Ctrl+C");
  const d = new km.Dispatcher(map);
  assert.deepEqual(d.feed("F5"), { cmd: "debug.start" });
  assert.deepEqual(d.feed("Ctrl+K"), { pending: "Ctrl+K" });
  assert.deepEqual(d.feed("Ctrl+C"), { cmd: "edit.comment" });
  d.feed("Ctrl+K"); assert.deepEqual(d.feed("Ctrl+Q"), { cancelled: true });
  assert.equal(d.feed("Ctrl+Z"), null);
  let t = 0; const d2 = new km.Dispatcher(map, 1000, () => t);
  d2.feed("Ctrl+K"); t = 5000; assert.equal(d2.feed("Ctrl+C"), null, "sequenza scaduta");
});

test("keymap: personalizzazione, conflitti, acceleratori Electron", () => {
  const map = km.effective({ "debug.start": "ctrl+shift+r", "edit.duplicate": [] });
  assert.deepEqual(map["debug.start"], ["Ctrl+Shift+R"]);
  assert.deepEqual(map["edit.duplicate"], []);
  assert.deepEqual(km.conflicts(km.effective()), []);
  const c = km.conflicts(km.effective({ "debug.stop": "F5" }));
  assert.ok(c.some((x) => x.keys === "F5" && x.cmds.length === 2));
  assert.ok(km.conflicts(km.effective({ "edit.format": "Ctrl+K" })).some((x) => /prefisso/.test(x.cmds.join())));
  assert.equal(km.toAccelerator("Ctrl+Shift+B"), "CommandOrControl+Shift+B");
  assert.equal(km.toAccelerator("Alt+ArrowUp"), "Alt+Up");
  assert.equal(km.toAccelerator("Ctrl+K Ctrl+C"), null);
  assert.equal(km.labelFor(km.effective(), "debug.start"), "F5");
});
