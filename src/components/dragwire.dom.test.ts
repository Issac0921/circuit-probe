// @vitest-environment jsdom
// 真实指针事件的手绘接线测试：在 DOM 里按住端口 → 拖 → 松手，检查状态机与电路是否接通
// （用 jsdom + react-dom/client，不依赖浏览器）
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SchematicCanvas } from "./SchematicCanvas";
import { simulate } from "../engine/simulate";
import { validateCircuit } from "../engine/validate";
import type { CircuitFile, ComponentPlacement } from "../engine/types";
import type { LayoutMode } from "../engine/layout";

// jsdom 没有 ResizeObserver / 布局尺寸，给个最小替身，让画布能算出正常视角
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 900 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, value: 560 });
});

const twoComponents = (): CircuitFile => ({
  version: 1,
  components: [
    {
      id: "V1", type: "V", value: "10V",
      pins: [{ net: "n1", xy: [0, 0] }, { net: "n2", xy: [0, 0] }],
      bbox: [0, 0, 0, 0], confidence: 1, source: "user",
    },
    {
      id: "R1", type: "R", value: "1k",
      pins: [{ net: "n3", xy: [0, 0] }, { net: "n4", xy: [0, 0] }],
      bbox: [0, 0, 0, 0], confidence: 1, source: "user",
    },
  ],
  nets: [
    { id: "n1", junctions: [] }, { id: "n2", junctions: [] },
    { id: "n3", junctions: [] }, { id: "n4", junctions: [] },
    { id: "0", junctions: [] },
  ],
  groundNet: "0",
  uncertain: [],
});

