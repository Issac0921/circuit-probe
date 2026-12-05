/**
 * 弛豫时间 τ（RC / RL / RLC）
 * ---------------------------------------------------------------
 * 全部基于接入的 CircuitJS1 求「储能元件看出去的戴维南电阻 R_eq」，
 * 再用教科书公式给出弛豫（衰减）时间常数，不依赖已删除的自研求解器。
 *
 *   RC（单电容）      τ = R_eq·C
 *   RL（单电感）      τ = L / R_eq
 *   RLC 串联回路      α = R_eq/(2L)   → τ = 2L / R_eq
 *   RLC 并联回路      α = 1/(2R_eq·C) → τ = 2·R_eq·C
 *
 * 其中 R_eq 的求法：把独立源置零、移除/短路指定的储能元件，
 * 在目标两端注入 1 A 测试电流，用 CircuitJS1 求电压差。
 */
import type { CircuitFile, CircuitComponent } from "./types";
import { parseComponentValue, formatSI } from "./units";
import { equivalentResistanceViaFalstad } from "./falstad";

export type RelaxKind = "RC" | "RL" | "RLC";

export interface RelaxOk {
  ok: true;
  kind: RelaxKind;
  tau: number;
  formula: string;
  req: number;
  detail: Array<[string, string]>;
  assumption?: string;
  warn?: string;
}
export interface RelaxErr {
  ok: false;
  reason: string;
}
export type RelaxResult = RelaxOk | RelaxErr;

function valueOf(c: CircuitComponent): number | null {
  const p = parseComponentValue(c.type, c.value);
  return p.ok ? p.num : null;
}

function sharedNets(a: CircuitComponent, b: CircuitComponent): number {
  const sa = new Set(a.pins.map((p) => p.net));
  const sb = new Set(b.pins.map((p) => p.net));
  let n = 0;
  for (const x of sa) if (sb.has(x)) n++;
  return n;
}

/** 计算 RC / RL / RLC 电路的弛豫时间 τ。任何异常都收敛成 RelaxErr，绝不让右栏崩掉。 */
export function computeRelaxation(circuit: CircuitFile): RelaxResult {
  try {
    return computeRelaxationInner(circuit);
  } catch (e: any) {
    return { ok: false, reason: `τ 计算异常：${String(e?.message ?? e)}` };
  }
}

