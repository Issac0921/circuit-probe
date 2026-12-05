// 电路图排版：自动排版（分层 + 车道走线）与手动排版（拖拽位置 + 正交走线），纯函数
// 坐标单位 px，栅格 8；所有走线只走水平/垂直线段，渲染层负责圆角与节点圆点
import type { CircuitComponent, CircuitFile, ComponentType } from "./types";

export type Pt = { x: number; y: number };
export type Rot = 0 | 90 | 180 | 270;
// auto  = 标准输出：仅由拓扑决定的教材规范图
// free  = 创建电路：元件位置保持用户摆的样子，导线按用户拖出来的轨迹画（唯一的手动接线方式）；
//         点「优化图形」再切成 auto，由标准电路图模块重排
// photo = 按识别原图 bbox 对照查看（只看，不改接线）
// manual 仅作引擎内部的排班兜底（computeManualLayout），UI 已不再暴露这个模式
export type LayoutMode = "auto" | "manual" | "photo" | "free";

export interface CompLayout {
  comp: CircuitComponent;
  center: Pt;
  rot: Rot;
  pins: Pt[];
  hw: number; // 半宽（含引线）
  hh: number; // 半高（含引线）
  /** 标号落点（避让导线/其它标签后得到）；缺省时渲染层用中心下方 */
  labelAt?: Pt;
  labelAnchor?: "start" | "middle" | "end";
}

export interface WireSeg {
  a: Pt;
  b: Pt;
}

export interface NetLayout {
  id: string;
  segs: WireSeg[];
  isGround: boolean;
  /** 接地符号的落点（地网才有） */
  groundPt?: Pt;
  /** 节点名的落点（自动排版时挑不压元件的位置） */
  labelAt: Pt;
  /** 电压标签的对齐方式 */
  labelAnchor: "start" | "end" | "middle";
  /** 手绘导线的原始折线（只有手绘模式才有；渲染层用平滑路径重画，不走 segs） */
  handPaths?: Pt[][];
  /** 手绘导线接在另一根导线上的落点（T 形接入必须打实心圆点，否则会被看成“交叉不连”） */
  handDots?: Pt[];
}

export interface Layout {
  mode: LayoutMode;
  comps: CompLayout[];
  nets: NetLayout[];
  bounds: { x0: number; y0: number; x1: number; y1: number };
}

export const GRID = 8;
const COL_DX = 168;
const ROW_DY = 108;
const X0 = 90;
const Y0 = 90;
const REACH = 24;

// ---------- 符号几何（局部坐标，pin1 在 −x 侧） ----------
export function pinOffsets(type: ComponentType): Pt[] {
  if (type === "E" || type === "G") {
    return [{ x: -24, y: 0 }, { x: 24, y: 0 }, { x: -6, y: -20 }, { x: 6, y: -20 }];
  }
  if (type === "OPAMP") {
    return [{ x: 31, y: 0 }, { x: -31, y: -5 }, { x: -31, y: 5 }];
  }
  if (type === "NPN" || type === "PNP") {
    return [{ x: -26, y: 0 }, { x: 10, y: -20 }, { x: 10, y: 20 }];
  }
  return [{ x: -REACH, y: 0 }, { x: REACH, y: 0 }];
}

export function rotPt(p: Pt, rot: Rot): Pt {
  switch (rot) {
    case 90: return { x: -p.y, y: p.x };
    case 180: return { x: -p.x, y: -p.y };
    case 270: return { x: p.y, y: -p.x };
    default: return p;
  }
}

export function pinPoints(type: ComponentType, center: Pt, rot: Rot): Pt[] {
  return pinOffsets(type).map((o) => {
    const r = rotPt(o, rot);
    return { x: center.x + r.x, y: center.y + r.y };
  });
}

