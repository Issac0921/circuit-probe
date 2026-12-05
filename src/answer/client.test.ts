import { describe, it, expect } from "vitest";
import { verify, type Fact, type ModelAnswer } from "./client";

const facts: Fact[] = [
  { key: "tau", label: "弛豫时间 τ", value: 1e-3, unit: "s" },
  { key: "node:n1", label: "节点 n1 电压", value: 5, unit: "V" },
];

function ans(kvs: Record<string, number>): ModelAnswer {
  return {
    summary: "",
    steps: [],
    keyValues: Object.entries(kvs).map(([key, value]) => ({ key, value })),
  };
}

describe("给答案 · 双重验证", () => {
  it("双模型一致且与仿真一致 → pass", () => {
    const r = verify(facts, ans({ tau: 1.0001e-3, "node:n1": 5.01 }), ans({ tau: 1.0e-3, "node:n1": 5.0 }));
    expect(r.overall).toBe("pass");
    for (const row of r.rows) {
      expect(row.modelAgree, row.key).toBe("pass");
      expect(row.simAgree, row.key).toBe("pass");
    }
  });

  it("双模型互相一致但与仿真不符 → fail", () => {
    const r = verify(facts, ans({ tau: 2e-3 }), ans({ tau: 2e-3 }));
    expect(r.overall).toBe("fail");
    const row = r.rows.find((x) => x.key === "tau")!;
    expect(row.modelAgree).toBe("pass");
    expect(row.simAgree).toBe("fail");
  });

  it("双模型互相不一致 → fail", () => {
    const r = verify(facts, ans({ tau: 1e-3 }), ans({ tau: 3e-3 }));
    expect(r.overall).toBe("fail");
    expect(r.rows.find((x) => x.key === "tau")!.modelAgree).toBe("fail");
  });

  it("模型只给公式没给数值 → warn", () => {
    const r = verify(facts, ans({}), ans({}));
    expect(r.overall).toBe("warn");
  });
});
