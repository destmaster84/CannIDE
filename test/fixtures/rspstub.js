// Server gdb minimale (protocollo RSP) per i test: un target x86-64 fermo con registri a zero.
const net = require("net");
const port = Number(process.argv[2]);
const sum = (s) => [...s].reduce((a, c) => (a + c.charCodeAt(0)) & 255, 0).toString(16).padStart(2, "0");
const srv = net.createServer((sk) => {
  let buf = "";
  const send = (p) => sk.write("$" + p + "#" + sum(p));
  sk.on("data", (d) => {
    buf += d.toString("latin1");
    for (;;) {
      const m = /\$([^#]*)#[0-9a-fA-F]{2}/.exec(buf);
      if (!m) { buf = buf.replace(/^\++/, ""); break; }
      buf = buf.slice(m.index + m[0].length); sk.write("+");
      const p = m[1];
      if (p === "?") send("T05thread:1;");
      else if (p === "g") send("00".repeat(16 * 8 + 8 + 4 + 6 * 4 + 8 * 10 + 4 * 8));
      else if (p.startsWith("m")) send("00".repeat(Number(p.split(",")[1] ? parseInt(p.split(",")[1], 16) : 1)));
      else if (p === "qC") send("QC1");
      else if (p === "qfThreadInfo") send("m1");
      else if (p === "qsThreadInfo") send("l");
      else if (p === "?" ) send("T05thread:1;");
      else if (p === "qAttached") send("1");
      else if (p.startsWith("qSupported")) send("PacketSize=1000");
      else if (p === "Hg0" || p.startsWith("H")) send("OK");
      else if (p === "vCont?") send("vCont;c;s");
      else if (p.startsWith("qRcmd")) { console.log("monitor:" + Buffer.from(p.slice(6), "hex").toString()); send("OK"); }
      else if (p === "c" || p.startsWith("vCont;c")) { /* resta in esecuzione */ }
      else send("");
    }
  });
});
srv.listen(port, "127.0.0.1", () => console.log("Listening on port " + port));
process.on("SIGTERM", () => process.exit(0));
