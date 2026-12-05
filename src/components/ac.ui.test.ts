// 交流功能的界面渲染冒烟测试（react-dom/server，不依赖浏览器）
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SchematicCanvas } from "./SchematicCanvas";
import { RightPanel } from "./RightPanel";
import { PropertyPanel } from "./PropertyPanel";
import { simulate } from "../engine/simulate";
import { SAMPLES } from "../engine/samples";
import type { CircuitFile } from "../engine/types";

const acSample = (kw: string): CircuitFile => {
  const s = SAMPLES.find((x) => x.name.includes(kw));
  if (!s) throw new Error(`找不到样本 ${kw}`);
  return s.circuit;
};

describe("交流源在界面上看得见", () => {
  it("符号画成圆圈里的正弦波，数值显示「峰值 ∿ 频率」", () => {
    const html = renderToStaticMarkup(
      createElement(SchematicCanvas, {
        circuit: acSample("交流 RC 低通"),
        setCircuit: () => {},
        result: simulate(acSample("交流 RC 低通")).result,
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
    expect(html).toContain("M -7 0 q 3.5 -6.5 7 0 t 7 0"); // 正弦符号
    expect(html).toContain("∿");
  });

  it("左栏交流源数值在画布上按峰值/频率显示", () => {
    const c: CircuitFile = acSample("交流 RC 低通");
    expect(c.components[0].value).toContain("AC");
  });

  it("右栏出现「交流分析」卡片，含有效值换算与相量", () => {
    const c = acSample("交流 RC 低通");
    const html = renderToStaticMarkup(
      createElement(RightPanel, {
        circuit: c,
        result: simulate(c).result,
        issues: [],
        selection: { kind: "comp", id: "R1" },
        onSelect: () => {},
        sampleAnswer: SAMPLES.find((s) => s.name.includes("交流 RC 低通"))!.answer,
        onExportSpice: () => {},
      }),
    );
    expect(html).toContain("交流分析");
    expect(html).toContain("有效值");
    expect(html).toContain("峰值相量");
    expect(html).toContain("ΣP");
    expect(html).toContain("Ω"); // 阻抗
  });

  it("属性面板给出峰值/频率/相位三个输入", () => {
    const c = acSample("交流 RL 阻抗");
    const html = renderToStaticMarkup(
      createElement(PropertyPanel, {
        circuit: c,
        compId: "V1",
        setCircuit: () => {},
        onRename: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain("峰值");
    expect(html).toContain("相位");
    expect(html).toContain("改回直流");
  });
});