export function bodyExtent(type: ComponentType, rot: Rot): { hw: number; hh: number } {
  const base: Record<ComponentType, { hw: number; hh: number }> = {
    R: { hw: REACH, hh: 11 },
    C: { hw: REACH, hh: 12 },
    L: { hw: REACH, hh: 11 },
    V: { hw: REACH, hh: 13 },
    I: { hw: REACH, hh: 13 },
    E: { hw: REACH, hh: 24 },
    G: { hw: REACH, hh: 24 },
    H: { hw: REACH, hh: 24 },
    F: { hw: REACH, hh: 24 },
    OPAMP: { hw: 34, hh: 22 },
    D: { hw: REACH, hh: 10 },
    NPN: { hw: 30, hh: 26 },
    PNP: { hw: 30, hh: 26 },
  };
  const b = base[type];
  return rot === 90 || rot === 270 ? { hw: b.hh, hh: b.hw } : b;
}

export function collectNetIds(c: CircuitFile): string[] {
  const set = new Set<string>();
  for (const n of c.nets) set.add(n.id);
  for (const comp of c.components) for (const p of comp.pins) set.add(p.net);
  if (c.groundNet) set.add(c.groundNet);
  return [...set];
}

const snap = (v: number) => Math.round(v / GRID) * GRID;

