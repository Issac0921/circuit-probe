import { describe, expect, it } from "vitest";
import { SAMPLES } from "../engine/samples";
import { decodeCircuitShare, encodeCircuitShare } from "./share";

describe("URL 分享链接编解码 (#c=)", () => {
  it("无损往返编解码电路网表与预选元件", () => {
    const sample = SAMPLES[8].circuit; // NPN 共射放大
    const hash = encodeCircuitShare(sample, "Q1");
    expect(hash.startsWith("#c=")).toBe(true);

    const decoded = decodeCircuitShare(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.selectedCompId).toBe("Q1");
    expect(decoded!.circuit.groundNet).toBe(sample.groundNet);
    expect(decoded!.circuit.components.map((c) => [c.id, c.type, c.value, c.pins.map((p) => p.net)])).toEqual(
      sample.components.map((c) => [c.id, c.type, c.value, c.pins.map((p) => p.net)]),
    );
  });

  it("损坏或非法 hash 返回 null 而不抛异常", () => {
    expect(decodeCircuitShare("")).toBeNull();
    expect(decodeCircuitShare("#c=not_valid_base64!!!")).toBeNull();
  });
});
