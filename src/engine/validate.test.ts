// 校验器单测：每条规则都要能抓出来，且通过样本不得误报
import { describe, it, expect } from "vitest";
import { validateCircuit } from "./validate";
import { SAMPLES } from "./samples";
import { SAMPLE_IMAGES } from "../recognition/sampleImages";
import type { CircuitFile } from "./types";

function base(): CircuitFile {
  return structuredClone(SAMPLES[0].circuit);
}

describe("确定性校验器", () => {
  it("内置样本（含识别样本图）全部通过校验", () => {
    for (const s of SAMPLES) {
      expect(validateCircuit(s.circuit), s.name).toEqual([]);
    }
    for (const s of SAMPLE_IMAGES) {
      expect(validateCircuit(s.circuit), s.name).toEqual([]);
    }
  });

  it("元件 id 重复 → 标红", () => {
    const c = base();
    c.components[1].id = c.components[0].id;
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.message.includes("重复"))).toBe(true);
  });

  it("groundNet 缺失或不存在 → 标红", () => {
    const c = base();
    c.groundNet = "nope";
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.kind === "ground")).toBe(true);
  });

  it("pin 接到 nets 中不存在的节点 → 标红", () => {
    const c = base();
    c.components[0].pins[0].net = "ghost";
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.message.includes("不在 nets"))).toBe(true);
  });

  it("节点只接 1 个引脚 → 断线标红", () => {
    const c = base();
    c.nets.push({ id: "nx", junctions: [] });
    c.components[0].pins[0].net = "nx"; // nx 只有 V1 一端
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.target === "nx" && i.message.includes("断开的"))).toBe(true);
  });

  it("节点一个引脚都没接（默认「地」占位）→ 不算错，不拦", () => {
    const c = base();
    c.nets.push({ id: "spare", junctions: [] });
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.target === "spare")).toBe(false);
  });

  it("数值无法解析 → 标红，不许猜", () => {
    const c = base();
    c.components[1].value = "大概十千欧";
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.target === "R1" && i.message.includes("无法解析"))).toBe(true);
  });

  it("区分 m(毫) 与 meg(兆)：合法写法不误报", () => {
    const c = base();
    c.components[1].value = "1meg";
    c.components[2].value = "1m";
    expect(validateCircuit(c)).toEqual([]);
  });

  it("自环（pin1 与 pin2 同网）→ 标红", () => {
    const c = base();
    c.components[1].pins[1].net = c.components[1].pins[0].net;
    const issues = validateCircuit(c);
    expect(issues.some((i) => i.target === "R1" && i.message.includes("自环"))).toBe(true);
  });
});