// ---------- 自动排版 ----------
function autoCenters(circuit: CircuitFile): {
  centers: Map<string, Pt>;
  rots: Map<string, Rot>;
  laneY: Map<string, number>;
  groundY: number;
} {
  const netIds = collectNetIds(circuit);
  const ground = circuit.groundNet;
  const laneY = new Map<string, number>();
  const colOf = new Map<string, number>();
  let groundY = 0;

  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (const comp of circuit.components) {
    const nets = comp.pins.map((p) => p.net);
    if (comp.type === "OPAMP") {
      link(nets[1], nets[0]);
      link(nets[2], nets[0]);
    } else if (comp.type === "NPN" || comp.type === "PNP") {
      link(nets[0], nets[1]);
      link(nets[0], nets[2]);
    } else if (nets.length >= 2) {
      link(nets[0], nets[1]);
    }
  }

  // 电源轨作为第 0 列
  const rails = new Set<string>();
  for (const comp of circuit.components) {
    if (comp.type === "V" && comp.pins[0].net !== ground) rails.add(comp.pins[0].net);
    if (comp.type === "V" && comp.pins[1].net !== ground && comp.pins[0].net === ground) {
      rails.add(comp.pins[1].net);
    }
  }
  if (rails.size === 0) {
    let best: string | null = null;
    for (const id of netIds) {
      if (id === ground) continue;
      if (!best || (adj.get(id)?.size ?? 0) > (adj.get(best)?.size ?? 0)) best = id;
    }
    if (best) rails.add(best);
  }
  const queue: string[] = [];
  for (const r of rails) { colOf.set(r, 0); queue.push(r); }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const col = colOf.get(cur)!;
    for (const nb of adj.get(cur) ?? []) {
      if (nb === ground) continue;
      if (!colOf.has(nb)) { colOf.set(nb, col + 1); queue.push(nb); }
    }
  }
  let maxCol = 0;
  for (const col of colOf.values()) maxCol = Math.max(maxCol, col);
  for (const id of netIds) if (id !== ground && !colOf.has(id)) colOf.set(id, maxCol + 1);

  // 到地距离（同列排序用）
  const distG = new Map<string, number>();
  {
    const q: string[] = [ground];
    distG.set(ground, 0);
    while (q.length > 0) {
      const cur = q.shift()!;
      for (const nb of adj.get(cur) ?? []) {
        if (!distG.has(nb)) { distG.set(nb, distG.get(cur)! + 1); q.push(nb); }
      }
    }
  }

  const byCol = new Map<number, string[]>();
  for (const [id, col] of colOf) {
    if (!byCol.has(col)) byCol.set(col, []);
    byCol.get(col)!.push(id);
  }
  for (const ids of byCol.values()) {
    ids.sort((a, b) => (distG.get(a) ?? 99) - (distG.get(b) ?? 99) || a.localeCompare(b));
    ids.forEach((id, i) => laneY.set(id, Y0 + i * ROW_DY));
  }
  // 两轮重心法减少交叉
  for (let round = 0; round < 3; round++) {
    const next = new Map<string, number>();
    for (const id of laneY.keys()) {
      const nbs = [...(adj.get(id) ?? [])].filter((n) => laneY.has(n));
      if (nbs.length > 0) next.set(id, nbs.reduce((s, n) => s + laneY.get(n)!, 0) / nbs.length);
    }
    for (const [id, y] of next) laneY.set(id, y);
    for (const ids of byCol.values()) {
      ids.sort((a, b) => (laneY.get(a)! - laneY.get(b)!) || a.localeCompare(b));
      ids.forEach((id, i) => laneY.set(id, Y0 + i * ROW_DY));
    }
  }
  const maxY = Math.max(Y0, ...laneY.values());
  groundY = maxY + 88;

  const anchorX = (net: string, fb: number) =>
    net === ground ? fb : X0 + (colOf.get(net) ?? maxCol + 1) * COL_DX;
  const anchorY = (net: string) => (net === ground ? groundY : laneY.get(net) ?? Y0);

  const centers = new Map<string, Pt>();
  const rots = new Map<string, Rot>();
  for (const c of circuit.components) {
    const n = c.pins.map((p) => p.net);
    const pt = (net: string, fb = 0): Pt => ({ x: anchorX(net, fb), y: anchorY(net) });
    let center: Pt;
    let rot: Rot;
    if (c.type === "OPAMP") {
      const o = pt(n[0]);
      const i = { x: (pt(n[1]).x + pt(n[2]).x) / 2, y: (pt(n[1]).y + pt(n[2]).y) / 2 };
      center = { x: (o.x + i.x) / 2, y: (o.y + i.y) / 2 };
      rot = Math.abs(o.x - i.x) >= Math.abs(o.y - i.y) ? 0 : 90;
    } else if (c.type === "NPN" || c.type === "PNP") {
      const b = pt(n[0]);
      const cm = { x: (pt(n[1]).x + pt(n[2]).x) / 2, y: (pt(n[1]).y + pt(n[2]).y) / 2 };
      center = { x: (b.x + cm.x) / 2, y: (b.y + cm.y) / 2 };
      rot = Math.abs(cm.x - b.x) >= Math.abs(cm.y - b.y) ? 0 : 90;
    } else {
      const a = pt(n[0], X0 + (colOf.get(n[1]) ?? 0) * COL_DX);
      const b = pt(n[1], X0 + (colOf.get(n[0]) ?? 0) * COL_DX);
      center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      rot = Math.abs(a.x - b.x) >= Math.abs(a.y - b.y) ? 0 : 90;
    }
    centers.set(c.id, { x: snap(center.x), y: snap(center.y) });
    rots.set(c.id, rot);
  }

  // 去重叠：同区域元件沿走线垂直方向错开
  const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  for (const c of circuit.components) {
    const center = centers.get(c.id)!;
    const rot = rots.get(c.id)!;
    const e = bodyExtent(c.type, rot);
    const rect = () => ({ x0: center.x - e.hw - 12, x1: center.x + e.hw + 12, y0: center.y - e.hh - 16, y1: center.y + e.hh + 26 });
    let guard = 0;
    while (guard < 10 && placed.some((r) => {
      const q = rect();
      return q.x0 < r.x1 && q.x1 > r.x0 && q.y0 < r.y1 && q.y1 > r.y0;
    })) {
      // 别把元件推到地线以下（否则发射极要向上回接，图会别扭）
      const canGoDown = center.y + e.hh + 56 < groundY;
      if (canGoDown) center.y += 48; else center.x += 56;
      guard++;
    }
    // 最后再兜一次：任何元件都不许压到地线
    if (center.y + e.hh > groundY - 36) center.y = groundY - 36 - e.hh;
    placed.push(rect());
  }
  return { centers, rots, laneY, groundY };
}

