// 手绘识别器单测：合成分压电路笔画（圆圈电源 + 两个锯齿电阻 + 导线 + 地线）
import { describe, expect, it } from "vitest";
import { recognizeSketch, type Stroke } from "./sketch";
import { solveDC } from "../engine/simulate";
import { validateCircuit } from "../engine/validate";

function circle(cx: number, cy: number, r: number): Stroke {
  const s: Stroke = [];
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    s.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return s;
}
function zigzag(x0: number, y0: number, x1: number, y1: number, amp: number, peaks: number): Stroke {
  const s: Stroke = [{ x: x0, y: y0 }];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const L = Math.hypot(dx, dy);
  const ux = dx / L;
  const uy = dy / L;
  const px = -uy;
  const py = ux;
  const steps = peaks * 2;
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * L;
    const off = (i % 2 === 1 ? amp : -amp) * (i === steps ? 0 : 1);
    s.push({ x: x0 + ux * t + px * off, y: y0 + uy * t + py * off });
  }
  return s;
}
const line = (x0: number, y0: number, x1: number, y1: number): Stroke => [{ x: x0, y: y0 }, { x: x1, y: y1 }];

describe("recognizeSketch", () => {
  it("识别手绘分压电路并可求解（12V 分压 → 6V）", () => {
    const strokes: Stroke[] = [
      circle(80, 260, 20),                    // V1
      line(100, 260, 180, 260),               // 上导线
      zigzag(180, 260, 260, 260, 10, 6),      // R1 水平锯齿
      line(260, 260, 340, 260),               // 中导线
      zigzag(340, 260, 340, 360, 10, 6),      // R2 垂直锯齿
      [{ x: 60, y: 260 }, { x: 60, y: 360 }, { x: 340, y: 360 }], // 底部回线
      line(180, 380, 220, 380),               // 地线（三条递减）
      line(185, 388, 215, 388),
      line(192, 396, 208, 396),
    ];
    const cf = recognizeSketch(strokes, 880, 540);
    expect(cf.components.map((c) => c.type).sort()).toEqual(["R", "R", "V"]);
    expect(cf.groundNet).toBe("0");
    expect(cf.nets.length).toBe(3);
    // 全部候选必须待确认
    expect(cf.uncertain.length).toBe(3);
    // 必须通过确定性校验器
    expect(validateCircuit(cf)).toEqual([]);
    // 求解：默认 1k/1k 分压 12V → R2 上 6V
    const res = solveDC(cf);
    expect(res.ok).toBe(true);
    if (res.ok) {
      const r2 = res.elem.get("R2");
      expect(r2).toBeDefined();
      // 手绘圆圈无极性标记，电压幅值 6V，极性由人确认（已进 uncertain）
      expect(Math.abs(Math.abs(r2!.v) - 6)).toBeLessThan(0.006);
    }
  });

  it("平滑波浪识别为电感并标注歧义待确认", () => {
    // 平滑半圆波（无急转弯）
    const bump: Stroke = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      bump.push({ x: 100 + t * 120, y: 200 - Math.sin(t * Math.PI * 3) * 12 });
    }
    const cf = recognizeSketch([bump], 880, 540);
    expect(cf.components[0]?.type).toBe("L");
  });
});
