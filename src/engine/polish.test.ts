// 「优化图形」的验收口径：正交、共线合并、圆点只在真节点上
import { describe, it, expect } from "vitest";
import { junctionPoints, polishLayout } from "./polish";
import type { Layout, NetLayout } from "./layout";

const net = (segs: Array<[number, number, number, number]>): NetLayout => ({
  id: "n1",
  segs: segs.map(([x1, y1, x2, y2]) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } })),
  isGround: false,
  labelAt: { x: 0, y: 0 },
  labelAnchor: "start",
});

const base: Layout = { mode: "auto", comps: [], nets: [], bounds: { x0: 0, y0: 0, x1: 100, y1: 100 } };

describe("拐点不打点，T 形才打点", () => {
  it("直角拐弯（2 个方向）不画节点圆点", () => {
    expect(junctionPoints(net([[0, 0, 50, 0], [50, 0, 50, 40]]))).toHaveLength(0);
  });

  it("T 形交汇（3 个方向）画一个圆点", () => {
    const dots = junctionPoints(net([[0, 0, 80, 0], [40, 0, 40, 40]]));
    expect(dots).toHaveLength(1);
    expect(dots[0]).toEqual({ x: 40, y: 0 });
  });

  it("十字交叉（4 个方向）画一个圆点", () => {
    const dots = junctionPoints(net([[0, 0, 80, 0], [40, -40, 40, 40]]));
    expect(dots).toHaveLength(1);
  });

  it("一条直线中间被拆成两段：不算节点", () => {
    expect(junctionPoints(net([[0, 0, 40, 0], [40, 0, 80, 0]]))).toHaveLength(0);
  });
});

describe("polishLayout", () => {
  it("共线的相邻两段合并成一段", () => {
    const { layout, report } = polishLayout({ ...base, nets: [net([[0, 0, 40, 0], [40, 0, 96, 0]])] });
    expect(report.mergedSegs).toBe(1);
    expect(layout.nets[0].segs).toHaveLength(1);
    expect(layout.nets[0].segs[0].a.x).toBe(0);
    expect(layout.nets[0].segs[0].b.x).toBe(96);
  });

  it("零长碎片被丢掉", () => {
    const { layout, report } = polishLayout({ ...base, nets: [net([[16, 16, 16, 16], [16, 16, 96, 16]])] });
    expect(report.droppedSegs).toBe(1);
    expect(layout.nets[0].segs).toHaveLength(1);
  });

  it("斜线被拆成两条正交线（先横后竖）", () => {
    const { layout, report } = polishLayout({ ...base, nets: [net([[0, 0, 80, 40]])] });
    expect(report.orthoFixed).toBe(1);
    const segs = layout.nets[0].segs;
    expect(segs).toHaveLength(2);
    for (const s of segs) {
      expect(Math.abs(s.a.x - s.b.x) < 0.5 || Math.abs(s.a.y - s.b.y) < 0.5).toBe(true);
    }
  });

  it("坐标吸附到 8px 栅格", () => {
    const { layout } = polishLayout({ ...base, nets: [net([[3, 5, 91, 5]])] });
    const s = layout.nets[0].segs[0];
    expect(s.a).toEqual({ x: 0, y: 8 });
    expect(s.b).toEqual({ x: 88, y: 8 });
  });

  it("不改动元件与拓扑", () => {
    const nets = [net([[0, 0, 40, 0]])];
    const { layout } = polishLayout({ ...base, nets });
    expect(layout.nets[0].id).toBe("n1");
    expect(layout.comps).toEqual([]);
  });
});
