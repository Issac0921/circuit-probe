import { describe, it, expect } from "vitest";
import { classifyCircuit, componentSummary, typeLabel } from "./classify";
import { SAMPLES } from "./samples";
import { solveDC } from "./simulate";
import type { CircuitFile, CircuitComponent, ComponentType } from "./types";

function comp(id: string, type: ComponentType, value: string, nets: string[]): CircuitComponent {
  return {
    id, type, value,
    pins: nets.map((net) => ({ net, xy: [0, 0] as [number, number] })),
    bbox: [0, 0, 0, 0], confidence: 1, source: "user",
  };
}
function circuit(cs: CircuitComponent[]): CircuitFile {
  return {
    version: 1, components: cs,
    nets: [...new Set(cs.flatMap((x) => x.pins.map((p) => p.net)))].map((id) => ({ id, junctions: [] })),
    groundNet: "0", uncertain: [],
  };
}

describe("题型判定（错题本统计用）", () => {
  it("样本1 → 电阻分压", () => {
    const t = classifyCircuit(SAMPLES[0].circuit);
    expect(t.id).toBe("resistor-divider");
    expect(t.reasons.length).toBeGreaterThan(0);
  });

  it("样本2 → 串并联（含并联支路）", () => {
    expect(classifyCircuit(SAMPLES[1].circuit).id).toBe("resistor-network");
  });

  it("样本3 → 电桥", () => {
    expect(classifyCircuit(SAMPLES[2].circuit).id).toBe("bridge");
  });

  it("样本4 → 运放 · 反相放大", () => {
    const t = classifyCircuit(SAMPLES[3].circuit);
    expect(t.id).toBe("opamp");
    expect(t.label).toContain("反相");
    expect(t.tags).toContain("反相放大");
  });

  it("同相放大拓扑", () => {
    const c = circuit([
      comp("V1", "V", "1V", ["nin", "0"]),
      comp("R1", "R", "10k", ["nfb", "0"]),
      comp("R2", "R", "20k", ["nout", "nfb"]),
      comp("U1", "OPAMP", "1", ["nout", "nin", "nfb"]),
    ]);
    const t = classifyCircuit(c);
    expect(t.label).toContain("同相");
  });

  it("样本5 → 一阶 RC", () => {
    expect(classifyCircuit(SAMPLES[4].circuit).id).toBe("first-order");
  });

  it("样本6 → 电流源 / 诺顿", () => {
    expect(classifyCircuit(SAMPLES[5].circuit).id).toBe("current-source");
  });

  it("样本7（二极管整流）/ 样本8（LED）→ 二极管整流", () => {
    expect(classifyCircuit(SAMPLES[6].circuit).id).toBe("diode-rectifier");
    expect(classifyCircuit(SAMPLES[7].circuit).id).toBe("diode-rectifier");
  });

  it("样本9 → 三极管放大（有解时叫共射偏置）", () => {
    const c = SAMPLES[8].circuit;
    const r = solveDC(c);
    const t = classifyCircuit(c, r);
    expect(t.id).toBe("bjt-amp");
    expect(t.reasons.join("")).toContain("放大区");
  });

  it("样本10 → 三极管开关（饱和）", () => {
    const c = SAMPLES[9].circuit;
    const t = classifyCircuit(c, solveDC(c));
    expect(t.id).toBe("bjt-switch");
  });

  it("样本11 → 二极管钳位 / 限幅", () => {
    expect(classifyCircuit(SAMPLES[10].circuit).id).toBe("diode-clamp");
  });

  it("受控源电路", () => {
    const c = circuit([
      comp("V1", "V", "3V", ["n1", "0"]),
      comp("E1", "E", "gain=2", ["n2", "0", "n1", "0"]),
      comp("RL", "R", "1k", ["n2", "0"]),
    ]);
    expect(classifyCircuit(c).id).toBe("controlled-source");
  });

  it("空电路", () => {
    expect(classifyCircuit({ version: 1, components: [], nets: [], groundNet: "0", uncertain: [] }).id).toBe("empty");
  });

  it("元件摘要与类型名", () => {
    expect(componentSummary(SAMPLES[8].circuit)).toContain("Q1");
    expect(typeLabel("bjt-amp")).toBe("三极管放大（静态工作点）");
  });
});
