// DC 参数扫描引擎（遵循 v5 接口契约，基于 CircuitJS1 求解器扫描参数曲线）
import type { CircuitFile } from "./types";
import { solveDC } from "./simulate";
import { formatEditableValue, UNIT_OF_TYPE } from "./units";
import { isNonlinear } from "./nonlinear";

export interface SweepPoint {
  x: number;
  y: number;
}

export function solveDcSweep(
  circuit: CircuitFile,
  opts: { compId: string; from: number; to: number; steps?: number; probeNet: string },
): { ok: true; points: SweepPoint[]; xUnit: string; yUnit: string } | { ok: false; message: string } {
  const target = circuit.components.find((c) => c.id === opts.compId);
  if (!target) return { ok: false, message: `未找到元件 ${opts.compId}` };
  if (isNonlinear(target.type) || target.type === "OPAMP") {
    return { ok: false, message: `${target.id} 暂不支持标量 DC 扫描` };
  }
  const steps = Math.max(8, Math.min(80, opts.steps ?? 36));
  const points: SweepPoint[] = [];

  for (let i = 0; i <= steps; i++) {
    const x = opts.from + ((opts.to - opts.from) * i) / steps;
    if ((target.type === "R" || target.type === "C" || target.type === "L") && Math.abs(x) < 1e-12) {
      continue;
    }
    const mutated: CircuitFile = {
      ...circuit,
      components: circuit.components.map((c) =>
        c.id === opts.compId ? { ...c, value: formatEditableValue(x, c.type) } : c,
      ),
    };
    const res = solveDC(mutated);
    if (!res.ok) continue;
    const y = res.nodeV.get(opts.probeNet);
    if (y !== undefined && Number.isFinite(y)) {
      points.push({ x, y });
    }
  }

  if (points.length < 2) {
    return { ok: false, message: "扫描区间内有效求解点不足" };
  }
  return {
    ok: true,
    points,
    xUnit: UNIT_OF_TYPE[target.type] ?? "",
    yUnit: "V",
  };
}
