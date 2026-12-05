const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { zipSync, strToU8 } = require("fflate");
const x = require("../lib/xsa.js");

const fx = (n) => fs.readFileSync(path.join(__dirname, "fixtures", n));
const makeXsa = (hwh, xsaXml) => Buffer.from(zipSync({ "design_1.hwh": hwh instanceof Uint8Array ? hwh : strToU8(hwh), ...(xsaXml ? { "xsa.xml": strToU8(xsaXml) } : {}), "design_1_wrapper.bit": new Uint8Array(1000) }));

test("XSA reale (Ultra96-V2, solo PS)", () => {
  const m = x.parseXsa(makeXsa(fx("ultra96v2.hwh"), fx("ultra96v2.xsa.xml").toString()));
  assert.equal(m.system.device, "xczu3eg");
  assert.equal(m.system.arch, "zynquplus");
  assert.equal(m.system.package, "sbva484");
  assert.equal(m.system.vivado, "2025.2");
  assert.equal(m.system.board, "ultra96v2");
  assert.equal(m.modules.length, 1);
  assert.equal(m.pl.length, 0);
  const ids = m.ps.enabled.map((p) => p.id);
  for (const id of ["UART0", "UART1", "I2C1", "SD0", "SD1", "SPI0", "SPI1", "TTC0", "TTC3", "USB0", "USB1", "DISPLAYPORT", "GPIO0_MIO"]) assert.ok(ids.includes(id), id);
  for (const id of ["CAN0", "ENET0", "I2C0", "QSPI", "SATA", "PCIE"]) assert.ok(!ids.includes(id), id);
});

test("DTS dalla XSA reale", () => {
  const m = x.parseXsa(makeXsa(fx("ultra96v2.hwh")));
  const d = x.generateDts(m, "design_1_wrapper.xsa");
  assert.ok(d.board.includes('#include "zynqmp.dtsi"'));
  for (const l of ["uart0", "uart1", "i2c1", "sdhci0", "sdhci1", "spi0", "spi1", "ttc0", "usb0", "dwc3_0", "zynqmp_dpsub", "gpio"]) assert.ok(d.board.includes(`&${l} {`), l);
  assert.ok(!d.board.includes("&can0"));
  assert.equal((d.board.match(/&gpio \{/g) || []).length, 1); // 3 banche MIO, un solo nodo
  assert.ok(d.pl.includes("nessun IP"));
});

const PL_HWH = `<?xml version="1.0"?><EDKSYSTEM VIVADOVERSION="2025.2"><SYSTEMINFO ARCH="zynquplus" DEVICE="xczu3eg" NAME="d"/><MODULES>
<MODULE INSTANCE="ps" MODTYPE="zynq_ultra_ps_e" VLNV="xilinx.com:ip:zynq_ultra_ps_e:3.5"><PARAMETERS><PARAMETER NAME="PSU__UART0__PERIPHERAL__ENABLE" VALUE="1"/></PARAMETERS>
<MEMORYMAP><MEMRANGE INSTANCE="axi_gpio_0" BASEVALUE="0xA0000000" HIGHVALUE="0xA000FFFF"/><MEMRANGE INSTANCE="hp_0" BASEVALUE="0x400000000" HIGHVALUE="0x400000FFF"/></MEMORYMAP></MODULE>
<MODULE INSTANCE="axi_gpio_0" IS_PL="TRUE" VLNV="xilinx.com:ip:axi_gpio:2.0"/>
<MODULE INSTANCE="hp_0" IS_PL="TRUE" VLNV="user.org:user:my_ip:1.0"/>
<MODULE INSTANCE="orfano" IS_PL="TRUE" VLNV="xilinx.com:ip:xlconcat:2.1"/>
</MODULES></EDKSYSTEM>`;

test("IP nella PL con indirizzi a 64 bit", () => {
  const m = x.parseXsa(makeXsa(PL_HWH));
  assert.equal(m.pl.length, 2);
  assert.equal(m.pl[0].instance, "axi_gpio_0");
  assert.equal(m.pl[0].compatible, "xlnx,xps-gpio-1.00.a");
  assert.equal(m.pl[1].compatible, "xlnx,my-ip-1.0");
  assert.ok(m.warnings.some((w) => w.includes("orfano")));
  const d = x.generateDts(m);
  assert.ok(d.pl.includes("reg = <0x0 0xa0000000 0x0 0x10000>;"));
  assert.ok(d.pl.includes("reg = <0x4 0x0 0x0 0x1000>;"));
  assert.ok(d.pl.includes("hp_0: hp_0@400000000 {"));
});

test("errori", () => {
  assert.throws(() => x.parseXsa(Buffer.from("non uno zip")));
  assert.throws(() => x.parseXsa(Buffer.from(zipSync({ "a.txt": strToU8("x") }))), /hwh/);
});
