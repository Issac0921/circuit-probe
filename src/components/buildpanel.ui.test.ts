// @vitest-environment jsdom
// 「我建电路」面板测试：进面板即进「创建电路」；交流源按钮与电阻电容完全同一套样式
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LeftPanel } from "./LeftPanel";
import { solveDC } from "../engine/simulate";
import type { CircuitFile } from "../engine/types";

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const emptyCircuit = (): CircuitFile => ({
  version: 1,
  components: [],
  nets: [{ id: "0", junctions: [] }],
  groundNet: "0",
  uncertain: [],
});

describe("我建电路面板", () => {
  let container: HTMLDivElement;
  let root: Root;
  let entered = 0;
  let added: Array<{ type: string; value?: string }> = [];

  beforeEach(() => {
    entered = 0;
    added = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const c = emptyCircuit();
    act(() => {
      root.render(
        createElement(LeftPanel, {
          circuit: c,
          result: solveDC(c),
          setCircuit: () => {},
          onLoadSample: () => {},
          image: null,
          setImage: () => {},
          questionText: "",
          setQuestionText: () => {},
          issues: [],
          selection: null,
          onSelect: () => {},
          setSampleAnswer: () => {},
          onAddComponent: (type: string, value?: string) => added.push({ type, value }),
          onOpenSketch: () => {},
          onEnterFreeDraw: () => { entered++; },
          onRecordProblem: () => {},
          onRecognized: () => {},
          onNewBlank: () => {},
          savedFlash: null,
        }),
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const clickTab = (label: string) => {
    const btn = [...container.querySelectorAll("button")].find((b) => b.textContent === label);
    expect(btn, `找不到按钮 ${label}`).toBeTruthy();
    act(() => (btn as HTMLButtonElement).click());
  };

  it("点「我建电路」直接进入创建电路模式（拖元件 + 手绘接线二合一）", () => {
    expect(entered).toBe(0);
    clickTab("我建电路");
    expect(entered).toBe(1);
    expect(container.textContent).toContain("创建电路");
    // 老的独立「手绘接线入口」与「按节点连接精确添加」都不再出现
    expect(container.textContent).not.toContain("进入手绘接线模式");
    expect(container.textContent).not.toContain("按节点连接精确添加");
  });

  it("交流电压源 / 交流电流源与电阻电容同一套按钮样式", () => {
    clickTab("我建电路");
    const btn = (key: string) => container.querySelector(`[data-probe-palette="${key}"]`) as HTMLElement;
    const r = btn("R");
    const c = btn("C");
    const vac = btn("V:ac");
    const iac = btn("I:ac");
    expect(r && c && vac && iac).toBeTruthy();
    // class 完全一致 = 长得一样（不再有单独的蓝色卡片）
    expect(vac.className).toBe(r.className);
    expect(iac.className).toBe(c.className);
    // 结构一致：第一行符号、第二行中文名
    expect(vac.textContent).toBe("V∿交流电压源");
    expect(iac.textContent).toBe("I∿交流电流源");
  });

  it("点交流源按钮：带好 AC 参数添加（不是空白电压源）", () => {
    clickTab("我建电路");
    const vac = container.querySelector('[data-probe-palette="V:ac"]') as HTMLButtonElement;
    act(() => vac.click());
    act(() => (container.querySelector('[data-probe-palette="I:ac"]') as HTMLButtonElement).click());
    expect(added).toEqual([
      { type: "V", value: "AC 10V 1kHz 0°" },
      { type: "I", value: "AC 5mA 1kHz 0°" },
    ]);
  });
});