// 自动排版：每条 net 一条水平车道，引脚用垂直线接到车道上
export function computeAutoLayout(circuit: CircuitFile): Layout {
  const ground = circuit.groundNet;
  const netIds = collectNetIds(circuit);
  const { centers, rots, laneY, groundY } = autoCenters(circuit);

  const comps: CompLayout[] = circuit.components.map((c) => {
    const center = centers.get(c.id) ?? { x: X0, y: Y0 };
    const rot = rots.get(c.id) ?? 0;
    const e = bodyExtent(c.type, rot);
    return { comp: c, center, rot, pins: pinPoints(c.type, center, rot), hw: e.hw, hh: e.hh };
  });

  // 先算各 net 的引脚坐标，再定车道范围与标签落点
  const pinsOf = new Map<string, Pt[]>();
  for (const id of netIds) pinsOf.set(id, []);
  for (const cl of comps) cl.comp.pins.forEach((p, i) => pinsOf.get(p.net)?.push(cl.pins[i]));

  const nets: NetLayout[] = [];
  const labelBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const compBoxes = comps.map((cl) => ({
    x0: cl.center.x - cl.hw - 6, x1: cl.center.x + cl.hw + 6,
    y0: cl.center.y - cl.hh - 6, y1: cl.center.y + cl.hh + 22,
  }));

  // 引脚 → 车道：垂直线如果穿过别的元件，就横向绕一下（先横、再竖、再横）
  const routeRiser = (p: Pt, y: number, owner: string, others: typeof compBoxes): WireSeg[] => {
    if (Math.abs(p.y - y) < 0.5) return [];
    const lo = Math.min(p.y, y);
    const hi = Math.max(p.y, y);
    const blocked = others.filter((r, i) =>
      comps[i].comp.id !== owner && p.x > r.x0 && p.x < r.x1 && hi > r.y0 && lo < r.y1,
    );
    if (blocked.length === 0) return [{ a: p, b: { x: p.x, y } }];
    // 选离引脚最近的、竖向不撞别的元件的一侧
    const options = blocked.flatMap((r) => [r.x0 - 10, r.x1 + 10])
      .filter((x) => !others.some((r, i) => comps[i].comp.id !== owner && x > r.x0 && x < r.x1 && hi > r.y0 && lo < r.y1));
    if (options.length === 0) return [{ a: p, b: { x: p.x, y } }];
    const dx = options.reduce((best, x) => (Math.abs(x - p.x) < Math.abs(best - p.x) ? x : best), options[0]);
    return [
      { a: p, b: { x: dx, y: p.y } },
      { a: { x: dx, y: p.y }, b: { x: dx, y } },
      { a: { x: dx, y }, b: { x: p.x, y } },
    ];
  };

  for (const id of netIds) {
    const pins = pinsOf.get(id) ?? [];
    if (pins.length === 0) continue;
    const isGround = id === ground;
    let y = isGround ? groundY : laneY.get(id) ?? Y0;
    const xs = pins.map((p) => p.x);
    let x0 = Math.min(...xs) - 6;
    let x1 = Math.max(...xs) + 6;

    // 车道压到元件盒子上就上下挪 10px，最多 4 次
    if (!isGround) {
      const hit = (yy: number) => compBoxes.some((r) => yy >= r.y0 && yy <= r.y1 && x1 >= r.x0 && x0 <= r.x1);
      if (hit(y)) {
        for (const dy of [10, -10, 20, -20]) {
          if (!hit(y + dy)) { y += dy; break; }
        }
      }
    }

    // 引脚 → 车道；车道本体
    const segs: WireSeg[] = [{ a: { x: x0, y }, b: { x: x1, y } }];
    const ownerOf = new Map<Pt, string>();
    for (const cl of comps) cl.comp.pins.forEach((pp, i) => { if (pp.net === id) ownerOf.set(cl.pins[i], cl.comp.id); });
    for (const p of pins) {
      segs.push(...routeRiser(p, y, ownerOf.get(p) ?? "", compBoxes));
    }
    // 地符号：车道中点向下三横（画在渲染层），车道左端留出接地竖线
    let groundX = 0;
    if (isGround) {
      groundX = Math.round((x0 + x1) / 2);
      segs.push({ a: { x: groundX, y }, b: { x: groundX, y: y + 10 } });
    }

    nets.push({
      id, segs, isGround,
      groundPt: isGround ? { x: groundX, y: y + 10 } : undefined,
      labelAt: { x: x0 + 8, y: y - 9 }, labelAnchor: "start",
    });
  }

  // 节点标签统一放：避开所有导线、元件盒、已放的标签
  const wireBoxes = nets.flatMap((nl) => nl.segs.map((s) => ({
    x0: Math.min(s.a.x, s.b.x) - 3, x1: Math.max(s.a.x, s.b.x) + 3,
    y0: Math.min(s.a.y, s.b.y) - 3, y1: Math.max(s.a.y, s.b.y) + 3,
  })));
  for (const nl of nets) {
    if (nl.isGround) {
      const g = nl.groundPt ?? { x: 0, y: 0 };
      nl.labelAt = { x: g.x + 16, y: g.y + 8 };
      continue;
    }
    const lane = nl.segs[0];
    const y = lane.a.y;
    const x0 = Math.min(lane.a.x, lane.b.x);
    const x1 = Math.max(lane.a.x, lane.b.x);
    const cands: number[] = [];
    for (let k = 0; k <= 8; k++) cands.push(x0 + 6 + ((x1 - x0 - 12) * k) / 8);
    let done = false;
    for (const cx of cands) {
      const box = { x0: cx - 2, x1: cx + 62, y0: y - 20, y1: y - 1 };
      const bad =
        compBoxes.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0) ||
        wireBoxes.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0) ||
        labelBoxes.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0);
      if (!bad) {
        nl.labelAt = { x: cx, y: y - 9 };
        nl.labelAnchor = "start";
        labelBoxes.push(box);
        done = true;
        break;
      }
    }
    if (!done) labelBoxes.push({ x0: nl.labelAt.x - 2, x1: nl.labelAt.x + 62, y0: y - 20, y1: y - 1 });
  }

  placeCompLabels(comps, nets, labelBoxes);
  return { mode: "auto", comps, nets, bounds: boundsOf(comps, nets) };
}

