// 标准电路图输出模块测试：验证连接方式唯一确定电路图（不受拖拽坐标、添加顺序、节点命名影响）
import { describe, it, expect } from "vitest";
import { SAMPLES } from "./samples";
import { canonicalTopologySignature, computeStandardSchematic } from "./standardSchematic";
import type { CircuitFile } from "./types";

describe("标准电路图输出模块（拓扑唯一性）", () => {
  it("忽略 circuit.layout 历史拖拽坐标：乱拖后的网表仍输出完全一致的标准电路图", () => {
    const base = structuredClone(SAMPLES[0].circuit);
    const dragged: CircuitFile = structuredClone(base);
    dragged.layout = {
      V1: { x: 777, y: 123, rot: 180 },
      R1: { x: 40, y: 500, rot: 270 },
      R2: { x: 999, y: 12, rot: 0 },
    };

    const L1 = computeStandardSchematic(base);
    const L2 = computeStandardSchematic(dragged);

    expect(L2.comps.map((c) => ({ id: c.comp.id, center: c.center, rot: c.rot }))).toEqual(
      L1.comps.map((c) => ({ id: c.comp.id, center: c.center, rot: c.rot })),
    );
    expect(L2.nets.map((n) => ({ id: n.id, segs: n.segs }))).toEqual(
      L1.nets.map((n) => ({ id: n.id, segs: n.segs })),
    );
  });

  it("忽略元件添加顺序：倒序构造同一电路，输出完全相同的坐标与方向", () => {
    const a = structuredClone(SAMPLES[1].circuit); // 串并联混联
    const b = structuredClone(SAMPLES[1].circuit);
    b.components.reverse();

    const La = computeStandardSchematic(a);
    const Lb = computeStandardSchematic(b);

    expect(canonicalTopologySignature(a)).toBe(canonicalTopologySignature(b));
    expect(Lb.comps.map((c) => ({ id: c.comp.id, center: c.center, rot: c.rot }))).toEqual(
      La.comps.map((c) => ({ id: c.comp.id, center: c.center, rot: c.rot })),
    );
  });

  it("忽略非地节点名称：把 n1/n2 改名为 nodeA/nodeB，标准输出几何坐标完全一致", () => {
    const a = structuredClone(SAMPLES[0].circuit);
    const b = structuredClone(SAMPLES[0].circuit);
    const map: Record<string, string> = { n1: "nodeA", n2: "nodeB" };
    for (const c of b.components) {
      for (const p of c.pins) if (map[p.net]) p.net = map[p.net];
    }
    b.nets = b.nets.map((n) => ({ ...n, id: map[n.id] ?? n.id }));

    const La = computeStandardSchematic(a);
    const Lb = computeStandardSchematic(b);

    expect(Lb.comps.map((c) => ({ id: c.comp.id, center: c.center, rot: c.rot }))).toEqual(
      La.comps.map((c) => ({ id: c.comp.id, center: c.center, rot: c.rot })),
    );
  });

  it("并联支路自动水平等距展开且不重叠，全部 11 个样本走线严格正交", () => {
    for (const s of SAMPLES) {
      const L = computeStandardSchematic(s.circuit);
      expect(L.comps).toHaveLength(s.circuit.components.length);
      for (const nl of L.nets) {
        for (const seg of nl.segs) {
          const ortho = Math.abs(seg.a.x - seg.b.x) < 0.01 || Math.abs(seg.a.y - seg.b.y) < 0.01;
          expect(ortho).toBe(true);
        }
      }
    }
    // 样本 2 的 R2 和 R3 并联接地，应当水平等距并排且方向同为 90°（上高下地）
    const L2 = computeStandardSchematic(SAMPLES[1].circuit);
    const r2 = L2.comps.find((c) => c.comp.id === "R2")!;
    const r3 = L2.comps.find((c) => c.comp.id === "R3")!;
    expect(r2.rot).toBe(90);
    expect(r3.rot).toBe(90);
    expect(Math.abs(r2.center.x - r3.center.x)).toBeGreaterThanOrEqual(72);
  });

  it("固定端口禁穿约束：半连线电路（V1+R1+未连C1）绝不允许导线穿进器件本体中间", () => {
    const partial: CircuitFile = {
      version: 1,
      groundNet: "0",
      uncertain: [],
      nets: [
        { id: "0", name: "地", junctions: [] },
        { id: "n1", junctions: [] },
        { id: "n2", junctions: [] },
        { id: "n3", junctions: [] },
        { id: "n4", junctions: [] },
        { id: "n5", junctions: [] },
      ],
      components: [
        { id: "V1", type: "V", value: "5V", pins: [{ net: "n1", xy: [0, 0] }, { net: "n2", xy: [0, 0] }], bbox: [0, 0, 0, 0], confidence: 1, source: "user" },
        { id: "R1", type: "R", value: "1k", pins: [{ net: "n2", xy: [0, 0] }, { net: "n3", xy: [0, 0] }], bbox: [0, 0, 0, 0], confidence: 1, source: "user" },
        { id: "C1", type: "C", value: "1u", pins: [{ net: "n4", xy: [0, 0] }, { net: "n5", xy: [0, 0] }], bbox: [0, 0, 0, 0], confidence: 1, source: "user" },
      ],
    };
    const L = computeStandardSchematic(partial);
    for (const nl of L.nets) {
      for (const s of nl.segs) {
        for (const cl of L.comps) {
          const bx0 = cl.center.x - cl.hw + 4;
          const bx1 = cl.center.x + cl.hw - 4;
          const by0 = cl.center.y - cl.hh + 4;
          const by1 = cl.center.y + cl.hh - 4;
          const sx0 = Math.min(s.a.x, s.b.x);
          const sx1 = Math.max(s.a.x, s.b.x);
          const sy0 = Math.min(s.a.y, s.b.y);
          const sy1 = Math.max(s.a.y, s.b.y);
          const crossesBody = sx1 > bx0 && sx0 < bx1 && sy1 > by0 && sy0 < by1;
          expect(crossesBody).toBe(false);
        }
      }
    }
  });
});
