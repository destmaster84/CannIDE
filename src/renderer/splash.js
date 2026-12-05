const q = new URLSearchParams(location.search); const el = document.getElementById("v"); el.textContent = (q.get("lang") === "it" ? "versione " : "version ") + (q.get("v") || "");