// 标号避让：依次尝试 下 / 上 / 右 / 左，挑第一个不压导线、不压其它元件、不压节点标签的位置
function placeCompLabels(
  comps: CompLayout[],
  nets: NetLayout[],
  taken: Array<{ x0: number; y0: number; x1: number; y1: number }>,
) {
  const wireBoxes = nets.flatMap((nl) =>
    nl.segs.map((s) => ({
      x0: Math.min(s.a.x, s.b.x) - 3, x1: Math.max(s.a.x, s.b.x) + 3,
      y0: Math.min(s.a.y, s.b.y) - 3, y1: Math.max(s.a.y, s.b.y) + 3,
    })),
  );
  const compBoxes = comps.map((cl) => ({
    x0: cl.center.x - cl.hw - 4, x1: cl.center.x + cl.hw + 4,
    y0: cl.center.y - cl.hh - 4, y1: cl.center.y + cl.hh + 4,
  }));
  const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [...taken];

  for (const cl of comps) {
    const w = Math.max(34, 16 + cl.comp.id.length * 7 + (cl.comp.value.length > 8 ? 16 : 0));
    const h = 26;
    const cands: Array<{ at: Pt; anchor: "start" | "middle" | "end" }> = [
      { at: { x: cl.center.x, y: cl.center.y + cl.hh + 15 }, anchor: "middle" },
      { at: { x: cl.center.x, y: cl.center.y - cl.hh - 13 }, anchor: "middle" },
      { at: { x: cl.center.x + cl.hw + 8, y: cl.center.y + 4 }, anchor: "start" },
      { at: { x: cl.center.x - cl.hw - 8, y: cl.center.y + 4 }, anchor: "end" },
    ];
    let chosen = cands[0];
    for (const cand of cands) {
      const bx0 = cand.anchor === "middle" ? cand.at.x - w / 2 : cand.anchor === "start" ? cand.at.x : cand.at.x - w;
      const box = { x0: bx0 - 2, y0: cand.at.y - 11, x1: bx0 + w + 2, y1: cand.at.y - 11 + h };
      const hit =
        compBoxes.some((r, i) => i !== comps.indexOf(cl) && box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0) ||
        wireBoxes.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0) ||
        placed.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0);
      if (!hit) {
        chosen = cand;
        placed.push(box);
        break;
      }
    }
    cl.labelAt = chosen.at;
    cl.labelAnchor = chosen.anchor;
  }
}

