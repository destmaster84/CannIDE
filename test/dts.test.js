const test = require("node:test");
const assert = require("node:assert");
const d = require("../lib/dts.js");

const SRC = `/dts-v1/;

/* radice */
/ {
\tamba_pl: amba_pl {
\t\t#address-cells = <2>;
\t\tcompatible = "simple-bus"; // bus
\t\tranges;

\t\taxi_gpio_0: axi_gpio_0@a0000000 {
\t\t\tcompatible = "xlnx,xps-gpio-1.00.a";
\t\t\treg = <0x0 0xa0000000 0x0 0x10000>;
\t\t};
\t};
};
`;

test("parse struttura", () => {
  const r = d.parse(SRC);
  assert.equal(r.props[0].name, "/dts-v1/");
  const root = r.children[0];
  assert.equal(root.name, "/");
  const bus = root.children[0];
  assert.equal(bus.label, "amba_pl");
  assert.equal(bus.props.length, 3);
  assert.equal(bus.props[2].hasValue, false);
  const gpio = bus.children[0];
  assert.equal(gpio.name, "axi_gpio_0@a0000000");
  assert.equal(gpio.props[1].value, "<0x0 0xa0000000 0x0 0x10000>");
});

test("modifica valore preserva commenti", () => {
  const r = d.parse(SRC);
  const bus = r.children[0].children[0];
  const out = d.apply(SRC, d.setProp(SRC, bus.props[1], '"simple-bus", "xlnx,pl"'));
  assert.ok(out.includes("/* radice */"));
  assert.ok(out.includes('"simple-bus", "xlnx,pl"; // bus'));
});

test("aggiungi ed elimina proprieta", () => {
  let t = SRC;
  let gpio = d.parse(t).children[0].children[0].children[0];
  t = d.apply(t, d.addProp(t, gpio, "xlnx,gpio-width", "<0x8>"));
  gpio = d.parse(t).children[0].children[0].children[0];
  assert.equal(gpio.props.length, 3);
  assert.equal(gpio.props[2].name, "xlnx,gpio-width");
  t = d.apply(t, d.deleteProp(t, gpio.props[0]));
  gpio = d.parse(t).children[0].children[0].children[0];
  assert.equal(gpio.props[0].name, "reg");
  assert.ok(!t.includes('"xlnx,xps-gpio-1.00.a"'));
});

test("aggiungi ed elimina nodo", () => {
  let t = SRC;
  let bus = d.parse(t).children[0].children[0];
  t = d.apply(t, d.addNode(t, bus, "led_0"));
  bus = d.parse(t).children[0].children[0];
  assert.equal(bus.children.length, 2);
  assert.equal(bus.children[1].name, "led_0");
  t = d.apply(t, d.deleteNode(t, bus.children[0]));
  bus = d.parse(t).children[0].children[0];
  assert.equal(bus.children.length, 1);
  assert.ok(!t.includes("axi_gpio_0@"));
});

test("proprieta booleana diventa con valore", () => {
  const bus = d.parse(SRC).children[0].children[0];
  const out = d.apply(SRC, d.setProp(SRC, bus.props[2], "<1>"));
  assert.ok(out.includes("ranges = <1>;"));
});

test("direttive #include/#define ignorate, nodi con &label", () => {
  const src = '/dts-v1/;\n#include "zynqmp.dtsi"\n#include <dt-bindings/gpio/gpio.h>\n#define X \\\n  1\n\n&uart0 {\n\tstatus = "okay";\n\t#address-cells = <1>;\n};\n&gpio { status = "okay"; };\n';
  const r = d.parse(src);
  assert.deepEqual(r.children.map((c) => c.name), ["&uart0", "&gpio"]);
  const u = r.children[0];
  assert.deepEqual(u.props.map((p) => p.name), ["status", "#address-cells"]);
  const out = d.apply(src, d.setProp(src, u.props[0], '"disabled"'));
  assert.ok(out.includes('#include "zynqmp.dtsi"') && out.includes('status = "disabled"'));
});
