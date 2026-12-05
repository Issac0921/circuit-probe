// 非线性器件（二极管 / 三极管）求解测试
// 参考值由同一 Ebers-Moll / Shockley 模型用 scipy 求根得到（Vt=25.852 mV），
// 与求解器比对应到 1e-3 相对误差以内；另测校验器、参数解析与不收敛/过流提示。
import { describe, it, expect } from "vitest";
import { solveDC } from "./simulate";
import { fmtEng } from "./readings";
import { parseDeviceParams, diodeEval, VT } from "./nonlinear";
import { validateCircuit } from "./validate";
import type { CircuitFile, CircuitComponent, ComponentType } from "./types";

function comp(id: string, type: ComponentType, value: string, nets: string[]): CircuitComponent {
  return {
    id, type, value,
    pins: nets.map((net) => ({ net, xy: [0, 0] as [number, number] })),
    bbox: [0, 0, 0, 0], confidence: 1, source: "user",
  };
}

function circuit(components: CircuitComponent[], ground = "0"): CircuitFile {
  const set = new Set<string>([ground]);
  for (const c of components) for (const p of c.pins) set.add(p.net);
  return {
    version: 1, components,
    nets: [...set].map((id) => ({ id, junctions: [] as Array<[number, number]> })),
    groundNet: ground, uncertain: [],
  };
}

const G = "0";
const relErr = (a: number, b: number) => Math.abs(a - b) / Math.abs(b || 1);

describe("器件参数解析", () => {
  it("默认参数", () => {
    const p = parseDeviceParams("D", "");
    expect("error" in p).toBe(false);
    if ("error" in p) return;
    expect(p.Is).toBe(1e-14);
    expect(p.n).toBe(1);
    expect(p.defaults).toBe(true);
  });

  it("Is / n / beta 写法", () => {
    const d = parseDeviceParams("D", "Is=1e-20 n=2");
    expect("error" in d).toBe(false);
    if (!("error" in d)) {
      expect(d.Is).toBe(1e-20);
      expect(d.n).toBe(2);
      expect(d.defaults).toBe(false);
    }
    const q = parseDeviceParams("NPN", "Is=1e-14 beta=150");
    if (!("error" in q)) {
      expect(q.beta).toBe(150);
      expect(q.br).toBe(1);
    } else throw new Error(q.error);
  });

  it("型号名、未知 key、越界值一律报错（不猜）", () => {
    expect("error" in parseDeviceParams("D", "1N4148")).toBe(true);
    expect("error" in parseDeviceParams("D", "alpha=2")).toBe(true);
    expect("error" in parseDeviceParams("D", "beta=100")).toBe(true);
    expect("error" in parseDeviceParams("NPN", "n=9")).toBe(true);
    expect("error" in parseDeviceParams("D", "Is=0")).toBe(true);
  });

  it("二极管指数模型自洽（I 与 g 差分一致）", () => {
    const p = parseDeviceParams("D", "Is=1e-14 n=1");
    if ("error" in p) throw new Error(p.error);
    const v = 0.65;
    const { i, g } = diodeEval(p, v);
    const h = 1e-7;
    const num = (diodeEval(p, v + h).i - diodeEval(p, v - h).i) / (2 * h);
    expect(relErr(g, num)).toBeLessThan(1e-4);
    expect(i).toBeGreaterThan(0);
  });
});

