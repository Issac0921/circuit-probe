// 任意两节点端口戴维南等效（遵循 v5 接口契约，直接复用 CircuitJS1 仿真内核）
import type { CircuitFile } from "./types";
import { solveDC } from "./simulate";
import { equivalentResistanceViaFalstad } from "./falstad";

export function computeThevenin(
  circuit: CircuitFile,
  netA: string,
  netB: string,
): { ok: true; uoc: number; req: number } | { ok: false; message: string } {
  if (!netA || !netB) return { ok: false, message: "请选择两个有效节点" };
  if (netA === netB) return { ok: true, uoc: 0, req: 0 };

  const dc = solveDC(circuit);
  if (!dc.ok) return { ok: false, message: `无法求开路电压：${dc.message}` };
  const va = dc.nodeV.get(netA);
  const vb = dc.nodeV.get(netB);
  if (va === undefined || vb === undefined) {
    return { ok: false, message: "所选节点不在当前电路中" };
  }

  const reqRes = equivalentResistanceViaFalstad(circuit, netA, netB);
  if (!reqRes.ok) {
    return { ok: false, message: `无法求等效电阻：${reqRes.message}` };
  }
  return { ok: true, uoc: va - vb, req: reqRes.value };
}
