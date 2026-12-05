/**
 * 接入内核（CircuitJS1 / Falstad）的验收测试。
 * 自研 MNA 引擎已删除，因此这里不再做「两条内核互相对照」，而是：
 *   1) 样本电路都能被 CircuitJS1 求出合理读数（KCL 收敛、器件工作点正确）；
 *   2) 弛豫时间 τ 与教科书公式一致；
 *   3) 瞬态波形由 CircuitJS1 逐帧推进得到，且与一阶响应 e^(−t/τ) 吻合。
 */
import { describe, it, expect } from "vitest";
import { SAMPLES } from "./samples";
import { solveFalstad } from "./falstad";
import { simulate } from "./simulate";
import { computeRelaxation } from "./relaxation";
import { solveTransient } from "./transient";
import type { CircuitFile } from "./types";

function comp(id: string, type: any, value: string, pins: string[]) {
  return {
    id, type, value,
    pins: pins.map((net) => ({ net, xy: [0, 0] as [number, number] })),
    bbox: [0, 0, 0, 0] as [number, number, number, number],
    confidence: 1, source: "user" as const,
  };
}

function circuitOf(components: any[], groundNet: string): CircuitFile {
  const used = new Set<string>([groundNet]);
  for (const c of components) for (const p of c.pins) used.add(p.net);
  return {
    version: 1,
    components,
    nets: [...used].map((id) => ({ id, name: id === groundNet ? "地" : undefined, junctions: [] })),
    groundNet,
    uncertain: [],
  };
}

describe("CircuitJS1 引擎（Falstad）· 直流工作点", () => {
  for (const s of SAMPLES) {
    it(`${s.name}：可求解`, () => {
      const r = solveFalstad(s.circuit);
      expect(r.ok, s.name).toBe(true);
    });
  }

  it("KCL 残差在自己收敛后应远小于 1 µA", () => {
    for (const s of SAMPLES) {
      const r = solveFalstad(s.circuit);
      expect(r.ok, s.name).toBe(true);
      if (!r.ok) continue;
      const hasOpamp = s.circuit.components.some((c) => c.type === "OPAMP");
      for (const row of r.kcl) {
        if (hasOpamp && row.net === s.circuit.groundNet) continue;
        expect(Math.abs(row.residual), `${s.name} 节点 ${row.net}`).toBeLessThan(1e-6);
      }
    }
  });

  it("分压样本读数与手算一致（12V 对半分）", () => {
    const r = solveFalstad(SAMPLES[0].circuit);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.nodeV.get("n2")!).toBeCloseTo(6, 6);
  });

  it("电容直流开路、电感直流短路", () => {
    const c = circuitOf(
      [comp("V1", "V", "5V", ["n1", "0"]), comp("R1", "R", "1k", ["n1", "n2"]), comp("C1", "C", "1u", ["n2", "0"])],
      "0",
    );
    const b = solveFalstad(c);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.nodeV.get("n2")!).toBeCloseTo(5, 9);
    expect(b.elem.get("C1")!.i).toBe(0);

    const l = circuitOf(
      [comp("V1", "V", "5V", ["n1", "0"]), comp("R1", "R", "1k", ["n1", "n2"]), comp("L1", "L", "1m", ["n2", "0"])],
      "0",
    );
    const rl = solveFalstad(l);
    expect(rl.ok).toBe(true);
    if (!rl.ok) return;
    expect(rl.nodeV.get("n2")!).toBeCloseTo(0, 6);
    expect(rl.elem.get("R1")!.i).toBeCloseTo(5e-3, 6);
  });

  it("器件工作点：二极管给 Vd/Id，三极管给 Vbe/Vce/Ic/Ib/β", () => {
    const d = solveFalstad(SAMPLES[6].circuit);
    const q = solveFalstad(SAMPLES[8].circuit);
    expect(d.ok && q.ok).toBe(true);
    if (!d.ok || !q.ok) return;
    const rd = d.devices.get("D1")!;
    expect(rd.kind).toBe("D");
    expect(rd.region).toBe("正向导通");
    expect(rd.nums.id).toBeGreaterThan(1e-3);
    const rq = q.devices.get("Q1")!;
    expect(rq.kind).toBe("NPN");
    expect(rq.region).toBe("放大区");
    expect(rq.nums.beta).toBeCloseTo(100, 0);
  });

  it("受控源不在适配层支持范围 → 直接返回 config 错误，且没有回退路径", () => {
    const c = circuitOf(
      [
        comp("V1", "V", "1V", ["n1", "0"]),
        comp("E1", "E", "gain=2", ["n2", "0", "n1", "0"]),
        comp("R1", "R", "1k", ["n2", "0"]),
      ],
      "0",
    );
    const direct = solveFalstad(c);
    expect(direct.ok).toBe(false);
    if (direct.ok) return;
    expect(direct.kind).toBe("config");
    expect(direct.targets).toEqual(["E1"]);

    const sim = simulate(c);
    expect(sim.used).toBe("circuitjs");
    expect(sim.result.ok).toBe(false);
  });

  it("调度器只走 CircuitJS1 并标注内核", () => {
    const sim = simulate(SAMPLES[0].circuit);
    expect(sim.used).toBe("circuitjs");
    expect(sim.result.ok).toBe(true);
    if (sim.result.ok) expect(sim.result.engine).toBe("circuitjs");
  });
});