describe("创建电路的指针手势（jsdom）", () => {
  let container: HTMLDivElement;
  let root: Root;
  let circuit: CircuitFile = twoComponents();
  let mode: LayoutMode = "auto";

  const render = () => {
    act(() => {
      root.render(
        createElement(SchematicCanvas, {
          circuit,
          setCircuit: (c: CircuitFile) => {
            circuit = c;
            render();
          },
          result: simulate(circuit).result,
          issues: validateCircuit(circuit),
          selection: null,
          onSelect: () => {},
          mode,
          setMode: (m: LayoutMode) => {
            mode = m;
            render();
          },
          showValues: false,
          setShowValues: () => {},
          onDropComponent: () => {},
          onEnterFreeMode: (p: Record<string, ComponentPlacement>) => {
            mode = "free";
            circuit = { ...circuit, layout: { ...(circuit.layout ?? {}), ...p } };
            render();
          },
        }),
      );
    });
  };

  /** 世界坐标 → 屏幕坐标（读画布自己的 transform，和 toWorld 严格互逆） */
  const toScreen = (p: { x: number; y: number }) => {
    const g = container.querySelector("svg > g")!;
    const m = /translate\(([-\d.e]+),([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(
      g.getAttribute("transform") ?? "",
    )!;
    const [tx, ty, k] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return { x: tx + p.x * k, y: ty + p.y * k };
  };

  const pinWorld = (key: string) => {
    const el = container.querySelector(`[data-probe-pin="${key}"]`)!;
    return { x: Number(el.getAttribute("cx")), y: Number(el.getAttribute("cy")) };
  };

  const fire = (type: string, el: Element, at: { x: number; y: number }) => {
    const Ctor = (globalThis as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
    act(() => {
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 0 }));
    });
  };

  beforeEach(() => {
    circuit = twoComponents();
    mode = "auto";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    render();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("按住端口拖一笔、松在另一个端口：接通 + 存下轨迹 + 切到手绘模式", () => {
    // 起点：标准输出，没有手绘轨迹
    expect(container.querySelectorAll("[data-probe-handwire]")).toHaveLength(0);
    const a = pinWorld("V1:0");
    const b = pinWorld("R1:0");

    // 按下端口 → 自动进入手绘接线
    fire("pointerdown", container.querySelector('[data-probe-pin="V1:0"]')!, toScreen(a));
    expect(mode).toBe("free");
    // 进入时把当前坐标锁定：元件一个都没动，按住的端口还在原处（画面不跳）
    expect(Object.keys(circuit.layout ?? {})).toEqual(expect.arrayContaining(["V1", "R1"]));
    expect(pinWorld("V1:0")).toEqual(a);

    // 顺着鼠标拖（歪的）
    const svg = container.querySelector("svg")!;
    const mid1 = toScreen({ x: a.x + 40, y: a.y - 50 });
    const mid2 = toScreen({ x: (a.x + b.x) / 2, y: b.y + 60 });
    fire("pointermove", svg, mid1);
    fire("pointermove", svg, mid2);
    // 拖动过程中能看到这一笔的实时轨迹
    expect(container.querySelector("[data-probe-stroke]")).not.toBeNull();

    // 松手落在 R1 的端口上
    fire("pointerup", svg, toScreen(b));

    expect(circuit.sketchWires).toHaveLength(1);
    const w = circuit.sketchWires![0];
    expect(w.a).toEqual({ id: "V1", idx: 0 });
    expect(w.b).toEqual({ id: "R1", idx: 0 });
    expect(w.pts.length).toBeGreaterThan(2);
    // 连接关系：两个引脚并入同一节点
    expect(circuit.components.find((c) => c.id === "V1")!.pins[0].net).toBe(
      circuit.components.find((c) => c.id === "R1")!.pins[0].net,
    );
    // 松手后预览消失、正式轨迹出现
    expect(container.querySelector("[data-probe-stroke]")).toBeNull();
    expect(container.querySelectorAll("[data-probe-handwire]").length).toBe(1);
  });

  it("松手落在空白处：这一笔作废，电路一点没变", () => {
    const before = JSON.stringify(circuit);
    const a = pinWorld("V1:0");
    fire("pointerdown", container.querySelector('[data-probe-pin="V1:0"]')!, toScreen(a));
    const svg = container.querySelector("svg")!;
    fire("pointermove", svg, toScreen({ x: a.x + 60, y: a.y + 90 }));
    fire("pointerup", svg, toScreen({ x: a.x + 90, y: a.y + 120 }));
    expect(circuit.sketchWires ?? []).toHaveLength(0);
    // layout 会因为「进入手绘模式」被锁定坐标，但连接关系必须一模一样
    expect(JSON.stringify(circuit.components)).toBe(JSON.stringify(JSON.parse(before).components));
  });

  it("只点一下端口不拖：不产生任何连接（点—点自动连线已移除），只提示正确手势", () => {
    const a = pinWorld("V1:0");
    const b = pinWorld("R1:0");
    fire("pointerdown", container.querySelector('[data-probe-pin="V1:0"]')!, toScreen(a));
    fire("pointerup", container.querySelector("svg")!, toScreen(a));
    fire("pointerdown", container.querySelector('[data-probe-pin="R1:0"]')!, toScreen(b));
    fire("pointerup", container.querySelector("svg")!, toScreen(b));
    expect(circuit.sketchWires ?? []).toHaveLength(0);
    // 网表一点没动：还是各自独立的两个节点
    expect(circuit.components.find((c) => c.id === "V1")!.pins[0].net).not.toBe(
      circuit.components.find((c) => c.id === "R1")!.pins[0].net,
    );
    expect(container.textContent).toContain("接线要按住端口往另一个端口拖一笔");
  });

  it("创建电路里拖元件身体：位置跟着鼠标走，已接的导线端点咬住端口", () => {
    // 先画一笔，让 V1 与 R1 之间有手绘导线
    const a = pinWorld("V1:0");
    const b = pinWorld("R1:0");
    fire("pointerdown", container.querySelector('[data-probe-pin="V1:0"]')!, toScreen(a));
    const svg = container.querySelector("svg")!;
    fire("pointermove", svg, toScreen({ x: a.x + 40, y: a.y - 30 }));
    fire("pointerup", svg, toScreen(b));
    expect(circuit.sketchWires).toHaveLength(1);

    // 现在拖 V1 的身体（不再锁死在标准位置）
    const before = circuit.layout!.V1;
    const bodyEl = [...container.querySelectorAll("g[style]")].find((g) =>
      (g.textContent ?? "").includes("V1"),
    )!;
    fire("pointerdown", bodyEl, toScreen(before));
    fire("pointermove", svg, toScreen({ x: before.x - 30, y: before.y + 40 }));
    fire("pointerup", svg, toScreen({ x: before.x - 30, y: before.y + 40 }));

    const after = circuit.layout!.V1;
    expect(after.x).not.toBe(before.x);
    expect(after.y).not.toBe(before.y);

    // 手绘导线的起点 = V1 端口的新位置（端点锚定，线不会脱开）
    const wire = container.querySelector("[data-probe-handwire]")!;
    const d = wire.getAttribute("d")!;
    const newPin = pinWorld("V1:0");
    expect(d.startsWith(`M ${Math.round(newPin.x * 10) / 10} ${Math.round(newPin.y * 10) / 10}`)).toBe(true);
    // 连接关系没变
    expect(circuit.components.find((c) => c.id === "V1")!.pins[0].net).toBe(
      circuit.components.find((c) => c.id === "R1")!.pins[0].net,
    );
  });

  it("点「优化图形」：回到标准输出，手绘轨迹从画面上消失（但网表不变）", () => {
    const a = pinWorld("V1:0");
    const b = pinWorld("R1:0");
    fire("pointerdown", container.querySelector('[data-probe-pin="V1:0"]')!, toScreen(a));
    const svg = container.querySelector("svg")!;
    fire("pointermove", svg, toScreen({ x: a.x + 30, y: a.y - 40 }));
    fire("pointerup", svg, toScreen(b));
    expect(container.querySelectorAll("[data-probe-handwire]")).toHaveLength(1);

    const netBefore = JSON.stringify(circuit.components.map((c) => c.pins.map((p) => p.net)));
    const btn = [...container.querySelectorAll("button")].find((x) => x.textContent === "优化图形")!;
    act(() => (btn as HTMLButtonElement).click());

    expect(mode).toBe("auto");
    expect(container.querySelectorAll("[data-probe-handwire]")).toHaveLength(0);
    // 连接关系一点没动：优化只换画法，不改电路
    expect(JSON.stringify(circuit.components.map((c) => c.pins.map((p) => p.net)))).toBe(netBefore);
    // 轨迹仍然存着，切回手绘接线还能看到
    expect(circuit.sketchWires).toHaveLength(1);
  });
});
