import { describe, expect, it } from "vitest";
import { ensureGround, pickGroundNet } from "./ground";
import { computeStandardSchematic } from "./standardSchematic";
import { polishLayout } from "./polish";
import { validateCircuit } from "./validate";
import { solveDC } from "./simulate";
import type { CircuitFile } from "./types";

const G = "0";

function c(comps: Array<[string, string, string[]]>, nets: string[] = []): CircuitFile {
  const used = new Set<string>([G, ...nets]);
  for (const [, , ps] of comps) for (const p of ps) used.add(p);
  return {
    version: 1,
    components: comps.map(([id, type, ps]) => ({
      id,
      type: type as any,
      value: type === "V" ? "5V" : "1k",
      pins: ps.map((net) => ({ net, xy: [0, 0] as [number, number] })),
      bbox: [0, 0, 1, 1],
      confidence: 1,
      source: "user",
    })),
    nets: [...used].map((id) => ({ id, name: id === G ? "地" : undefined, junctions: [] })),
    groundNet: G,
    uncertain: [],
  };
}

// 用户截图里的那种情况：V1 与 R1 首尾相接成一个闭合回路，但图里没画接地符号
const loop = () =>
  c([
    ["V1", "V", ["n1", "n2"]],
    ["R1", "R", ["n1", "n2"]],
  ]);

describe("闭环但没接地的电路", () => {
  it("空的地节点不该阻断校验（它只是个占位节点，不带电）", () => {
    const issues = validateCircuit(loop());
    expect(issues).toEqual([]);
  });

  it("能自动挑一个合理的参考地：电压源负端", () => {
    const pick = pickGroundNet(loop());
    expect(pick?.net).toBe("n2");
    expect(pick?.reason).toContain("V1");
  });

  it("自动接地后解出正确的回路电流", () => {
    const { circuit, fix } = ensureGround(loop());
    expect(fix?.net).toBe("n2");
    expect(circuit.groundNet).toBe(G);
    const r = solveDC(circuit);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.elem.get("R1")!.i).toBeCloseTo(5e-3, 6);
    expect(r.nodeV.get(G)).toBeCloseTo(0, 9);
    // n1 被抬到 5 V
    expect(Math.abs([...r.nodeV.values()].find((v) => Math.abs(v - 5) < 1e-6)!)).toBeCloseTo(5, 6);
  });

  it("已经有地的不动它", () => {
    const base = c([
      ["V1", "V", [G, "n1"]],
      ["R1", "R", ["n1", G]],
    ]);
    const { fix } = ensureGround(base);
    expect(fix).toBeNull();
  });

  it("没有电压源时退化为「引脚最多、位置最低」的节点", () => {
    const cy = c([
      ["R1", "R", ["a", "b"]],
      ["R2", "R", ["b", "d"]],
      ["R3", "R", ["b", "d"]],
    ]);
    expect(pickGroundNet(cy)?.net).toBe("b");
  });

  it("截图里的电路（V1 与 R1 各自两端相连，没画地）端到端能出图出数", () => {
    const raw = c([
      ["V1", "V", ["n1", "n2"]],
      ["R1", "R", ["n1", "n2"]],
    ]);
    const { circuit } = ensureGround(raw);
    expect(validateCircuit(circuit)).toEqual([]);
    const r = solveDC(circuit);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Math.abs(r.elem.get("R1")!.i)).toBeCloseTo(5e-3, 6);

    // 出图：两个元件不重叠、走线全正交
    const L = polishLayout(computeStandardSchematic(circuit), { snap: false }).layout;
    expect(L.comps).toHaveLength(2);
    const [a, b] = L.comps;
    const overlap =
      Math.abs(a.center.x - b.center.x) < a.hw + b.hw + 8 &&
      Math.abs(a.center.y - b.center.y) < a.hh + b.hh + 8;
    expect(overlap).toBe(false);
    for (const nl of L.nets) {
      for (const sg of nl.segs) {
        expect(sg.a.x === sg.b.x || sg.a.y === sg.b.y).toBe(true);
      }
    }
  });

  it("空电路不动", () => {
    const empty: CircuitFile = {
      version: 1,
      components: [],
      nets: [{ id: G, name: "地", junctions: [] }],
      groundNet: G,
      uncertain: [],
    };
    expect(ensureGround(empty).fix).toBeNull();
  });

  it("刚拖入的孤立元件（尚未连线）不提前强行接地", () => {
    const single = c([["R1", "R", ["n1", "n2"]]]);
    expect(ensureGround(single).fix).toBeNull();
  });
});