// ---------- 手动排版 ----------
export function computeManualLayout(circuit: CircuitFile): Layout {
  const seed = circuit.layout ?? {};
  const fallback = computeAutoLayout(circuit);
  const comps: CompLayout[] = circuit.components.map((c) => {
    const p = seed[c.id];
    const auto = fallback.comps.find((x) => x.comp.id === c.id);
    const center: Pt = p ? { x: snap(p.x), y: snap(p.y) } : auto?.center ?? { x: 200, y: 200 };
    const rot: Rot = (p?.rot ?? auto?.rot ?? 0) as Rot;
    const e = bodyExtent(c.type, rot);
    return { comp: c, center, rot, pins: pinPoints(c.type, center, rot), hw: e.hw, hh: e.hh };
  });

  const byNet = new Map<string, Pt[]>();
  for (const cl of comps) cl.comp.pins.forEach((p, i) => {
    if (!byNet.has(p.net)) byNet.set(p.net, []);
    byNet.get(p.net)!.push(cl.pins[i]);
  });

  const nets: NetLayout[] = [];
  for (const [id, pins] of byNet) {
    const isGround = id === circuit.groundNet;
    const segs: WireSeg[] = [];
    if (pins.length === 1) {
      // 悬空引脚画一小段短线，提示“还没接线”
      const p = pins[0];
      segs.push({ a: p, b: { x: p.x + (p.x < 400 ? 16 : -16), y: p.y } });
    } else {
      // 最小生成树（欧氏距离）后走 L 形折线
      const used = new Set<number>([0]);
      const edges: Array<[number, number]> = [];
      while (used.size < pins.length) {
        let best: { i: number; j: number; d: number } | null = null;
        for (const i of used) {
          for (let j = 0; j < pins.length; j++) {
            if (used.has(j)) continue;
            const d = Math.hypot(pins[i].x - pins[j].x, pins[i].y - pins[j].y);
            if (!best || d < best.d) best = { i, j, d };
          }
        }
        if (!best) break;
        used.add(best.j);
        edges.push([best.i, best.j]);
      }
      for (const [i, j] of edges) {
        const a = pins[i];
        const b = pins[j];
        if (Math.abs(a.y - b.y) < 0.5 || Math.abs(a.x - b.x) < 0.5) {
          segs.push({ a, b });
        } else {
          // 先横后竖，交点落在 (b.x, a.y)
          segs.push({ a, b: { x: b.x, y: a.y } });
          segs.push({ a: { x: b.x, y: a.y }, b });
        }
      }
    }
    const first = pins[0];
    nets.push({
      id, segs, isGround,
      labelAt: { x: first.x + 6, y: first.y - 10 },
      labelAnchor: "start",
    });
  }

  // 如果所有元件的位置正好等于自动排版的结果（刚点“手动搭线”还没动过），
  // 直接沿用自动排版的走线：切换模式时画面不跳，动过任何一个元件后才改走 L 形连线
  const auto = fallback;
  const samePositions = comps.every((cl) => {
    const a = auto.comps.find((x) => x.comp.id === cl.comp.id);
    return a && a.center.x === cl.center.x && a.center.y === cl.center.y && a.rot === cl.rot;
  });
  if (samePositions) return { ...auto, mode: "manual" };

  return { mode: "manual", comps, nets, bounds: boundsOf(comps, nets) };
}