function computeRelaxationInner(circuit: CircuitFile): RelaxResult {
  const caps = circuit.components.filter((c) => c.type === "C");
  const inds = circuit.components.filter((c) => c.type === "L");

  if (caps.length === 0 && inds.length === 0) {
    return { ok: false, reason: "电路中没有电容或电感，不存在弛豫过程" };
  }
  if (caps.length > 1 || inds.length > 1) {
    return {
      ok: false,
      reason: `当前只有 ${caps.length} 个电容、${inds.length} 个电感：暂只支持单电容(RC)、单电感(RL)与单 L 单 C(RLC)`,
    };
  }

  // ---------- 一阶：RC ----------
  if (caps.length === 1 && inds.length === 0) {
    const c = caps[0];
    const C = valueOf(c);
    if (C === null) return { ok: false, reason: `${c.id} 的电容值无法解析` };
    const r = equivalentResistanceViaFalstad(circuit, c.pins[0].net, c.pins[1].net, {
      excludeId: c.id,
    });
    if (!r.ok) return { ok: false, reason: `求 R_eq 失败：${r.message}` };
    if (!Number.isFinite(r.value) || r.value > 1e12) {
      return { ok: false, reason: "电容两端是浮空的开路，R_eq 无穷大（请检查是否有直流通路）" };
    }
    const tau = r.value * C;
    return {
      ok: true,
      kind: "RC",
      tau,
      formula: "τ = R_eq · C",
      req: r.value,
      detail: [
        ["等效电阻 R_eq", formatSI(r.value, "Ω")],
        ["电容 C", formatSI(C, "F")],
        ["时间常数 τ", formatSI(tau, "s")],
      ],
      warn: r.value < 1e-6 ? "R_eq 接近 0（电容被理想源直接短接），τ≈0" : undefined,
    };
  }

  // ---------- 一阶：RL ----------
  if (inds.length === 1 && caps.length === 0) {
    const l = inds[0];
    const L = valueOf(l);
    if (L === null) return { ok: false, reason: `${l.id} 的电感值无法解析` };
    const r = equivalentResistanceViaFalstad(circuit, l.pins[0].net, l.pins[1].net, {
      excludeId: l.id,
    });
    if (!r.ok) return { ok: false, reason: `求 R_eq 失败：${r.message}` };
    if (!Number.isFinite(r.value) || r.value > 1e12) {
      return { ok: false, reason: "电感两端是浮空的开路，R_eq 无穷大（请检查是否有直流通路）" };
    }
    if (r.value < 1e-9) {
      return { ok: false, reason: "R_eq 接近 0，理想电感被理想电压源直接短接，τ 发散" };
    }
    const tau = L / r.value;
    return {
      ok: true,
      kind: "RL",
      tau,
      formula: "τ = L / R_eq",
      req: r.value,
      detail: [
        ["等效电阻 R_eq", formatSI(r.value, "Ω")],
        ["电感 L", formatSI(L, "H")],
        ["时间常数 τ", formatSI(tau, "s")],
      ],
    };
  }

  // ---------- 二阶：RLC ----------
  const l = inds[0];
  const c = caps[0];
  const L = valueOf(l);
  const C = valueOf(c);
  if (L === null || C === null) return { ok: false, reason: "L 或 C 的数值无法解析" };
  const shared = sharedNets(l, c);
  const omega0 = 1 / Math.sqrt(L * C);

  if (shared === 2) {
    // L 与 C 并联（同一对节点）→ 阻尼电阻 R_eq 与谐振回路并联
    const r = equivalentResistanceViaFalstad(circuit, c.pins[0].net, c.pins[1].net, {
      excludeId: c.id,
      openIds: new Set([l.id]),
    });
    if (!r.ok) return { ok: false, reason: `求 R_eq 失败：${r.message}` };
    if (!Number.isFinite(r.value) || r.value > 1e12) {
      return { ok: false, reason: "并联回路没有直流通路，R_eq 无穷大（理想无阻尼 LC，τ→∞）" };
    }
    const alpha = r.value === 0 ? Infinity : 1 / (2 * r.value * C);
    const tau = alpha === Infinity ? 0 : 1 / alpha;
    const zeta = (1 / (2 * r.value)) * Math.sqrt(L / C);
    return {
      ok: true,
      kind: "RLC",
      tau,
      formula: "τ = 2·R_eq·C",
      req: r.value,
      detail: [
        ["连接方式", "L ∥ C（并联谐振）"],
        ["等效电阻 R_eq", formatSI(r.value, "Ω")],
        ["谐振角频率 ω₀ = 1/√(LC)", `${formatSI(omega0, "rad/s")}（f₀≈${formatSI(omega0 / (2 * Math.PI), "Hz")}）`],
        ["阻尼比 ζ", zeta.toFixed(4)],
        ["衰减系数 α", formatSI(alpha, "1/s")],
        ["弛豫时间 τ = 1/α", formatSI(tau, "s")],
      ],
      assumption: "按「阻尼电阻与 L、C 并联」的并联 RLC 模型计算；若电阻串在谐振回路里，结果会不同。",
      warn: zeta < 1 ? "ζ<1 欠阻尼：响应会振荡，τ 是包络衰减时间常数" : undefined,
    };
  }

  if (shared === 1) {
    // L 与 C 串联在同一回路 → R_eq 是回路总电阻
    const r = equivalentResistanceViaFalstad(circuit, l.pins[0].net, l.pins[1].net, {
      excludeId: l.id,
      shortIds: new Set([c.id]),
    });
    if (!r.ok) return { ok: false, reason: `求 R_eq 失败：${r.message}` };
    if (!Number.isFinite(r.value) || r.value > 1e12) {
      return { ok: false, reason: "串联回路没有直流通路，R_eq 无穷大" };
    }
    if (r.value < 1e-9) {
      return { ok: false, reason: "R_eq 接近 0（理想无阻尼串联回路），τ 发散" };
    }
    const alpha = r.value / (2 * L);
    const tau = 1 / alpha;
    const zeta = (r.value / 2) * Math.sqrt(C / L);
    return {
      ok: true,
      kind: "RLC",
      tau,
      formula: "τ = 2L / R_eq",
      req: r.value,
      detail: [
        ["连接方式", "L 与 C 串联回路"],
        ["回路等效电阻 R_eq", formatSI(r.value, "Ω")],
        ["谐振角频率 ω₀ = 1/√(LC)", `${formatSI(omega0, "rad/s")}（f₀≈${formatSI(omega0 / (2 * Math.PI), "Hz")}）`],
        ["阻尼比 ζ", zeta.toFixed(4)],
        ["衰减系数 α", formatSI(alpha, "1/s")],
        ["弛豫时间 τ = 1/α", formatSI(tau, "s")],
      ],
      assumption: "按「R、L、C 串联成单一回路」的串联 RLC 模型计算。",
      warn: zeta < 1 ? "ζ<1 欠阻尼：响应会振荡，τ 是包络衰减时间常数" : undefined,
    };
  }

  return {
    ok: false,
    reason: "L 与 C 既不在同一对节点上并联，也不共用同一个节点构成串联回路，暂不支持该拓扑",
  };
}