describe("弛豫时间 τ（RC / RL / RLC）", () => {
  it("RC：τ = R·C = 1 ms", () => {
    const r = computeRelaxation(SAMPLES[4].circuit);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kind).toBe("RC");
    expect(r.tau).toBeCloseTo(1e-3, 6);
  });

  it("RL：τ = L/R = 10 µs", () => {
    const r = computeRelaxation(SAMPLES[11].circuit);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kind).toBe("RL");
    expect(r.tau).toBeCloseTo(1e-5, 9);
  });

  it("RLC 串联：τ = 2L/R = 0.2 ms", () => {
    const r = computeRelaxation(SAMPLES[12].circuit);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kind).toBe("RLC");
    expect(r.tau).toBeCloseTo(2e-4, 9);
  });

  it("RLC 并联：τ = 2RC = 0.4 ms", () => {
    const r = computeRelaxation(SAMPLES[13].circuit);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kind).toBe("RLC");
    expect(r.tau).toBeCloseTo(4e-4, 9);
  });

  it("纯电阻电路没有弛豫时间", () => {
    const r = computeRelaxation(SAMPLES[0].circuit);
    expect(r.ok).toBe(false);
  });
});

describe("瞬态波形（CircuitJS1 逐帧推进）", () => {
  it("RC 充电：t=τ 时 u_C ≈ 0.632·E", () => {
    const tr = solveTransient(SAMPLES[4].circuit);
    expect(tr.ok).toBe(true);
    if (!tr.ok) return;
    expect(tr.tau).toBeCloseTo(1e-3, 6);
    let nearest = tr.points[0];
    for (const p of tr.points) if (Math.abs(p.t - 1e-3) < Math.abs(nearest.t - 1e-3)) nearest = p;
    expect(nearest.elemV["C1"]!).toBeGreaterThan(0.6);
    expect(nearest.elemV["C1"]!).toBeLessThan(0.67);
    expect(tr.points[tr.points.length - 1].elemV["C1"]!).toBeGreaterThan(0.99);
  });

  it("RL 充电：t=τ 时 i_L ≈ 0.632·E/R", () => {
    const tr = solveTransient(SAMPLES[11].circuit);
    expect(tr.ok, tr.ok ? "" : tr.message).toBe(true);
    if (!tr.ok) return;
    let nearest = tr.points[0];
    for (const p of tr.points) if (Math.abs(p.t - 1e-5) < Math.abs(nearest.t - 1e-5)) nearest = p;
    expect(nearest.elemI["L1"]!).toBeGreaterThan(0.6 * 5e-3);
    expect(nearest.elemI["L1"]!).toBeLessThan(0.67 * 5e-3);
  });

  it("RLC 串联欠阻尼：可以跑出完整波形", () => {
    const tr = solveTransient(SAMPLES[12].circuit);
    expect(tr.ok).toBe(true);
    if (!tr.ok) return;
    expect(tr.points.length).toBeGreaterThan(50);
    expect(tr.tstop).toBeGreaterThan(0);
  });
});
