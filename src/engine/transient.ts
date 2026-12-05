/**
 * 瞬态波形：由接入的 CircuitJS1 逐帧推进时间得到（不再使用自研瞬态引擎）。
 * ---------------------------------------------------------------
 * CircuitJS1 的 runCircuit() 依赖 Date.now() 控制步数，无法确定性复现；
 * 这里照它自己的单元测试（TimeDelayRelay.test.ts）的做法，直接驱动它的
 * 牛顿内循环 + stepFinished()，用固定步长 dt 推进时间，保证同一份网表每次
 * 都得到同一条波形。
 *
 * 时间窗：默认取 5τ（τ 由 relaxation.ts 用 CircuitJS1 求等效电阻算出），
 * 欠阻尼 RLC 再把步长压到振荡周期的 1/80，避免把振荡采样丢成直线。
 */
import type { CircuitFile } from "./types";
import { buildFalstad, type FalstadBuild } from "./falstad";
import { collectNets, readingsFromNodeV, type SolveErr } from "./readings";
import { computeRelaxation } from "./relaxation";
import { parseComponentValue } from "./units";
import { acFrequencyOf } from "./ac";
import { LabeledNodeElm } from "../vendor/cjs/LabeledNodeElm";
import { SimulationManager } from "../vendor/cjs/SimulationManager";

export interface TranPoint {
  t: number;
  nodeV: Record<string, number>;
  elemV: Record<string, number>;
  elemI: Record<string, number>;
}
export interface TranOk {
  ok: true;
  points: TranPoint[];
  tstop: number;
  dt: number;
  tau?: number;
  message?: string;
}
export interface TranErr {
  ok: false;
  message: string;
}
export type TranResult = TranOk | TranErr;

function numOf(c: { type: string; value: string }): number | null {
  const p = parseComponentValue(c.type as any, c.value);
  return p.ok ? p.num : null;
}

function isBuild(x: FalstadBuild | SolveErr): x is FalstadBuild {
  return (x as { ok?: boolean }).ok !== false;
}

