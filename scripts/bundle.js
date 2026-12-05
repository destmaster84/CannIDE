// Impacchetta l'interfaccia (src/renderer) in dist/renderer.js con esbuild.
const esbuild = require("esbuild");
const path = require("path");
const root = path.resolve(__dirname, "..");
esbuild.build({
  entryPoints: [path.join(root, "src/renderer/app.js")],
  bundle: true, format: "iife", platform: "browser", target: "chrome120",
  outfile: path.join(root, "dist/renderer.js"), sourcemap: false, minify: process.env.NODE_ENV === "production", logLevel: "info",
}).catch(() => process.exit(1));
