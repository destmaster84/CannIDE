const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), path = require("path");
const pc = require("../lib/picconfig");
const edc = pc.parseEdc(fs.readFileSync(path.join(__dirname, "fixtures", "PICTEST.PIC"), "utf8"));

test("picconfig: parse EDC", () => {
  assert.strictEqual(edc.words.length, 1);
  const w = edc.words[0];
  assert.deepStrictEqual(w.fields.map((f) => f.name), ["FOSC", "WDTE"]);
  assert.deepStrictEqual(w.fields[1].options.map((o) => [o.name, o.value]), [["OFF", 0], ["ON", 3]]);
});
test("picconfig: default e valore parola", () => {
  const d = pc.defaults(edc);
  assert.deepStrictEqual(d, { FOSC: "ECH", WDTE: "ON" });
  assert.strictEqual(pc.wordValue(edc.words[0], { FOSC: "INTOSC", WDTE: "OFF" }), 0x3FFF & ~0x7 & ~0x18 | 0x4);
});
test("picconfig: pragma lettura e riscrittura", () => {
  const src = "#include <xc.h>\n#pragma config FOSC = LP, WDTE = ON\n#pragma config CP = OFF\nint main(){}\n";
  assert.deepStrictEqual(pc.parsePragmas(src), { FOSC: "LP", WDTE: "ON", CP: "OFF" });
  const src2 = "#include <xc.h>\n#pragma config FOSC = LP\n#pragma config CP = OFF\nint main(){}\n";
  const out = pc.applyPragmas(src2, { FOSC: "INTOSC", WDTE: "OFF" });
  assert.match(out, /FOSC = INTOSC/);
  assert.match(out, /CP = OFF\n#pragma config WDTE = OFF\nint main/);
});
test("picconfig: senza pragma esistenti li mette in testa", () => {
  assert.strictEqual(pc.applyPragmas("int x;\n", { A: "B" }), "#pragma config A = B\nint x;\n");
});

test("picconfig: findEdc nel DFP", () => {
  const os = require("os");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dfp-"));
  const d = path.join(root, "edc"); fs.mkdirSync(d);
  fs.copyFileSync(path.join(__dirname, "fixtures", "PICTEST.PIC"), path.join(d, "PIC16F1829.PIC"));
  const f = require("../lib/picconfig").findEdc(root, "pic16f1829");
  assert.ok(f && f.endsWith("PIC16F1829.PIC"));
  assert.strictEqual(require("../lib/picconfig").findEdc(root, "PIC18F4520"), null);
});

test("picconfig: senza pragma li mette dopo gli include", () => {
  assert.strictEqual(pc.applyPragmas("#include <xc.h>\n#include <stdio.h>\nint x;\n", { A: "B" }), "#include <xc.h>\n#include <stdio.h>\n#pragma config A = B\nint x;\n");
});
