// 排版层测试：自动排版不越界、引脚坐标自洽、标签不压元件、拖拽编辑操作
import { describe, it, expect } from "vitest";
import { SAMPLES } from "./samples";
import {
  computeAutoLayout, computeManualLayout, computePhotoLayout, mergeNets,
  pinPoints, pinOffsets, seedPlacements, type Rot,
} from "./layout";
import { placeComponent } from "../components/SchematicCanvas";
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
const axisAligned = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01;

describe("自动排版", () => {
  it("每个元件都排到位置，走线全是水平/垂直线", () => {
    for (const s of SAMPLES) {
      const L = computeAutoLayout(s.circuit);
      expect(L.comps).toHaveLength(s.circuit.components.length);
      for (const cl of L.comps) {
        expect(Number.isFinite(cl.center.x)).toBe(true);
        expect(Number.isFinite(cl.center.y)).toBe(true);
        expect(cl.pins).toHaveLength(cl.comp.pins.length);
      }
      for (const nl of L.nets) {
        for (const seg of nl.segs) expect(axisAligned(seg.a, seg.b)).toBe(true);
      }
      expect(L.bounds.x1).toBeGreaterThan(L.bounds.x0);
      expect(L.bounds.y1).toBeGreaterThan(L.bounds.y0);
    }
  });

  it("引脚坐标 = 中心 + 旋转后的局部偏移", () => {
    for (const t of [0, 90, 180, 270] as Rot[]) {
      const pins = pinPoints("R", { x: 100, y: 50 }, t);
      const offs = pinOffsets("R");
      expect(pins[0]).toEqual({ x: 100 + (t === 0 ? offs[0].x : t === 90 ? -offs[0].y : t === 180 ? -offs[0].x : offs[0].y),
        y: 50 + (t === 0 ? offs[0].y : t === 90 ? offs[0].x : t === 180 ? -offs[0].y : -offs[0].x) });
    }
  });

  it("标号不会落进别的元件盒子里", () => {
    const L = computeAutoLayout(SAMPLES[8].circuit); // 三极管共射
    for (const cl of L.comps) {
      if (!cl.labelAt) continue;
      for (const other of L.comps) {
        if (other === cl) continue;
        const inside =
          cl.labelAt.x > other.center.x - other.hw && cl.labelAt.x < other.center.x + other.hw &&
          cl.labelAt.y > other.center.y - other.hh && cl.labelAt.y < other.center.y + other.hh;
        expect(inside).toBe(false);
      }
    }
  });

  it("照片模式按 bbox 摆位", () => {
    const c = structuredClone(SAMPLES[0].circuit);
    c.components.forEach((x, i) => { x.bbox = [0.1 * i, 0.1, 0.2, 0.1]; });
    const L = computePhotoLayout(c);
    expect(L.mode).toBe("photo");
    expect(L.comps[1].center.x).toBeGreaterThan(L.comps[0].center.x);
  });
});

describe("搭电路（拖拽编辑）", () => {
  it("放置元件：自动编号、引脚各给一个新 net、写入 layout", () => {
    const base = circuit([
      comp("V1", "V", "5V", ["n1", "0"]),
      comp("R1", "R", "1k", ["n1", "0"]),
    ]);
    const next = placeComponent(base, "NPN", { x: 240, y: 160 });
    expect(next.components).toHaveLength(3);
    const q = next.components[2];
    expect(q.id).toBe("Q1");
    expect(q.pins).toHaveLength(3);
    expect(new Set(q.pins.map((p) => p.net)).size).toBe(3);
    for (const p of q.pins) expect(next.nets.some((n) => n.id === p.net)).toBe(true);
    expect(next.layout?.Q1).toEqual({ x: 240, y: 160, rot: 0 });
  });

  it("拖引脚接线 = 合并两个 net（地也跟着走）", () => {
    const c = circuit([
      comp("V1", "V", "5V", ["n1", "g"]),
      comp("R1", "R", "1k", ["n1", "n2"]),
      comp("R2", "R", "1k", ["n2", "g"]),
    ]);
    c.groundNet = "g";
    // mergeNets(a, b)：a 保留，b 被吸收
    const merged = mergeNets(c, "n2", "n1");
    expect(merged.components.every((x) => x.pins.every((p) => p.net !== "n1"))).toBe(true);
    expect(merged.nets.some((n) => n.id === "n1")).toBe(false);
    // 合并到地：地被保留（地节点不会被吸收掉）
    const g = mergeNets(c, "n2", "g");
    expect(g.groundNet).toBe("g");
    expect(g.components.every((x) => x.pins.every((p) => p.net !== "n2"))).toBe(true);
  });

  it("seedPlacements 给每个元件写上手排位置", () => {
    const c = seedPlacements(SAMPLES[2].circuit);
    expect(Object.keys(c.layout ?? {})).toHaveLength(SAMPLES[2].circuit.components.length);
  });

  it("手动排版尊重 layout 坐标", () => {
    const c = structuredClone(SAMPLES[0].circuit);
    c.layout = { V1: { x: 104, y: 400, rot: 0 }, R1: { x: 304, y: 104, rot: 90 }, R2: { x: 496, y: 104, rot: 90 } };
    const L = computeManualLayout(c);
    expect(L.mode).toBe("manual");
    const r1 = L.comps.find((x) => x.comp.id === "R1")!;
    expect(r1.center).toEqual({ x: 304, y: 104 });
    expect(r1.rot).toBe(90);
    for (const nl of L.nets) for (const seg of nl.segs) expect(axisAligned(seg.a, seg.b)).toBe(true);
  });
});
