// 端口占用统计：只有一个引脚的节点算悬空，参考地永远算连上
import { describe, it, expect } from "vitest";
import { danglingPortCount, isPortWired } from "./connect";
import type { CircuitFile, CircuitComponent, ComponentType } from "./types";

function comp(id: string, type: ComponentType, nets: string[]): CircuitComponent {
  return {
    id,
    type,
    value: "1k",
    pins: nets.map((net) => ({ net, xy: [0, 0] as [number, number] })),
    bbox: [0, 0, 0, 0],
    confidence: 1,
    source: "user",
  };
}

function circuit(components: CircuitComponent[], nets: string[], ground = "0"): CircuitFile {
  return {
    version: 1,
    components,
    nets: nets.map((id) => ({ id, junctions: [] as Array<[number, number]> })),
    groundNet: ground,
    uncertain: [],
  };
}

describe("端口占用 / 悬空统计", () => {
  it("只有一个引脚的节点算未连（悬空）", () => {
    const c = circuit([comp("R1", "R", ["n1", "n2"])], ["n1", "n2", "0"]);
    expect(isPortWired(c, "n1")).toBe(false);
    expect(danglingPortCount(c)).toBe(2);
  });

  it("两个引脚共享节点后即视为已连", () => {
    const c = circuit([comp("R1", "R", ["n1", "n2"]), comp("R2", "R", ["n2", "0"])], ["n1", "n2", "0"]);
    expect(isPortWired(c, "n2")).toBe(true);
    expect(isPortWired(c, "0")).toBe(true); // 参考地不算悬空
    expect(danglingPortCount(c)).toBe(1); // 只剩 R1 的 n1 端
  });
});
