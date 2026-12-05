// Thread di lavoro per lib/search.js (non va caricato direttamente).
"use strict";
const { parentPort, workerData } = require("worker_threads");
const { JOBS } = require("./search");
try { parentPort.postMessage({ result: JOBS[workerData.job](workerData.opts) }); }
catch (e) { parentPort.postMessage({ error: e && e.message || String(e) }); }
