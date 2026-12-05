// 交流引擎对教材答案的校验（Sadiku 5e 第 9/11/14 章手算值）
import { describe, expect, it } from "vitest";
import { cAbs, cArgDeg, parseAcSource, solveAc, solveAcSweep, type Cx } from "./ac";
import type { CircuitFile, ComponentType } from "./types";
import { simulate } from "./simulate";

function comp(id: string, type: ComponentType, value: string, nets: string[]) {
  return {
    id,
    type,
    value,
    pins: nets.map((net) => ({ net, xy: [0, 0] as [number, number] })),
    bbox: [0, 0, 1, 1] as [number, number, number, number],
    confidence: 1,
    source: "user" as const,
  };
}

function circuit(comps: ReturnType<typeof comp>[], ground = "0"): CircuitFile {
  const used = new Set<string>([ground]);
  for (const c of comps) for (const p of c.pins) used.add(p.net);
  return {
    version: 1,
    components: comps,
    nets: [...used].map((id) => ({ id, name: id === ground ? "地" : undefined, junctions: [] })),
    groundNet: ground,
    uncertain: [],
  };
}

const mag = (z: Cx | undefined) => (z ? cAbs(z) : NaN);
const ang = (z: Cx | undefined) => (z ? cArgDeg(z) : NaN);

describe("交流源语法", () => {
  it("AC 10V 60Hz 0° → 峰值/频率/相位", () => {
    expect(parseAcSource("AC 10V 60Hz 0°")).toEqual({ amp: 10, freq: 60, phaseDeg: 0 });
  });
  it("省略单位与相位、SIN 别名", () => {
    expect(parseAcSource("AC 10 1k")).toEqual({ amp: 10, freq: 1000, phaseDeg: 0 });
    expect(parseAcSource("SIN 5 50 -90")).toEqual({ amp: 5, freq: 50, phaseDeg: -90 });
  });
  it("直流写法不是交流源", () => {
    expect(parseAcSource("12V")).toBeNull();
    expect(parseAcSource("AC")).toBeNull();
    expect(parseAcSource("AC 0")).toEqual({ amp: 0, freq: 60, phaseDeg: 0 });
  });
});

describe("阻抗与分压（§9.5 / §9.7）", () => {
  it("纯电阻交流分压：10V 峰值 → 中点 5V 同相", () => {
    const c = circuit([
      comp("V1", "V", "AC 10V 60Hz 0°", ["n1", "0"]),
      comp("R1", "R", "1k", ["n1", "n2"]),
      comp("R2", "R", "1k", ["n2", "0"]),
    ]);
    const r = solveAc(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(mag(r.nodeV.get("n2"))).toBeCloseTo(5, 9);
    expect(ang(r.nodeV.get("n2"))).toBeCloseTo(0, 9);
  });

  it("RL 串联：R=3Ω、XL=4Ω → |Z|=5Ω、I=2A、φ=−53.13°", () => {
    // ωL = 4Ω：f=1kHz → L = 4/(2π·1000) = 636.62µH
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 0°", ["n1", "0"]),
      comp("R1", "R", "3", ["n1", "n2"]),
      comp("L1", "L", "636.62u", ["n2", "0"]),
    ]);
    const r = solveAc(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const i = r.elem.get("R1")!.i;
    expect(mag(i)).toBeCloseTo(2, 3);
    expect(ang(i)).toBeCloseTo(-53.13, 1);
    // 电感电压超前电流 90°
    expect(mag(r.elem.get("L1")!.v)).toBeCloseTo(8, 3);
    expect(ang(r.elem.get("L1")!.v)).toBeCloseTo(36.87, 1);
  });

  it("电容电流超前电压 90°（§9.4）", () => {
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 0°", ["n1", "0"]),
      comp("C1", "C", "100n", ["n1", "0"]),
    ]);
    const r = solveAc(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const e = r.elem.get("C1")!;
    expect(ang(e.i) - ang(e.v)).toBeCloseTo(90, 6);
  });
});

describe("交流功率（§11.4 / §11.6）", () => {
  it("RL 负载：V=10V峰值、R=6Ω、XL=8Ω → P=6W、Q=8var、S=10VA、pf=0.6", () => {
    // XL=8Ω @1kHz → L = 8/(2π·1000) = 1.2732mH
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 0°", ["n1", "0"]),
      comp("R1", "R", "6", ["n1", "n2"]),
      comp("L1", "L", "1.2732m", ["n2", "0"]),
    ]);
    const r = solveAc(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const R = r.elem.get("R1")!;
    const L = r.elem.get("L1")!;
    expect(R.p).toBeCloseTo(3, 2);   // ½·I²·R = ½·1²·6
    expect(R.q).toBeCloseTo(0, 9);
    expect(L.p).toBeCloseTo(0, 6);
    expect(L.q).toBeCloseTo(4, 2);   // ½·I²·XL
    const S = Math.hypot(R.p, L.q);
    expect(S).toBeCloseTo(5, 2);
    expect(R.p / S).toBeCloseTo(0.6, 3); // L 取 1.2732m 的舍入带来 ~1e-4 偏差
  });

  it("理想元件吸收的复功率合计 ≈ 0（功率守恒 §11.7）", () => {
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 30°", ["n1", "0"]),
      comp("R1", "R", "100", ["n1", "n2"]),
      comp("C1", "C", "1u", ["n2", "0"]),
    ]);
    const r = solveAc(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Math.abs(r.totals.p)).toBeLessThan(1e-9);
    expect(Math.abs(r.totals.q)).toBeLessThan(1e-9);
    // 电容提供无功、电阻消耗有功
    expect(r.elem.get("C1")!.q).toBeLessThan(0);
    expect(r.elem.get("R1")!.p).toBeGreaterThan(0);
  });
});

