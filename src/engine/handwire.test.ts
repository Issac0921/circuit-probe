// 手绘接线引擎单测：轨迹处理 / 端点吸附 / 收笔入网表 / 手绘排版
import { describe, expect, it } from "vitest";
import {
  computeHandLayout,
  deformPath,
  finishStroke,
  hitPinAt,
  hitWireAt,
  simplifyPath,
  smoothPathD,
  stagingSpot,
  validWires,
} from "./handwire";
import { computeStandardSchematic } from "./standardSchematic";
import { simulate } from "./simulate";
import { ensureGround } from "./ground";
import { validateCircuit } from "./validate";
import type { CircuitFile } from "./types";

/** V1 与 R1 上下两根手绘导线接成回路（坐标与 layout 严格对应） */
function loopCircuit(): CircuitFile {
  return {
    version: 1,
    components: [
      {
        id: "V1", type: "V", value: "10V",
        pins: [{ net: "n1", xy: [0, 0] }, { net: "0", xy: [0, 0] }],
        bbox: [0, 0, 0, 0], confidence: 1, source: "user",
      },
      {
        id: "R1", type: "R", value: "1k",
        pins: [{ net: "n1", xy: [0, 0] }, { net: "0", xy: [0, 0] }],
        bbox: [0, 0, 0, 0], confidence: 1, source: "user",
      },
    ],
    nets: [{ id: "n1", junctions: [] }, { id: "0", junctions: [] }],
    groundNet: "0",
    uncertain: [],
    layout: {
      V1: { x: 160, y: 240, rot: 90 },
      R1: { x: 400, y: 240, rot: 90 },
    },
    sketchWires: [
      {
        id: "w1",
        a: { id: "V1", idx: 0 },
        b: { id: "R1", idx: 0 },
        pts: [
          { x: 160, y: 216 }, { x: 200, y: 190 }, { x: 260, y: 210 }, { x: 330, y: 180 }, { x: 400, y: 216 },
        ],
      },
      {
        id: "w2",
        a: { id: "V1", idx: 1 },
        b: { id: "R1", idx: 1 },
        pts: [
          { x: 160, y: 264 }, { x: 230, y: 300 }, { x: 330, y: 320 }, { x: 400, y: 264 },
        ],
      },
    ],
  };
}

describe("手绘轨迹处理", () => {
  it("抽稀只丢掉共线冗余点，端点一定保留", () => {
    const pts = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 },
      { x: 30, y: 12 }, { x: 40, y: 12 },
    ];
    const s = simplifyPath(pts, 1.2);
    expect(s[0]).toEqual({ x: 0, y: 0 });
    expect(s[s.length - 1]).toEqual({ x: 40, y: 12 });
    expect(s.length).toBeLessThan(pts.length);
    expect(s.some((p) => p.x === 30 && p.y === 12)).toBe(true); // 拐点必须留下
  });

  it("平滑路径以 M 开头、后面全是三次贝塞尔", () => {
    const d = smoothPathD([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }]);
    expect(d.startsWith("M 0 0")).toBe(true);
    expect(d).toContain(" C ");
  });

  it("端点不动时轨迹原样不动；元件挪开后两端被拽过去、中间按比例过渡", () => {
    const pts = [{ x: 0, y: 0 }, { x: 50, y: 20 }, { x: 100, y: 0 }];
    expect(deformPath(pts, pts[0], pts[2], pts[0], pts[2])).toEqual(pts);

    const moved = deformPath(pts, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 });
    expect(moved[0]).toEqual({ x: 0, y: 100 });
    expect(moved[2]).toEqual({ x: 100, y: 100 });
    expect(moved[1]).toEqual({ x: 50, y: 120 }); // 中点只吃到一半位移
  });
});