describe("二极管", () => {
  it("① 5V 经 1k 限流：Vd=0.69254 V，Id=4.30746 mA", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["n1", G]),
      comp("R1", "R", "1k", ["n1", "n2"]),
      comp("D1", "D", "Is=1e-14 n=1", ["n2", G]),
    ]);
    const r = solveDC(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(relErr(r.nodeV.get("n2")!, 0.6925436)).toBeLessThan(1e-3);
    expect(relErr(r.elem.get("D1")!.i, 0.004307456)).toBeLessThan(1e-3);
    const d = r.devices.get("D1")!;
    expect(d.region).toBe("正向导通");
    expect(r.iterations).toBeGreaterThan(0);
  });

  it("② LED（n=2, Is=1e-20）串 220Ω：2.15622 V / 12.9263 mA", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["n1", G]),
      comp("R1", "R", "220", ["n1", "n2"]),
      comp("D1", "D", "Is=1e-20 n=2", ["n2", G]),
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    expect(relErr(r.nodeV.get("n2")!, 2.1562226)).toBeLessThan(1e-3);
    expect(relErr(r.elem.get("D1")!.i, 0.012926261)).toBeLessThan(1e-3);
  });

  it("③ 半波整流（直流输入）：6 − 0.69791 = 5.30209 V", () => {
    const c = circuit([
      comp("V1", "V", "6V", ["n1", G]),
      comp("D1", "D", "Is=1e-14 n=1", ["n1", "n2"]),
      comp("RL", "R", "1k", ["n2", G]),
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    expect(relErr(r.nodeV.get("n2")!, 5.3020855)).toBeLessThan(1e-3);
    expect(relErr(r.elem.get("D1")!.v, 0.6979145)).toBeLessThan(1e-3);
  });

  it("④ 反向偏置：只有 μA 级以下的反向饱和电流", () => {
    const c = circuit([
      comp("V1", "V", "-5V", ["n1", G]),
      comp("R1", "R", "1k", ["n1", "n2"]),
      comp("D1", "D", "", ["n2", G]), // 空参数 → 默认 Is=1e-14
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    expect(Math.abs(r.elem.get("D1")!.i)).toBeLessThan(1e-12);
    expect(r.devices.get("D1")!.region).toBe("截止（反偏）");
  });

  it("⑤ 理想电压源正向直接并在二极管两端：校验器拦下并建议串限流电阻", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["n1", G]),
      comp("D1", "D", "Is=1e-14 n=1", ["n1", G]),
    ]);
    // MNA 已移除：改由确定性校验器在进仿真前拦下（CircuitJS1 仍会硬算出巨大电流）
    const issues = validateCircuit(c);
    const hit = issues.find((i) => i.target === "D1" && i.message.includes("限流电阻"));
    expect(hit).toBeTruthy();
    const r = solveDC(c);
    if (r.ok) {
      expect(r.devices.get("D1")!.region).toContain("过流");
    }
  });

  it("⑤b 反向并在电压源两端：正常求解（反向饱和电流可忽略）", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["n1", G]),
      comp("D1", "D", "Is=1e-14 n=1", [G, "n1"]),
    ]);
    const r = solveDC(c);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Math.abs(r.elem.get("D1")!.i)).toBeLessThan(1e-12);
  });
});