describe("扫频与 −3 dB 截止频率（§14.2 / §14.7）", () => {
  const lowpass = circuit([
    comp("V1", "V", "AC 1V 1kHz 0°", ["in", "0"]),
    comp("R1", "R", "1k", ["in", "out"]),
    comp("C1", "C", "100n", ["out", "0"]),
  ]);

  it("RC 低通：fc = 1/(2πRC) = 1591.5 Hz，交点为 −3.01 dB / −45°", () => {
    const fcTheory = 1 / (2 * Math.PI * 1e3 * 100e-9);
    const r = solveAcSweep(lowpass, { inputId: "V1", outputNet: "out", fStart: 10, fStop: 1e6, points: 200 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.fc).toBeDefined();
    expect(Math.abs(r.fc! - fcTheory) / fcTheory).toBeLessThan(0.01);
    // 在截止点手动求解，核对 −3 dB 与 −45°
    const at = solveAc(lowpass, fcTheory);
    expect(at.ok).toBe(true);
    if (!at.ok) return;
    const h = at.nodeV.get("out")!;
    expect(20 * Math.log10(cAbs(h) / 1)).toBeCloseTo(-3.0103, 2);
    expect(cArgDeg(h)).toBeCloseTo(-45, 1);
  });

  it("RC 高通：fc 相同，低频衰减、高频通过", () => {
    const hp = circuit([
      comp("V1", "V", "AC 1V 1kHz 0°", ["in", "0"]),
      comp("C1", "C", "100n", ["in", "out"]),
      comp("R1", "R", "1k", ["out", "0"]),
    ]);
    const r = solveAcSweep(hp, { inputId: "V1", outputNet: "out", fStart: 10, fStop: 1e6, points: 200 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Math.abs(r.fc! - 1 / (2 * Math.PI * 1e3 * 100e-9)) / (1 / (2 * Math.PI * 1e3 * 100e-9))).toBeLessThan(0.02);
    const low = r.points[0];
    const high = r.points[r.points.length - 1];
    expect(high.gainDb).toBeGreaterThan(-0.1);
    expect(low.gainDb).toBeLessThan(-30);
  });

  it("RLC 串联谐振：f0 = 1/(2π√(LC))，谐振时电流最大且与源同相", () => {
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 0°", ["in", "0"]),
      comp("R1", "R", "10", ["in", "n1"]),
      comp("L1", "L", "10m", ["n1", "n2"]),
      comp("C1", "C", "1u", ["n2", "0"]),
    ]);
    const f0 = 1 / (2 * Math.PI * Math.sqrt(10e-3 * 1e-6));
    const r = solveAc(c, f0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const i = r.elem.get("R1")!.i;
    expect(mag(i)).toBeCloseTo(1, 6); // V/R = 10/10，谐振时 L、C 相消
    expect(ang(i)).toBeCloseTo(0, 6);
    // 失谐（0.5 f0）电流应明显变小
    const off = solveAc(c, f0 * 0.5);
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(mag(off.elem.get("R1")!.i)).toBeLessThan(0.5);
  });

  it("扫频对输入源类型做检查", () => {
    const bad = solveAcSweep(lowpass, { inputId: "R1", outputNet: "out" });
    expect(bad.ok).toBe(false);
  });
});

describe("边界与报错", () => {
  it("含二极管时明确报不支持，而不是给错数", () => {
    const c = circuit([
      comp("V1", "V", "AC 5V 50Hz 0°", ["n1", "0"]),
      comp("D1", "D", "Is=1e-14 n=1", ["n1", "0"]),
    ]);
    const r = solveAc(c);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("非线性");
  });

  it("直流电压源在交流分析里按短路处理（§10 叠加思想）", () => {
    const c = circuit([
      comp("V1", "V", "10V", ["n1", "0"]),
      comp("R1", "R", "1k", ["n1", "0"]),
    ]);
    const r = solveAc(c, 60);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(mag(r.nodeV.get("n1"))).toBeCloseTo(0, 12);
  });

  it("交流电流源驱动电阻：节点电压 = I·R", () => {
    const c = circuit([
      comp("I1", "I", "AC 2mA 1kHz 0°", ["n1", "0"]),
      comp("R1", "R", "1k", ["n1", "0"]),
    ]);
    const r = solveAc(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(mag(r.nodeV.get("n1"))!).toBeCloseTo(2, 6); // 2mA × 1kΩ = 2V 峰值
  });
});

// ── 与 CircuitJS1 瞬态交叉验证：相量解必须和时域波形对得上 ──
// 做法：跑 3 个周期，取最后一周期对 cos/sin 做最小二乘，得到实测幅值与相位
import { solveTransient } from "./transient";

function fitLastCycle(circuit: CircuitFile, net: string, freq: number) {
  const tr = solveTransient(circuit);
  expect(tr.ok).toBe(true);
  if (!tr.ok) throw new Error("transient failed");
  const pts = tr.points;
  const last = pts.filter((p) => p.t >= tr.tstop - 1 / freq - 1e-12);
  const w = 2 * Math.PI * freq;
  let sc = 0, ss = 0, scc = 0, sss = 0, scs = 0;
  for (const p of last) {
    const c = Math.cos(w * p.t);
    const s = Math.sin(w * p.t);
    const v = p.nodeV[net] ?? 0;
    sc += v * c; ss += v * s; scc += c * c; sss += s * s; scs += c * s;
  }
  const det = scc * sss - scs * scs;
  const A = (sc * sss - ss * scs) / det;
  const B = (ss * scc - sc * scs) / det;
  return { amp: Math.hypot(A, B), phaseDeg: (Math.atan2(-B, A) * 180) / Math.PI };
}

describe("相量解 vs CircuitJS1 时域波形（交叉验证）", () => {
  it("RC 低通：实测幅值与相位和相量解一致", () => {
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 0°", ["in", "0"]),
      comp("R1", "R", "1k", ["in", "out"]),
      comp("C1", "C", "100n", ["out", "0"]),
    ]);
    const ph = solveAc(c, 1000);
    expect(ph.ok).toBe(true);
    if (!ph.ok) return;
    const wantAmp = mag(ph.nodeV.get("out"));
    const wantPh = ang(ph.nodeV.get("out"));

    const fit = fitLastCycle(c, "out", 1000);
    expect(fit.amp).toBeCloseTo(wantAmp, 1);      // 幅值误差 < 0.05
    expect(Math.abs(fit.phaseDeg - wantPh)).toBeLessThan(2); // 相位误差 < 2°
  });

  it("RL 串联：电流（用电阻电压反推）幅值与相位一致", () => {
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 0°", ["in", "0"]),
      comp("R1", "R", "3", ["in", "n2"]),
      comp("L1", "L", "636.62u", ["n2", "0"]),
    ]);
    const ph = solveAc(c, 1000);
    expect(ph.ok).toBe(true);
    if (!ph.ok) return;
    const fit = fitLastCycle(c, "n2", 1000);
    expect(fit.amp).toBeCloseTo(mag(ph.nodeV.get("n2")), 1);
    expect(Math.abs(fit.phaseDeg - ang(ph.nodeV.get("n2")))).toBeLessThan(2);
  });
});