export function solveTransient(circuit: CircuitFile): TranResult {
  const caps = circuit.components.filter((c) => c.type === "C");
  const inds = circuit.components.filter((c) => c.type === "L");
  if (caps.length === 0 && inds.length === 0) {
    return { ok: false, message: "电路中没有电容或电感，没有瞬态过程" };
  }

  const rel = computeRelaxation(circuit);
  const tau = rel.ok && Number.isFinite(rel.tau) && rel.tau > 0 ? rel.tau : undefined;

  // 时间窗：交流电路看 3 个周期（才能看出稳态与相位差）；直流/阶跃仍用 5τ
  const acFreq = acFrequencyOf(circuit);
  let tstop: number;
  if (acFreq) {
    // 交流：至少 3 个周期；高 Q 回路（谐振、欠阻尼）要留够暂态衰减时间，
    // 否则示波器上看到的是"还在起振"，和相量读数对不上。上限 12 个周期。
    const byTau = tau ? tau * 5 : 0;
    tstop = Math.max(3 / acFreq, Math.min(byTau, 12 / acFreq));
  } else {
    tstop = tau ? tau * 5 : 1e-2;
  }
  tstop = Math.min(Math.max(tstop, 1e-9), 5);

  let dt = tstop / 600;
  if (caps.length === 1 && inds.length === 1) {
    const L = numOf(inds[0]);
    const C = numOf(caps[0]);
    if (L && L > 0 && C && C > 0) {
      const w0 = 1 / Math.sqrt(L * C);
      dt = Math.min(dt, (2 * Math.PI) / w0 / 80);
    }
  }
  if (tau) dt = Math.min(dt, tau / 50);
  const targetSteps = acFreq ? 900 : 600;
  const steps = Math.min(4000, Math.max(16, Math.ceil(tstop / (tstop / targetSteps))));
  dt = tstop / steps;

  const built = buildFalstad(circuit, { includeReactive: true });
  if (!isBuild(built)) {
    return { ok: false, message: built.message };
  }
  const { elms, built: map, sim } = built;

  try {
    sim.maxTimeStep = dt;
    sim.minTimeStep = dt / 1024;
    sim.adjustTimeStep = false;
    sim.resetTime();
    for (const e of elms) e.reset();
    sim.analyzeCircuit();
    sim.preStampCircuit(false);
    sim.stampCircuit();
  } catch (err: any) {
    return { ok: false, message: `瞬态初始化失败：${String(err?.message ?? err)}` };
  }

  const nets = collectNets(circuit);
  const groundNet = circuit.groundNet ?? circuit.nets[0]?.id ?? nets[0];

  const readOnce = (): TranPoint => {
    const nodeVMap = new Map<string, number>();
    for (const id of nets) nodeVMap.set(id, 0);
    nodeVMap.set(groundNet, 0);
    for (const e of elms) {
      if (e instanceof LabeledNodeElm) {
        const v = e.nodes?.[0]?.v;
        if (typeof v === "number" && Number.isFinite(v)) {
          nodeVMap.set(String(e.text).slice(1), v);
        }
      }
    }
    const branch = new Map<string, number>();
    const elemI: Record<string, number> = {};
    for (const [id, rec] of map) {
      const c = circuit.components.find((x) => x.id === id);
      if (!c) continue;
      const cur = (rec.e as any).current;
      if ((c.type === "L" || c.type === "C") && typeof cur === "number" && Number.isFinite(cur)) {
        elemI[id] = cur;
        branch.set(id, c.type === "L" ? -cur : 0);
      } else if (c.type === "V") {
        branch.set(id, -Number((rec.e as any).getCurrentIntoNode?.(0) ?? 0));
      } else if (c.type === "OPAMP") {
        branch.set(id, -Number((rec.e as any).getCurrentIntoNode?.(2) ?? 0));
      }
    }
    const rd = readingsFromNodeV(circuit, nodeVMap, branch);
    const nodeV: Record<string, number> = {};
    const elemV: Record<string, number> = {};
    if (!("ok" in rd)) {
      for (const [k, v] of nodeVMap) nodeV[k] = v;
      for (const [id, r] of rd.elem) {
        elemV[id] = r.v;
        if (elemI[id] === undefined) elemI[id] = r.i;
      }
    } else {
      for (const [k, v] of nodeVMap) nodeV[k] = v;
    }
    return { t: sim.t, nodeV, elemV, elemI };
  };

  // 交流电流源：CircuitJS 的 CurrentElm 没有波形，只能每步改写 currentValue
  const acCurrents = built.acCurrents ?? new Map();
  const updateAcCurrents = (t: number) => {
    for (const s of acCurrents.values()) {
      const v = s.amp * Math.cos(2 * Math.PI * s.freq * t + s.phaseRad);
      s.elm.currentValue = -v; // 与直流同一极性约定：pin1→pin2 为正
      s.elm.current = s.elm.currentValue;
    }
  };

  const points: TranPoint[] = [readOnce()];

  try {
    for (let s = 0; s < steps; s++) {
      if (acCurrents.size > 0) updateAcCurrents(sim.t);
      for (const e of elms) e.startIteration();
      let subiter = 0;
      for (; subiter < 500; subiter++) {
        sim.converged = true;
        for (const m of sim.matrices ?? []) {
          for (let i = 0; i < m.size; i++) m.rightSide[i] = m.origRightSide[i];
          if (m.nonLinear) {
            for (let i = 0; i < m.size; i++) {
              const row = m.origMatrix[i];
              for (let j = 0; j < m.size; j++) m.matrix[i][j] = row[j];
            }
          }
        }
        for (const e of elms) e.doStep();
        for (const m of sim.matrices ?? []) {
          if (m.nonLinear) {
            if (sim.converged && subiter > 0) continue;
            if (!(SimulationManager as any).lu_factor(m.matrix, m.size, m.permute, m)) {
              throw new Error("矩阵奇异（检查浮空节点 / 电压源回路）");
            }
          }
          (SimulationManager as any).lu_solve(m.matrix, m.size, m.permute, m.rightSide, m);
          sim.applySolvedRightSide(m);
        }
        if (!sim.circuitNonLinear) break;
        if (sim.converged && subiter > 0) break;
      }
      if (subiter >= 500) throw new Error(`第 ${s + 1} 步未收敛`);
      sim.t += sim.timeStep;
      for (const e of elms) e.stepFinished();
      points.push(readOnce());
    }
  } catch (err: any) {
    return { ok: false, message: `瞬态推进失败：${String(err?.message ?? err)}` };
  }

  return { ok: true, points, tstop, dt, tau };
}
