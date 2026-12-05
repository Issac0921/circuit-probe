// 画布渲染冒烟测试：真的把 SVG 渲染出来，检查教材画法是否落地
// （用 react-dom/server 渲染，不依赖浏览器）
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SchematicCanvas } from "./SchematicCanvas";
import { simulate } from "../engine/simulate";
import type { CircuitFile } from "../engine/types";
import { SAMPLES } from "../engine/samples";

function render(circuit: CircuitFile): string {
  const html = renderToStaticMarkup(
    createElement(SchematicCanvas, {
      circuit,
      setCircuit: () => {},
      result: simulate(circuit).result,
      issues: [],
      selection: null,
      onSelect: () => {},
      mode: "auto",
      setMode: () => {},
      showValues: false,
      setShowValues: () => {},
      onDropComponent: () => {},
    }),
  );
  return html;
}

const sample = (kw: string): CircuitFile => {
  const s = SAMPLES.find((x) => x.name.includes(kw));
  if (!s) throw new Error(`找不到样本 ${kw}`);
  return s.circuit;
};

describe("画布渲染（教材画法）", () => {
  it("电阻用锯齿折线，不再用方框", () => {
    const html = render(sample("电阻分压"));
    expect(html).toContain("<svg");
    // 锯齿折线坐标
    expect(html).toContain("-11.5,-7");
    expect(html).toContain("6.5,-7 11,7 14,0"); // 锯齿尾部，确认折线真的画了
    // 不再出现代表 IEC 方框的圆角矩形（rx="1"）
    expect(html).not.toContain('rx="1"');
  });

  it("电感用四个半圆线圈", () => {
    const html = render(sample("RL 一阶"));
    const arcs = (html.match(/A 4 4 0 0 1/g) ?? []).length;
    expect(arcs).toBeGreaterThanOrEqual(4);
  });

  it("拐点不画节点圆点，只有交汇处才画", () => {
    const html = render(sample("电阻分压"));
    // 圆点用 r="2.6" 的实心 circle 表示；分压电路只有“地母线接出地符号”这一处真三岔口
    const dots = (html.match(/r="2\.6"/g) ?? []).length;
    expect(dots).toBe(1);
  });

  it("有悬空端口时给出未连端口提示", () => {
    const dangling: CircuitFile = {
      version: 1,
      components: [
        {
          id: "R1",
          type: "R",
          value: "1k",
          pins: [
            { net: "n1", xy: [0, 0] },
            { net: "n2", xy: [0, 0] },
          ],
          bbox: [0, 0, 0, 0],
          confidence: 1,
          source: "user",
        },
      ],
      nets: [
        { id: "n1", junctions: [] },
        { id: "n2", junctions: [] },
        { id: "0", junctions: [] },
      ],
      groundNet: "0",
      uncertain: [],
    };
    const html = render(dangling);
    expect(html).toContain("未连端口 2");
    // 悬空端口画红色虚线圈
    expect(html).toContain('stroke-dasharray="2.5 2.5"');
  });

  it("工具栏有「优化图形」按钮", () => {
    expect(render(sample("电阻分压"))).toContain("优化图形");
  });
});
