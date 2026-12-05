// 手绘接线的界面冒烟测试（react-dom/server，不依赖浏览器）
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SchematicCanvas } from "./SchematicCanvas";
import { simulate } from "../engine/simulate";
import { validateCircuit } from "../engine/validate";
import type { CircuitFile } from "../engine/types";

/** V1 与 R1 用两根「歪的」手绘导线接成回路 */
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
    layout: { V1: { x: 160, y: 240, rot: 90 }, R1: { x: 400, y: 240, rot: 90 } },
    sketchWires: [
      {
        id: "w1", a: { id: "V1", idx: 0 }, b: { id: "R1", idx: 0 },
        pts: [{ x: 160, y: 216 }, { x: 210, y: 180 }, { x: 280, y: 214 }, { x: 340, y: 176 }, { x: 400, y: 216 }],
      },
      {
        id: "w2", a: { id: "V1", idx: 1 }, b: { id: "R1", idx: 1 },
        pts: [{ x: 160, y: 264 }, { x: 240, y: 306 }, { x: 330, y: 322 }, { x: 400, y: 264 }],
      },
    ],
  };
}

function render(circuit: CircuitFile, mode: "auto" | "free"): string {
  return renderToStaticMarkup(
    createElement(SchematicCanvas, {
      circuit,
      setCircuit: () => {},
      result: simulate(circuit).result,
      issues: validateCircuit(circuit),
      selection: null,
      onSelect: () => {},
      mode,
      setMode: () => {},
      showValues: false,
      setShowValues: () => {},
      onDropComponent: () => {},
    }),
  );
}

const handPaths = (html: string): string[] =>
  [...html.matchAll(/data-probe-handwire="[^"]*" d="([^"]*)"/g)].map((m) => m[1]);

describe("手绘接线在界面上看得见", () => {
  it("手绘模式按用户轨迹画线（平滑曲线，不是正交折线）", () => {
    const html = render(loopCircuit(), "free");
    const paths = handPaths(html);
    expect(paths).toHaveLength(2);
    // 三次贝塞尔 = 手绘笔触；正交走线是 polyline/line，不会出现 C 段
    expect(paths.every((d) => d.includes(" C "))).toBe(true);
    expect(paths[0].startsWith("M 160 216")).toBe(true);
  });

  it("同一张图切到标准输出后，手绘轨迹不再参与渲染（一键变教材图）", () => {
    const html = render(loopCircuit(), "auto");
    expect(handPaths(html)).toHaveLength(0);
    expect(html).toContain("优化图形");
  });

  it("工具栏只有「标准输出 / 创建电路」两个模式，旧的自由草图与点—点连线已移除", () => {
    const html = render(loopCircuit(), "free");
    expect(html).toContain("创建电路");
    expect(html).toContain("创建电路 · 拖元件摆位 + 手绘接线");
    expect(html).toContain("按住端口拖出导线");
    // 不再有独立的「手绘接线 / 自由草图」按钮
    expect(html).not.toContain(">手绘接线<");
    expect(html).not.toContain(">自由草图<");
    expect(html).not.toContain("点端口→点端口");
  });

  it("每个端口都有可按住拖拽的热区（出线数量由器件端口数决定）", () => {
    const html = render(loopCircuit(), "free");
    const pins = html.match(/data-probe-pin="/g) ?? [];
    expect(pins).toHaveLength(4); // V1 两个 + R1 两个
  });

  it("手绘接线不影响求解：回路照样解出 10V / 10mA", () => {
    const c = loopCircuit();
    const r = simulate(c).result;
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.elem.get("R1")!.v).toBeCloseTo(10, 6);
      expect(Math.abs(r.elem.get("R1")!.i)).toBeCloseTo(0.01, 6);
    }
  });
});
