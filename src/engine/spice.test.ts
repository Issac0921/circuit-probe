// SPICE 网表导出测试：器件卡顺序/节点映射/模型卡/ASCII 注释
import { describe, it, expect } from "vitest";
import { toSpiceNetlist } from "./spice";
import { SAMPLES } from "./samples";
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
const lines = (c: CircuitFile) => toSpiceNetlist(c).split("\n");

describe("网表导出", () => {
  it("三极管：SPICE 是 C B E，我们是 B C E（顺序必须换）", () => {
    const t = lines(SAMPLES[8].circuit);
    expect(t).toContain("Q1 nc nb 0 QM1");
    expect(t.some((l) => l.startsWith(".model QM1 NPN(IS=1e-14 BF=100 BR=1)"))).toBe(true);
    expect(t).toContain(".op");
    expect(t).toContain(".end");
  });

  it("二极管：A K 顺序不变 + .model D 卡", () => {
    const t = lines(SAMPLES[6].circuit);
    expect(t).toContain("D1 n1 n2 DM1");
    expect(t.some((l) => l.startsWith(".model DM1 D(IS=1e-14 N=1)"))).toBe(true);
  });

  it("电流源节点对调（我们的 pin1 注入 → SPICE N+ N−）", () => {
    const c = circuit([
      comp("I1", "I", "10m", ["n1", "0"]),
      comp("R1", "R", "1k", ["n1", "0"]),
    ]);
    const t = lines(c);
    expect(t).toContain("I1 0 n1 DC 0.01");
  });

  it("受控源：E/G 四节点，OPAMP 用 1e6 增益 VCVS 近似", () => {
    const c = circuit([
      comp("V1", "V", "3V", ["n1", "0"]),
      comp("E1", "E", "gain=2", ["n2", "0", "n1", "0"]),
      comp("G1", "G", "gm=1m", ["n3", "0", "n1", "0"]),
      comp("U1", "OPAMP", "1", ["nout", "nin", "nfb"]),
      comp("R1", "R", "1k", ["n2", "0"]),
    ]);
    const t = lines(c);
    expect(t).toContain("E1 n2 0 n1 0 2");
    expect(t).toContain("G1 n3 0 n1 0 0.001");
    expect(t).toContain("U1 nout 0 nin nfb 1e6");
  });

  it("地节点固定叫 0；非法节点名会改写成合法标识符", () => {
    const c = circuit([
      comp("V1", "V", "1V", ["12", "0"]),
      comp("R1", "R", "1k", ["12", "a.b"]),
      comp("R2", "R", "1k", ["a.b", "0"]),
    ]);
    const t = lines(c);
    expect(t).toContain("R1 N12 a_b 1k");
    expect(t).toContain("R2 a_b 0 1k");
  });

  it("注释保持 ASCII（ngspice raw 解析对中文标题不友好）", () => {
    for (const s of SAMPLES) {
      const text = toSpiceNetlist(s.circuit);
      expect(/[^\x00-\x7F]/.test(text)).toBe(false);
    }
  });
});
