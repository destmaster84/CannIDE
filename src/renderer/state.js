// Stato condiviso, API verso il processo principale e registro dei comandi.
// Se il processo principale rifiuta un'azione perche' la cartella del progetto non e' fidata (WORKSPACE_UNTRUSTED:<cartella>),
// chiede la fiducia con un dialogo nativo e, se concessa, ripete la chiamata una volta.
const rawApi = window.cannide;
async function invokeTrusted(ch, ...a) {
  let r = await rawApi.invoke(ch, ...a);
  const m = r && typeof r === "object" && typeof r.error === "string" ? /^WORKSPACE_UNTRUSTED:([\s\S]+)$/.exec(r.error) : null;
  if (m) {
    const ok = await rawApi.invoke("trust:request", { root: m[1] });
    if (ok === true) r = await rawApi.invoke(ch, ...a);
    else r = { error: "Cartella non attendibile: l'azione esegue codice del progetto e non e' stata autorizzata" };
  }
  return r;
}
export const api = { ...rawApi, invoke: invokeTrusted };
/** Come `api`, ma un errore del processo principale ({error:"..."} dal wrapper H di main.js) diventa un'eccezione. */
export const apiT = { on: (...a) => window.cannide.on(...a), invoke: async (ch, ...a) => { const r = await invokeTrusted(ch, ...a); if (r && typeof r === "object" && !Array.isArray(r) && typeof r.error === "string" && Object.keys(r).length === 1) throw new Error(r.error); return r; } };

export const S = {
  root: null,
  tabs: [],
  activeId: null,
  settings: {},
  info: { platform: "linux" },
  problems: new Map(), // sorgente -> [{file,line,col,severity,message,source}]
  lspStatus: { state: "off", message: "" },
  presets: { configure: [], build: [], test: [] },
  project: null, // descrittore .cannide/project.json della cartella aperta (proj:load)
  projSettings: {}, // impostazioni della cartella aperta (.cannide/settings.json)
  fn: {}, // funzioni registrate da app.js (openAt, openFile, ...)
};

const bus = new EventTarget();
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));
export const on = (name, fn) => bus.addEventListener(name, (e) => fn(e.detail));
export const isWin = () => S.info.platform === "win32";

export const commands = new Map();
export function registerCommand(id, title, run, keys = "") { commands.set(id, { id, title, run, keys }); }
export const runCommand = (id, ...a) => { const c = commands.get(id); return c ? c.run(...a) : undefined; };

export const saveSettings = (patch) => { Object.assign(S.settings, patch); return api.invoke("settings:set", patch); };

export const activeTab = () => S.tabs.find((t) => t.id === S.activeId) || null;

// Configurazione di debug per progetto: sta in .cannide/settings.json dentro la cartella del progetto, così
// cambiando progetto si rileggono le impostazioni nuove e non si eredita il debugger di un altro ambiente.
export const getDebugConfig = () => {
  if (S.root) return (S.projSettings && S.projSettings.debugConfig) || null;
  return S.settings.debugConfig || null;
};
export const setDebugConfig = (cfg, root = S.root || "") => {
  if (!root) return saveSettings({ debugConfig: cfg });
  S.projSettings = { ...(S.projSettings || {}), debugConfig: cfg };
  return api.invoke("proj:settings", { root, patch: { debugConfig: cfg } });
};
/** Dimentica la configurazione di debug del progetto (usata da «chiudi progetto»). */
export const clearDebugConfig = (root = S.root || "") => {
  if (!root) return saveSettings({ debugConfig: null });
  S.projSettings = { ...(S.projSettings || {}), debugConfig: null };
  return api.invoke("proj:settings", { root, patch: { debugConfig: null } });
};