describe("三极管（Ebers-Moll）", () => {
  it("⑥ NPN 共射偏置（12V, Rb=470k, Rc=3.9k, β=100）：放大区", () => {
    const c = circuit([
      comp("V1", "V", "12V", ["ncc", G]),
      comp("Rb", "R", "470k", ["ncc", "nb"]),
      comp("Rc", "R", "3.9k", ["ncc", "nc"]),
      comp("Q1", "NPN", "Is=1e-14 beta=100", ["nb", "nc", G]),
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    const q = r.devices.get("Q1")!;
    expect(q.region).toBe("放大区");
    expect(relErr(q.nums.vbe, 0.6775205)).toBeLessThan(2e-3);
    expect(relErr(q.nums.vce, 2.604751)).toBeLessThan(2e-3);
    expect(relErr(q.nums.ic, 0.0024090382)).toBeLessThan(2e-3);
    expect(relErr(q.nums.ib, 2.4090382e-5)).toBeLessThan(2e-3);
    expect(Math.abs(q.nums.beta - 100)).toBeLessThan(0.5);
  });

  it("⑦ NPN 深度饱和（5V, Rb=10k, Rc=1k）：Vce≈0.07 V，饱和区", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["ncc", G]),
      comp("Rb", "R", "10k", ["ncc", "nb"]),
      comp("Rc", "R", "1k", ["ncc", "nc"]),
      comp("Q1", "NPN", "Is=1e-14 beta=100", ["nb", "nc", G]),
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    const q = r.devices.get("Q1")!;
    expect(q.region).toBe("饱和区");
    expect(relErr(q.nums.vce, 0.0703622)).toBeLessThan(2e-2);
    expect(relErr(q.nums.ic, 0.004929638)).toBeLessThan(2e-2);
  });

  it("⑧ NPN 基极接地：截止区，Ic ≈ 0", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["ncc", G]),
      comp("Rc", "R", "1k", ["ncc", "nc"]),
      comp("Q1", "NPN", "", ["nb", "nc", G]), // 基极直接接地
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    const q = r.devices.get("Q1")!;
    expect(q.region).toBe("截止区");
    expect(Math.abs(q.nums.ic)).toBeLessThan(1e-9);
    expect(relErr(r.nodeV.get("nc")!, 5)).toBeLessThan(1e-6);
  });

  it("⑨ PNP（Vcc=5V, Rb=47k 到地, Rc=220Ω）：放大区，Veb=0.71195 V", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["ncc", G]),
      comp("Q1", "PNP", "Is=1e-14 beta=100", ["nb", "nc", "ncc"]),
      comp("Rb", "R", "47k", ["nb", G]),
      comp("Rc", "R", "220", ["nc", G]),
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    const q = r.devices.get("Q1")!;
    expect(q.region).toBe("放大区");
    expect(relErr(q.nums.vbe, 0.7119458)).toBeLessThan(2e-3);
    expect(relErr(Math.abs(q.nums.ic), 0.0091235196)).toBeLessThan(2e-3);
    // Ic 为负：电流从集电极流出器件
    expect(q.nums.ic).toBeLessThan(0);
  });

  it("⑩ 非线性电路的 KCL 残差 < 1e-6 A", () => {
    const c = circuit([
      comp("V1", "V", "12V", ["ncc", G]),
      comp("Rb", "R", "470k", ["ncc", "nb"]),
      comp("Rc", "R", "3.9k", ["ncc", "nc"]),
      comp("Q1", "NPN", "beta=100", ["nb", "nc", G]),
      comp("D1", "D", "", ["nc", G]),
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    for (const row of r.kcl) expect(Math.abs(row.residual)).toBeLessThan(1e-6);
  });

  it("⑪ 三极管工作点可用小信号电阻探针（动态电阻）", () => {
    // 二极管在 5V/1k 工作点的小信号电阻 r_d = nVt/Id
    const c = circuit([
      comp("V1", "V", "5V", ["n1", G]),
      comp("R1", "R", "1k", ["n1", "n2"]),
      comp("D1", "D", "", ["n2", G]),
    ]);
    const r = solveDC(c);
    if (!r.ok) throw new Error(r.message);
    const id = r.elem.get("D1")!.i;
    const rd = VT / id; // n=1
    expect(relErr(rd, 6.0)).toBeLessThan(0.05); // 0.025852/4.307mA ≈ 6.0 Ω
  });
});

describe("非线性：参数错误与校验器", () => {
  it("型号名当数值 → parse 错误并定位到元件", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["n1", G]),
      comp("D1", "D", "1N4148", ["n1", G]),
    ]);
    const r = solveDC(c);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.kind).toBe("parse");
    expect(r.targets).toContain("D1");
  });

  it("三极管三引脚接在同一节点 → 校验器报错", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["n1", G]),
      comp("Q1", "NPN", "beta=100", ["n1", "n1", G]),
    ]);
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.target === "Q1" && i.message.includes("三个不同节点"))).toBe(true);
  });

  it("二极管引脚数不对 → 校验器报错", () => {
    const c = circuit([comp("D1", "D", "", ["n1", G, "n2"])]);
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.target === "D1" && i.message.includes("2 个引脚"))).toBe(true);
  });

  it("工程记数法输出", () => {
    expect(fmtEng(0.004307, "A")).toBe("4.307 mA");
    expect(fmtEng(2.4e-5, "A")).toBe("24 µA");
    expect(fmtEng(0, "V")).toBe("0 V");
  });
});