describe("收笔（拖出的那一笔正式接进电路）", () => {
  const twoNets = (): CircuitFile => {
    const c = loopCircuit();
    return {
      ...c,
      components: c.components.map((x) =>
        x.id === "R1"
          ? { ...x, pins: [{ net: "n2", xy: [0, 0] as [number, number] }, { net: "n3", xy: [0, 0] as [number, number] }] }
          : x,
      ),
      nets: [{ id: "n1", junctions: [] }, { id: "n2", junctions: [] }, { id: "n3", junctions: [] }, { id: "0", junctions: [] }],
      sketchWires: [],
    };
  };

  it("落在另一个端口上：并入同一节点 + 存下轨迹", () => {
    const c = twoNets();
    const pts = [{ x: 160, y: 216 }, { x: 250, y: 150 }, { x: 400, y: 216 }];
    const r = finishStroke(c, { from: { id: "V1", idx: 0 }, pts, targetNet: "n2", targetPin: { id: "R1", idx: 0 } });
    expect(r.ok).toBe(true);
    expect(r.message).toContain("已接通");
    // 目标节点的名字保留下来：n1 并进 n2
    expect(r.circuit.components.find((x) => x.id === "R1")!.pins[0].net).toBe("n2");
    expect(r.circuit.components.find((x) => x.id === "V1")!.pins[0].net).toBe("n2");
    expect(r.circuit.sketchWires).toHaveLength(1);
    expect(r.circuit.sketchWires![0].b).toEqual({ id: "R1", idx: 0 });
    expect(r.circuit.sketchWires![0].pts.length).toBeGreaterThanOrEqual(2);
  });

  it("落在导线上（T 形接入）：b 记 null，但连接关系照样成立", () => {
    const c = twoNets();
    const r = finishStroke(c, {
      from: { id: "V1", idx: 0 },
      pts: [{ x: 160, y: 216 }, { x: 300, y: 260 }],
      targetNet: "n3",
      targetPin: null,
    });
    expect(r.ok).toBe(true);
    expect(r.circuit.sketchWires![0].b).toBeNull();
    expect(r.circuit.components.find((x) => x.id === "R1")!.pins[1].net).toBe("n3");
    expect(r.circuit.components.find((x) => x.id === "V1")!.pins[0].net).toBe("n3");
  });

  it("松手在空白处 / 同一节点 / 太短：都不改电路，只给提示", () => {
    const c = twoNets();
    const none = finishStroke(c, { from: { id: "V1", idx: 0 }, pts: [{ x: 0, y: 0 }, { x: 9, y: 9 }], targetNet: null, targetPin: null });
    expect(none.ok).toBe(false);
    expect(none.circuit).toBe(c);

    const same = finishStroke(c, { from: { id: "V1", idx: 0 }, pts: [{ x: 0, y: 0 }, { x: 9, y: 9 }], targetNet: "n1", targetPin: { id: "R1", idx: 0 } });
    expect(same.ok).toBe(false);
    expect(same.circuit).toBe(c);

    const short = finishStroke(c, { from: { id: "V1", idx: 0 }, pts: [{ x: 5, y: 5 }], targetNet: "n2", targetPin: { id: "R1", idx: 0 } });
    expect(short.ok).toBe(false);
  });

  it("元件删掉后，挂在它身上的手绘线自动作废", () => {
    const c = loopCircuit();
    const dead = { ...c, components: c.components.filter((x) => x.id !== "R1") };
    expect(validWires(dead)).toHaveLength(0);
  });
});

describe("手绘排版", () => {
  it("元件就在用户摆的位置，导线照轨迹画（不是正交线）", () => {
    const c = loopCircuit();
    const L = computeHandLayout(c);
    expect(L.mode).toBe("free");
    expect(L.comps.find((x) => x.comp.id === "R1")!.center).toEqual({ x: 400, y: 240 });

    const n1 = L.nets.find((n) => n.id === "n1")!;
    expect(n1.handPaths).toHaveLength(1);
    const path = n1.handPaths![0];
    expect(path[0]).toEqual({ x: 160, y: 216 });
    expect(path[path.length - 1]).toEqual({ x: 400, y: 216 });
    // 中间那个歪点还在（说明没有被“正交化”拉直）
    expect(path.some((p) => p.x === 260 && p.y === 210)).toBe(true);
    // 两端都有手绘线覆盖，不该再补正交线
    expect(n1.segs).toHaveLength(0);
  });

  it("元件被挪开，手绘线仍然咬住端口", () => {
    const c = loopCircuit();
    const moved: CircuitFile = { ...c, layout: { ...c.layout, R1: { x: 560, y: 240, rot: 90 } } };
    const n1 = computeHandLayout(moved).nets.find((n) => n.id === "n1")!;
    const path = n1.handPaths![0];
    expect(path[0]).toEqual({ x: 160, y: 216 });
    expect(path[path.length - 1]).toEqual({ x: 560, y: 216 });
  });

  it("没画过线的引脚用正交线补齐，地网补接地符号", () => {
    const c = loopCircuit();
    // 再并一个电阻到 n1/0 上，但只画了 V1-R1 两根线
    const c2: CircuitFile = {
      ...c,
      components: [
        ...c.components,
        {
          id: "R2", type: "R" as const, value: "2k",
          pins: [{ net: "n1", xy: [0, 0] as [number, number] }, { net: "0", xy: [0, 0] as [number, number] }],
          bbox: [0, 0, 0, 0], confidence: 1, source: "user" as const,
        },
      ],
      layout: { ...c.layout, R2: { x: 520, y: 240, rot: 90 } },
    };
    const L = computeHandLayout(c2);
    const n1 = L.nets.find((n) => n.id === "n1")!;
    expect(n1.segs.length).toBeGreaterThan(0); // 给 R2.pin1 补线
    const gnd = L.nets.find((n) => n.id === "0")!;
    expect(gnd.isGround).toBe(true);
    expect(gnd.groundPt).toBeDefined();
    // 接地符号挂在这张图最靠下的位置（w2 的最低点 y=320 再往下 10）
    expect(gnd.groundPt!.y).toBe(330);
  });

  it("点「+元件」时挑的位置不会压住已有元件", () => {
    const c = loopCircuit();
    const p = stagingSpot(c);
    const boxes = [
      { x0: 160 - 24 - 12, x1: 160 + 24 + 12, y0: 240 - 24 - 16, y1: 240 + 24 + 30 },
      { x0: 400 - 24 - 12, x1: 400 + 24 + 12, y0: 240 - 24 - 16, y1: 240 + 24 + 30 },
    ];
    for (const b of boxes) {
      expect(p.x - 44 < b.x1 && p.x + 44 > b.x0 && p.y - 34 < b.y1 && p.y + 46 > b.y0).toBe(false);
    }
  });
});