describe("接入界面后的一致性", () => {
  it("KCL：每个节点相量电流之和 ≈ 0", () => {
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 30°", ["in", "0"]),
      comp("R1", "R", "100", ["in", "n1"]),
      comp("C1", "C", "1u", ["n1", "0"]),
      comp("R2", "R", "220", ["n1", "0"]),
    ]);
    const r = solveAc(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const row of r.kcl) expect(row.residual).toBeLessThan(1e-9);
  });

  it("simulate() 对交流电路自动走相量法，并给出峰值口径说明", () => {
    const c = circuit([
      comp("V1", "V", "AC 10V 1kHz 0°", ["in", "0"]),
      comp("R1", "R", "1k", ["in", "out"]),
      comp("C1", "C", "100n", ["out", "0"]),
    ]);
    const sim = simulate(c);
    expect(sim.used).toBe("phasor");
    expect(sim.note).toContain("峰值");
    expect(sim.result.ok).toBe(true);
    if (!sim.result.ok) return;
    const v = sim.result.nodeV.get("out")!;
    expect(v).toBeCloseTo(8.4673, 3); // 峰值：10/√(1+(ωRC)²)，不是有效值 5.99
  });

  it("交流电路含二极管时回落到 CircuitJS1 并说明原因", () => {
    const c = circuit([
      comp("V1", "V", "AC 5V 50Hz 0°", ["in", "0"]),
      comp("D1", "D", "Is=1e-14 n=1", ["in", "out"]),
      comp("R1", "R", "1k", ["out", "0"]),
    ]);
    const sim = simulate(c);
    expect(sim.used).toBe("circuitjs");
    expect(sim.note).toContain("非线性");
  });
});
