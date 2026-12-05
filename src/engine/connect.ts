// 端口占用 / 悬空统计（纯函数，便于单测）
// v7：连线方式统一为「按住端口拖出一笔」（engine/handwire.ts）。
//     这里只留渲染与校验需要的统计：一个端口算不算连上了、图里还剩几个未连端口。
import type { CircuitFile } from "./types";

export function pinCountByNet(circuit: CircuitFile): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of circuit.components) {
    for (const p of c.pins) m.set(p.net, (m.get(p.net) ?? 0) + 1);
  }
  return m;
}

/** 某个端口是否已经连上了（同节点上还有别的引脚；参考地永远算连上） */
export function isPortWired(circuit: CircuitFile, net: string): boolean {
  if (net === circuit.groundNet) return true;
  return (pinCountByNet(circuit).get(net) ?? 0) >= 2;
}

export function danglingPortCount(circuit: CircuitFile): number {
  return circuit.components.reduce(
    (n, c) => n + c.pins.filter((p) => !isPortWired(circuit, p.net)).length,
    0,
  );
}