describe("完整手势：按住端口 → 顺着鼠标画 → 松在另一个端口", () => {  it("按下命中的端口、松手命中的端口、轨迹、节点合并四件事对得上", () => {
    const c: CircuitFile = {
      ...loopCircuit(),
      components: loopCircuit().components.map((x) =>
        x.id === "R1"
          ? { ...x, pins: [{ net: "n2", xy: [0, 0] as [number, number] }, { net: "n3", xy: [0, 0] as [number, number] }] }
          : x,
      ),
      nets: [{ id: "n1", junctions: [] }, { id: "n2", junctions: [] }, { id: "n3", junctions: [] }, { id: "0", junctions: [] }],
      sketchWires: [],
    };
    const L = computeHandLayout(c);
    const vPin = L.comps.find((x) => x.comp.id === "V1")!.pins[0];

    // 手指没按准也没关系：13px 内都算按住了这个端口
    expect(hitPinAt(L, { x: vPin.x + 6, y: vPin.y - 5 }, 13)).toEqual({ id: "V1", idx: 0 });
    // 离得太远就不是端口了
    expect(hitPinAt(L, { x: vPin.x + 120, y: vPin.y }, 13)).toBeNull();

    const trail = [
      vPin,
      { x: 240, y: 130 },
      { x: 330, y: 250 },
      { x: 390, y: 205 },
    ];
    const drop = { x: 403, y: 219 };
    const over = hitPinAt(L, drop, 13);
    expect(over).toEqual({ id: "R1", idx: 0 });

    const r = finishStroke(c, { from: { id: "V1", idx: 0 }, pts: [...trail, drop], targetNet: "n2", targetPin: over });
    expect(r.ok).toBe(true);

    // 手绘模式下这条轨迹还在，而且歪点没被拉直
    const hand = computeHandLayout(r.circuit).nets.find((n) => n.id === "n2")!;
    expect(hand.handPaths).toHaveLength(1);
    expect(hand.handPaths![0].some((p) => Math.abs(p.x - 330) < 6 && Math.abs(p.y - 250) < 6)).toBe(true);

    // 切回标准输出（点「优化图形」）后，图里不再有手绘轨迹
    const std = computeStandardSchematic(r.circuit);
    expect(std.nets.every((n) => !n.handPaths)).toBe(true);

    // 第二笔可以接在第一笔的导线上（T 形接入）
    const L2 = computeHandLayout(r.circuit);
    const mid = { x: 330, y: 250 };
    expect(hitWireAt(L2, mid, 8)).toBe("n2");

    // 真的再画一笔接上去：b 记 null，并且那个落点要打实心圆点（否则会被看成“交叉不连”）
    const tap = finishStroke(r.circuit, {
      from: { id: "V1", idx: 1 },
      pts: [{ x: 160, y: 264 }, { x: 250, y: 300 }, mid],
      targetNet: "n2",
      targetPin: null,
    });
    expect(tap.ok).toBe(true);
    const dotted = computeHandLayout(tap.circuit).nets.find((n) => (n.handDots ?? []).length === 1)!;
    expect(dotted.handDots).toHaveLength(1);
    expect(dotted.handDots![0].x).toBeCloseTo(mid.x, 6);
    expect(dotted.handDots![0].y).toBeCloseTo(mid.y, 6);
  });
});