// 照片模式：按原图 bbox 摆元件（不保证走线好看，仅用于对照原图）
export function computePhotoLayout(circuit: CircuitFile): Layout {
  const comps: CompLayout[] = circuit.components.map((c) => {
    const [bx, by, bw, bh] = c.bbox;
    const center: Pt = {
      x: snap(80 + (bx + bw / 2) * 620),
      y: snap(80 + (by + bh / 2) * 420),
    };
    const rot: Rot = bw >= bh ? 0 : 90;
    const e = bodyExtent(c.type, rot);
    return { comp: c, center, rot, pins: pinPoints(c.type, center, rot), hw: e.hw, hh: e.hh };
  });
  // 走线沿用自动排版的“同 net 直连”简化版
  const byNet = new Map<string, Pt[]>();
  for (const cl of comps) cl.comp.pins.forEach((p, i) => {
    if (!byNet.has(p.net)) byNet.set(p.net, []);
    byNet.get(p.net)!.push(cl.pins[i]);
  });
  const nets: NetLayout[] = [];
  for (const [id, pins] of byNet) {
    const segs: WireSeg[] = [];
    for (let i = 1; i < pins.length; i++) {
      const a = pins[0];
      const b = pins[i];
      if (Math.abs(a.y - b.y) < 0.5) segs.push({ a, b });
      else {
        segs.push({ a, b: { x: b.x, y: a.y } });
        segs.push({ a: { x: b.x, y: a.y }, b });
      }
    }
    nets.push({
      id, segs, isGround: id === circuit.groundNet,
      labelAt: { x: (pins[0]?.x ?? 0) + 6, y: (pins[0]?.y ?? 0) - 10 },
      labelAnchor: "start",
    });
  }
  return { mode: "photo", comps, nets, bounds: boundsOf(comps, nets) };
}

export function computeLayout(circuit: CircuitFile, mode: LayoutMode): Layout {
  // 手绘模式的走线由 handwire.ts 的 computeHandLayout 负责（这里兜底成手动排版）
  if (mode === "manual" || mode === "free") return computeManualLayout(circuit);
  if (mode === "photo") return computePhotoLayout(circuit);
  return computeAutoLayout(circuit);
}

function boundsOf(comps: CompLayout[], nets: NetLayout[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x: number, y: number) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const cl of comps) {
    grow(cl.center.x - cl.hw - 50, cl.center.y - cl.hh - 26);
    grow(cl.center.x + cl.hw + 96, cl.center.y + cl.hh + 34);
  }
  for (const nl of nets) {
    for (const s of nl.segs) {
      grow(Math.min(s.a.x, s.b.x) - 12, Math.min(s.a.y, s.b.y) - 20);
      grow(Math.max(s.a.x, s.b.x) + 60, Math.max(s.a.y, s.b.y) + 20);
    }
  }
  if (!Number.isFinite(x0)) { x0 = 0; y0 = 0; x1 = 400; y1 = 300; }
  return { x0, y0, x1, y1 };
}

// ---------- 搭电路用的编辑操作（纯函数） ----------

/** 用自动排版的结果作为手动排版的初始位置 */
export function seedPlacements(circuit: CircuitFile): CircuitFile {
  const auto = computeAutoLayout(circuit);
  const layout: Record<string, { x: number; y: number; rot: Rot }> = {};
  for (const cl of auto.comps) layout[cl.comp.id] = { x: cl.center.x, y: cl.center.y, rot: cl.rot };
  return { ...circuit, layout };
}

export function nextNetId(circuit: CircuitFile): string {
  let i = 1;
  const used = new Set(collectNetIds(circuit));
  while (used.has(`n${i}`)) i++;
  return `n${i}`;
}

export function nextCompId(circuit: CircuitFile, type: ComponentType): string {
  const prefix = type === "NPN" || type === "PNP" ? "Q" : type;
  let i = 1;
  while (circuit.components.some((c) => c.id === `${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

/** 把 net b 合并进 net a（b 上的引脚全部改到 a），用于拖线连接 */
export function mergeNets(circuit: CircuitFile, a: string, b: string): CircuitFile {
  if (!a || !b || a === b) return circuit;
  // 参考地永不消失：把地放在“保留”的一侧
  if (b === circuit.groundNet && a !== circuit.groundNet) [a, b] = [b, a];
  const components = circuit.components.map((c) => {
    if (!c.pins.some((p) => p.net === b)) return c;
    const copy = structuredClone(c);
    for (const pin of copy.pins) if (pin.net === b) pin.net = a;
    return copy;
  });
  const nets = circuit.nets
    .filter((n) => n.id !== b)
    .map((n) => (n.id === a ? { ...n } : n));
  let groundNet = circuit.groundNet;
  if (groundNet === b) groundNet = a;
  // 去掉合并后不再被引用的 net
  const used = new Set<string>([groundNet]);
  for (const c of components) for (const p of c.pins) used.add(p.net);
  return { ...circuit, components, groundNet, nets: nets.filter((n) => used.has(n.id)) };
}
