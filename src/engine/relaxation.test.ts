// 弛豫时间 τ：用教材数值钉住 MNA 求 R_eq 的口径（RC / RL / RLC 串并联）
import { describe, it, expect } from "vitest";
import { computeRelaxation } from "./relaxation";
import { SAMPLES } from "./samples";

const byName = (kw: string) => {
  const s = SAMPLES.find((x) => x.name.includes(kw));
  if (!s) throw new Error(`找不到样本：${kw}`);
  return s;
};

function tauOf(kw: string): number {
  const r = computeRelaxation(byName(kw).circuit);
  if (!r.ok) throw new Error(`${kw} 求 τ 失败：${r.reason}`);
  return r.tau;
}

const close = (a: number, b: number) => Math.abs(a - b) / Math.abs(b) < 0.02;

describe("弛豫时间 τ", () => {
  it("RC：τ = R_eq·C = 1k × 1u = 1 ms", () => {
    expect(close(tauOf("样本5"), 1e-3)).toBe(true);
  });

  it("RL：τ = L/R_eq = 10m / 1k = 10 µs", () => {
    expect(close(tauOf("样本12"), 10e-6)).toBe(true);
  });

  it("RLC 串联：τ = 2L/R_eq = 2×10m / 100 = 0.2 ms", () => {
    expect(close(tauOf("样本13"), 0.2e-3)).toBe(true);
  });

  it("RLC 并联：τ = 2·R_eq·C = 2×200 × 1u = 0.4 ms", () => {
    expect(close(tauOf("样本14"), 0.4e-3)).toBe(true);
  });

  it("无储能元件时明确说明原因", () => {
    const r = computeRelaxation(byName("样本1").circuit);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("没有电容或电感");
  });
});