describe("从头搭一个分压电路（模拟用户真实操作一遍）", () => {
  /** 加一个元件的动作（和画布里的 placeComponent 同构：每个引脚先给一个新节点） */
  function add(c: CircuitFile, id: string, type: "V" | "R", value: string, nets: string[], at: { x: number; y: number }): CircuitFile {
    return {
      ...c,
      components: [
        ...c.components,
        {
          id, type, value,
          pins: nets.map((n) => ({ net: n, xy: [0, 0] as [number, number] })),
          bbox: [0, 0, 0, 0], confidence: 1, source: "user",
        },
      ],
      nets: [...c.nets, ...nets.filter((n) => !c.nets.some((x) => x.id === n)).map((n) => ({ id: n, junctions: [] }))],
      layout: { ...(c.layout ?? {}), [id]: { x: at.x, y: at.y, rot: 0 as const } },
    };
  }

  it("三笔手绘导线接成 V-R1-R2 分压，点优化后得到无斜线的教材图，读数正确", () => {
    let c: CircuitFile = {
      version: 1, components: [], nets: [{ id: "0", junctions: [] }],
      groundNet: "0", uncertain: [], layout: {},
    };
    c = add(c, "V1", "V", "10V", ["n1", "n2"], { x: 120, y: 200 });
    c = add(c, "R1", "R", "1k", ["n3", "n4"], { x: 320, y: 200 });
    c = add(c, "R2", "R", "2k", ["n5", "n6"], { x: 480, y: 200 });

    // 每一笔都先问「这个位置按下去命中谁」，和手势完全一致
    const stroke = (fromRef: { id: string; idx: number }, trail: { x: number; y: number }[]) => {
      const L = computeHandLayout(c);
      const start = hitPinAt(L, L.comps.find((x) => x.comp.id === fromRef.id)!.pins[fromRef.idx], 13);
      expect(start).toEqual(fromRef);
      const drop = trail[trail.length - 1];
      const over = hitPinAt(L, drop, 13);
      const net = over
        ? c.components.find((x) => x.id === over.id)!.pins[over.idx].net
        : hitWireAt(L, drop, 10);
      const r = finishStroke(c, { from: fromRef, pts: trail, targetNet: net, targetPin: over });
      if (!r.ok) throw new Error(r.message);
      c = r.circuit;
      // 画布在 setCircuit 之后会补参考地，这里同样跑一遍，模拟真实链路
      c = ensureGround(c).circuit;
    };

    // V1 上端 → R1 左端（画得歪歪扭扭）
    stroke({ id: "V1", idx: 0 }, [{ x: 96, y: 200 }, { x: 160, y: 150 }, { x: 240, y: 240 }, { x: 296, y: 200 }]);
    // R1 右端 → R2 左端
    stroke({ id: "R1", idx: 1 }, [{ x: 344, y: 200 }, { x: 380, y: 160 }, { x: 420, y: 246 }, { x: 456, y: 200 }]);
    // R2 右端 → 绕到底下再回到 V1 下端
    stroke({ id: "R2", idx: 1 }, [{ x: 504, y: 200 }, { x: 504, y: 320 }, { x: 300, y: 350 }, { x: 144, y: 320 }, { x: 144, y: 200 }]);

    expect(c.sketchWires).toHaveLength(3);
    // 分压的两个中间节点各自 2 个引脚，回路闭合
    const deg = new Map<string, number>();
    for (const comp of c.components) for (const p of comp.pins) deg.set(p.net, (deg.get(p.net) ?? 0) + 1);
    expect([...deg.values()].every((d) => d >= 2)).toBe(true);
    expect(validateCircuit(c)).toEqual([]);

    const r = simulate(c).result;
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Math.abs(r.elem.get("R1")!.i)).toBeCloseTo(10 / 3000, 6);
      expect(Math.abs(r.elem.get("R2")!.v)).toBeCloseTo(10 * (2 / 3), 5);
    }

    // 手绘模式：三根歪线都在
    const hand = computeHandLayout(c);
    const paths = hand.nets.flatMap((n) => n.handPaths ?? []);
    expect(paths).toHaveLength(3);

    // 点「优化图形」= 切到标准图：全部正交，没有斜线
    const std = computeStandardSchematic(c);
    for (const nl of std.nets) {
      for (const s of nl.segs) {
        const diagonal = Math.abs(s.a.x - s.b.x) > 0.5 && Math.abs(s.a.y - s.b.y) > 0.5;
        expect(diagonal).toBe(false);
      }
    }
    expect(std.nets.every((n) => !n.handPaths)).toBe(true);
  });
});
