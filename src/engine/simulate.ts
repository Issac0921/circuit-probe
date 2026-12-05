/**
 * 仿真内核调度
 * ---------------------------------------------------------------
 * 两条路径，按电路自动选择，界面上不用切内核：
 *   1) 含交流源（AC 10V 1kHz 0°）→ 相量法（ac.ts 的复数节点法），输出峰值与相位；
 *   2) 其余 → CircuitJS1（Falstad）直流工作点。
 * 相量法对含二极管/三极管的电路不成立（需先定工作点再做小信号线性化），
 * 此时回落到 CircuitJS1 的直流路径并明确说明，绝不静默给错数。
 */
import { solveFalstad } from "./falstad";
import { acToOutcome, hasAcSource, solveAc, type AcOk } from "./ac";
import type { SolveOutcome } from "./readings";
import type { CircuitFile } from "./types";

export type EngineId = "circuitjs" | "phasor";

export const ENGINE_LABEL: Record<EngineId, string> = {
  circuitjs: "CircuitJS1（Falstad）",
  phasor: "相量法（复数节点）",
};

export interface SimResult {
  result: SolveOutcome;
  used: EngineId;
  ac?: AcOk;
  note?: string;
}

export function simulate(circuit: CircuitFile): SimResult {
  // 交流电路优先走相量法：CircuitJS1 给不了相位与阻抗
  if (hasAcSource(circuit)) {
    const ac = solveAc(circuit);
    if (ac.ok) {
      return {
        result: acToOutcome(ac) as unknown as SolveOutcome,
        used: "phasor",
        ac,
        note: `交流稳态 f = ${ac.freq} Hz：电压/电流均为峰值，相位见右栏「交流分析」`,
      };
    }
    let r: SolveOutcome;
    try {
      r = solveFalstad(circuit);
    } catch (err: any) {
      r = { ok: false, kind: "converge", message: String(err?.message ?? err), targets: [] };
    }
    return {
      result: r,
      used: "circuitjs",
      note: `${ac.message}；此处读数按直流口径（交流源视为短路/开路），波形请看示波器瞬态`,
    };
  }

  let r: SolveOutcome;
  try {
    r = solveFalstad(circuit);
  } catch (err: any) {
    r = { ok: false, kind: "converge", message: String(err?.message ?? err), targets: [] };
  }
  return { result: r, used: "circuitjs" };
}

/** 便捷入口：只要解。内部按电路自动选相量法或 CircuitJS1。 */
export function solveDC(circuit: CircuitFile): SolveOutcome {
  return simulate(circuit).result;
}
