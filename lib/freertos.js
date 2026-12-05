// Consapevolezza FreeRTOS: elenco dei task letto dalla memoria del target tramite gdb (single core, Cortex-M a 32 bit).
// ev(expr) -> Promise<number|string> valuta un'espressione C in gdb; mem(addr, n) -> Promise<number[]> legge n byte.
"use strict";

const FILL = 0xA5; // tskSTACK_FILL_BYTE
const num = (v) => { if (typeof v === "number") return v; const m = /(?:^|[^\w])(0x[0-9a-f]+|-?\d+)/i.exec(" " + String(v)); if (!m) throw new Error("valore non numerico"); return Number(m[1]) >>> 0; };

async function snapshot(ev, mem) {
  const n = async (e) => num(await ev(e));
  let tcbType = "TCB_t";
  try { await n(`sizeof(${tcbType})`); } catch (e) { tcbType = "tskTCB"; await n(`sizeof(${tcbType})`); }
  const ptr = await n("sizeof(void*)");
  if (ptr !== 4) throw new Error("supportati solo target a 32 bit");
  const off = {
    end: await n("(unsigned long)&((List_t*)0)->xListEnd"), next: await n("(unsigned long)&((ListItem_t*)0)->pxNext"), owner: await n("(unsigned long)&((ListItem_t*)0)->pvOwner"),
    cnt: await n("(unsigned long)&((List_t*)0)->uxNumberOfItems"),
    top: await n(`(unsigned long)&((${tcbType}*)0)->pxTopOfStack`), prio: await n(`(unsigned long)&((${tcbType}*)0)->uxPriority`), stack: await n(`(unsigned long)&((${tcbType}*)0)->pxStack`), name: await n(`(unsigned long)&((${tcbType}*)0)->pcTaskName`),
  };
  const nameLen = await n(`sizeof(((${tcbType}*)0)->pcTaskName)`);
  const rd = async (a, cnt = 4) => mem(a, cnt);
  const w32 = async (a) => { const b = await rd(a, 4); return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0; };
  const current = await n("(unsigned long)pxCurrentTCB");
  const tasks = new Map();
  const walk = async (listAddr, state) => {
    const count = await w32(listAddr + off.cnt);
    let item = await w32(listAddr + off.end + off.next), guard = 0;
    while (item !== listAddr + off.end && guard++ <= count + 1 && count > 0) {
      const tcb = await w32(item + off.owner);
      if (!tasks.has(tcb)) tasks.set(tcb, { tcb, state });
      item = await w32(item + off.next);
    }
  };
  const nPrio = await n("sizeof(pxReadyTasksLists)/sizeof(pxReadyTasksLists[0])");
  for (let i = 0; i < nPrio; i++) await walk(await n(`(unsigned long)&pxReadyTasksLists[${i}]`), "Ready");
  for (const [sym, st] of [["pxDelayedTaskList", "Blocked"], ["pxOverflowDelayedTaskList", "Blocked"], ["xSuspendedTaskList", "Suspended"], ["xPendingReadyList", "Ready"], ["xTasksWaitingTermination", "Deleted"]]) {
    let a; try { a = await n(sym.startsWith("px") ? `(unsigned long)${sym}` : `(unsigned long)&${sym}`); } catch (e) { continue; }
    await walk(a, st);
  }
  if (current && !tasks.has(current)) tasks.set(current, { tcb: current, state: "Ready" });
  let liveSp = null; try { liveSp = await n("(unsigned long)$sp"); } catch (e) { /* ignorato */ }
  const out = [];
  for (const t of tasks.values()) {
    const raw = await rd(t.tcb + off.name, nameLen);
    const name = String.fromCharCode(...raw.slice(0, raw.indexOf(0) < 0 ? raw.length : raw.indexOf(0)));
    const stackBase = await w32(t.tcb + off.stack), isCur = t.tcb === current;
    const sp = isCur && liveSp ? liveSp : await w32(t.tcb + off.top);
    const room = sp > stackBase ? Math.min(sp - stackBase, 8192) : 0;
    let free = 0;
    if (room) { const b = await rd(stackBase, room); while (free < b.length && b[free] === FILL) free++; }
    out.push({ name, tcb: t.tcb, state: isCur ? "Running" : t.state, priority: await w32(t.tcb + off.prio), stackBase, sp, headroom: sp > stackBase ? sp - stackBase : 0, minFree: free });
  }
  out.sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
  let ticks = null; try { ticks = await n("(unsigned long)xTickCount"); } catch (e) { /* assente */ }
  return { tasks: out, ticks, current };
}

module.exports = { snapshot, num };
