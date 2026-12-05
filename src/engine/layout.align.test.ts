import { describe, expect, it } from "vitest";
import { computeStandardSchematic } from "./standardSchematic";
import { SAMPLES } from "./samples";
import type { CircuitFile, ComponentType } from "./types";

function cmp(id: string, type: ComponentType, value: string, nets: string[]) {
  return {
    id,
    type,
    value,
    pins: nets.map((n) => ({ net: n, xy: [0, 0] as [number, number] })),
    bbox: [0, 0, 1, 1] as [number, number, number, number],
    confidence: 1,
    source: "user" as const,
  };
}

/** V1(12V) — R1 — R2 的串联回路：就是「优化后电阻往下一截」那张图 */
const series: CircuitFile = {
  version: 1,
  components: [
    cmp("V1", "V", "12V", ["0", "n1"]),
    cmp("R1", "R", "10k", ["n1", "n2"]),
    cmp("R2", "R", "10k", ["n2", "0"]),
  ],
  nets: ["0", "n1", "n2"].map((id) => ({ id, name: id === "0" ? "地" : undefined, junctions: [] })),
  groundNet: "0",
  uncertain: [],
};

const busY = (layout: ReturnType<typeof computeStandardSchematic>, net: string) =>
  layout.nets.find((n) => n.id === net)!.segs[0].a.y;

describe("横放电阻必须和导线在同一条直线上", () => {
  const L = computeStandardSchematic(series);
  const r1 = L.comps.find((c) => c.comp.id === "R1")!;

  it("R1 两个引脚都落在自己节点的母线上", () => {
    expect(r1.pins[0].y).toBe(busY(L, "n1"));
    expect(r1.pins[1].y).toBe(busY(L, "n2"));
  });

  it("R1 两端没有竖向短桩（以前是把母线抬到元件上方 32px 造成的）", () => {
    const stubs = L.nets
      .flatMap((n) => n.segs)
      .filter(
        (s) =>
          s.a.x === s.b.x &&
          Math.abs(s.a.y - s.b.y) > 0 &&
          Math.abs(s.a.y - s.b.y) < 40 &&
          (s.a.x === r1.pins[0].x || s.a.x === r1.pins[1].x),
      );
    expect(stubs).toEqual([]);
  });

  it("整张图仍是矩形回路：上下两条母线水平、两侧竖直", () => {
    expect(busY(L, "n1")).toBe(busY(L, "n2")); // 顶部一条直线
    expect(busY(L, "0")).toBeGreaterThan(busY(L, "n1")); // 地在下方
  });
});

describe("内置样本：横放的无源元件也都不许吊在半空", () => {
  it("每个 R/L/C/V/I 至少有一个引脚在自己节点的母线上", () => {
    const bad: string[] = [];
    for (const s of SAMPLES) {
      const L = computeStandardSchematic(s.circuit);
      for (const cl of L.comps) {
        const t = cl.comp.type;
        if (!["R", "L", "C", "V", "I"].includes(t)) continue;
        const onBus = cl.comp.pins.some((p, i) => {
          const nl = L.nets.find((n) => n.id === p.net);
          if (!nl) return false;
          return nl.segs.some(
            (sg) =>
              (sg.a.y === sg.b.y && Math.abs(sg.a.y - cl.pins[i].y) < 0.51) ||
              (sg.a.x === sg.b.x && Math.abs(sg.a.x - cl.pins[i].x) < 0.51),
          );
        });
        if (!onBus) bad.push(`${s.name}/${cl.comp.id}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
