/**
 * 参考地自动补齐
 * ---------------------------------------------------------------
 * 教科书题目里的回路常常不画接地符号（比如「V 与 R 串联成环」），
 * 但 CircuitJS1 必须有且只有一个参考节点。以前的处理是：
 *   groundNet 是个空占位节点 → 校验器判「地只接了 0 个引脚」→ 整图被拦下，
 * 用户明明连得很完整却解不了。
 *
 * 现在改成：空的地占位节点不算错，而是自动把最合适的节点接为参考地，
 * 并明确告诉用户接到了哪一端（这一步只选参考点，不改任何连接关系）。
 */
import { mergeNets } from "./layout";
import type { CircuitFile } from "./types";

export interface GroundFix {
  /** 被并入地的节点 id */
  net: string;
  /** 人话说明：接到了哪个元件的哪一端 */
  reason: string;
}

/** 每个节点上挂了多少个引脚 */
export function pinCounts(c: CircuitFile): Map<string, number> {
  const m = new Map<string, number>();
  for (const comp of c.components) {
    for (const p of comp.pins) m.set(p.net, (m.get(p.net) ?? 0) + 1);
  }
  return m;
}

/** 节点在画面上有多靠下（用引脚归一化坐标的均值；没有坐标时算 0） */
function netDepth(c: CircuitFile, net: string): number {
  let sum = 0;
  let n = 0;
  for (const comp of c.components) {
    for (const p of comp.pins) {
      if (p.net !== net) continue;
      sum += p.xy?.[1] ?? 0;
      n++;
    }
  }
  return n > 0 ? sum / n : 0;
}

/**
 * 选出最适合当参考地的节点；已经接好地就返回 null。
 * 优先级：电压源负端 → 电流源电流流出端 → 引脚最多且最靠下的节点。
 */
export function pickGroundNet(c: CircuitFile): GroundFix | null {
  if (c.components.length === 0) return null;
  const deg = pinCounts(c);
  // 地已经真的接到东西上了：不动
  if ((deg.get(c.groundNet) ?? 0) > 0) return null;

  // 刚拖入的孤立单元件（所有节点度数均 <= 1，尚未开始连线）：不提前强行接地，避免打断搭图
  const hasAnyConnection = [...deg.values()].some((d) => d >= 2);
  if (!hasAnyConnection) return null;

  const ok = (net: string | undefined): net is string =>
    !!net && net !== c.groundNet && (deg.get(net) ?? 0) > 0;

  // 1) 电压源负端（pin2 为负端）：最符合「把电源下端接地」的教材习惯
  for (const comp of c.components) {
    if (comp.type !== "V" || comp.pins.length !== 2) continue;
    const neg = comp.pins[1]?.net;
    if (ok(neg)) return { net: neg, reason: `电压源 ${comp.id} 的负端` };
  }

  // 2) 电流源：电流流出端（pin1 按“流入端”约定，故取 pin2）
  for (const comp of c.components) {
    if (comp.type !== "I" || comp.pins.length !== 2) continue;
    const out = comp.pins[1]?.net;
    if (ok(out)) return { net: out, reason: `电流源 ${comp.id} 的流出端` };
  }

  // 3) 兜底：引脚最多、其次画面最靠下的节点
  const cands = [...deg.entries()].filter(([id, d]) => id !== c.groundNet && d > 0);
  if (cands.length === 0) return null;
  cands.sort((a, b) => b[1] - a[1] || netDepth(c, b[0]) - netDepth(c, a[0]) || a[0].localeCompare(b[0]));
  const [net, d] = cands[0];
  return { net, reason: `引脚最多的节点 ${net}（${d} 个引脚）` };
}

/**
 * 若参考地悬空，则把最合适的节点并入地。
 * 只改「哪个节点是 0 V」，不增删任何元件、不改元件之间的连接。
 */
export function ensureGround(c: CircuitFile): { circuit: CircuitFile; fix: GroundFix | null } {
  try {
    const fix = pickGroundNet(c);
    if (!fix) return { circuit: c, fix: null };
    return { circuit: mergeNets(c, fix.net, c.groundNet), fix };
  } catch {
    // 任何异常都不该让「补地」这一步把整张图搞挂：原样返回，交给校验器去报
    return { circuit: c, fix: null };
  }
}
