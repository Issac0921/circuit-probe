// 手绘接线引擎（创建电路模式的唯一接线方式）
// ---------------------------------------------------------------------------
// 用户要的接线手感：按住器件一端的小圆点 → 拖 → 导线跟着鼠标轨迹出来（可以是歪的、
// 可以是绕的，甚至很丑），松手落在另一个端口/一根导线上就接通；最后点「优化图形」
// 让标准电路图模块把它重排成教材里的样子。
//
// 四条不变式：
//  1. 网表仍然只有一种真相（pins[].net）：拖一笔等价于 mergeNets，
//     所以校验器、求解器（CircuitJS1 / 相量法）、SPICE 导出完全不受画法影响。
//  2. 轨迹原样存进 circuit.sketchWires（世界坐标折线），手绘模式按原样重画。
//  3. 两端永远吸附在端口上：元件被拖动或整体重排后，按「两端锚定 + 线性过渡」
//     把整条轨迹拉过去，线不会从器件上脱开（像一根有弹性的绳子）。
//  4. 没画过线的节点（例如识别题自动生成的连接）用最短正交线补齐，
//     保证手绘模式不会出现「明明连着却看不见线」。
import type { CircuitFile, HandWire, PinRef } from "./types";
import {
  GRID,
  bodyExtent,
  mergeNets,
  pinPoints,
  type CompLayout,
  type Layout,
  type NetLayout,
  type Pt,
  type Rot,
  type WireSeg,
} from "./layout";
import { computeStandardSchematic } from "./standardSchematic";

const snap = (v: number) => Math.round(v / GRID) * GRID;
const key = (r: PinRef) => `${r.id}#${r.idx}`;
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------- 轨迹处理 ----------

/** Ramer–Douglas–Peucker 抽稀：手绘轨迹点很多，抽掉共线冗余点再存盘 */
export function simplifyPath(pts: Pt[], eps = 1.2): Pt[] {
  if (pts.length <= 2) return pts.map((p) => ({ ...p }));
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = true;
  keep[pts.length - 1] = true;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [i, j] = stack.pop()!;
    if (j - i < 2) continue;
    const a = pts[i];
    const b = pts[j];
    let best = -1;
    let bestD = eps;
    for (let k = i + 1; k < j; k++) {
      const d = distToSeg(pts[k], a, b);
      if (d > bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best >= 0) {
      keep[best] = true;
      stack.push([i, best], [best, j]);
    }
  }
  return pts.filter((_, i) => keep[i]).map((p) => ({ x: p.x, y: p.y }));
}

export function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** 折线 → 平滑 SVG 路径（Catmull-Rom 转三次贝塞尔），手绘笔触感 */
export function smoothPathD(pts: Pt[]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${r1(pts[0].x)} ${r1(pts[0].y)}`;
  const q = pts.map((p) => ({ x: r1(p.x), y: r1(p.y) }));
  let d = `M ${q[0].x} ${q[0].y}`;
  for (let i = 0; i < q.length - 1; i++) {
    const p0 = q[i - 1] ?? q[i];
    const p1 = q[i];
    const p2 = q[i + 1];
    const p3 = q[i + 2] ?? p2;
    const c1 = { x: r1(p1.x + (p2.x - p0.x) / 6), y: r1(p1.y + (p2.y - p0.y) / 6) };
    const c2 = { x: r1(p2.x - (p3.x - p1.x) / 6), y: r1(p2.y - (p3.y - p1.y) / 6) };
    d += ` C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p2.x} ${p2.y}`;
  }
  return d;
}

/**
 * 把一条手绘轨迹从「画线时的两个锚点」拉到「当前两个端口位置」。
 * 两端权重线性过渡，中间的歪扭形状基本保留（像绳子被拽了两头）。
 */
export function deformPath(pts: Pt[], a0: Pt, b0: Pt, a1: Pt, b1: Pt): Pt[] {
  if (pts.length === 0) return [{ ...a1 }];
  const da = { x: a1.x - a0.x, y: a1.y - a0.y };
  const db = { x: b1.x - b0.x, y: b1.y - b0.y };
  const n = pts.length - 1;
  const out = pts.map((p, i) => {
    const t = n === 0 ? 0 : i / n;
    if (n === 0) return { x: p.x + da.x, y: p.y + da.y };
    return { x: p.x + da.x * (1 - t) + db.x * t, y: p.y + da.y * (1 - t) + db.y * t };
  });
  out[0] = { x: a1.x, y: a1.y };
  out[n] = { x: b1.x, y: b1.y };
  return out;
}

// ---------- 端口的网络归属 ----------

export function netOfPin(circuit: CircuitFile, ref: PinRef): string | null {
  const c = circuit.components.find((x) => x.id === ref.id);
  return c?.pins[ref.idx]?.net ?? null;
}

/** 端点元件已被删掉的轨迹直接作废 */
export function validWires(circuit: CircuitFile): HandWire[] {
  const ids = new Set(circuit.components.map((c) => c.id));
  return (circuit.sketchWires ?? []).filter(
    (w) => ids.has(w.a.id) && (!w.b || ids.has(w.b.id)) && w.pts.length >= 2,
  );
}

export function wireCount(circuit: CircuitFile): number {
  return validWires(circuit).length;
}

export function newWireId(circuit: CircuitFile): string {
  const used = new Set((circuit.sketchWires ?? []).map((w) => w.id));
  let i = 1;
  while (used.has(`w${i}`)) i++;
  return `w${i}`;
}

export function withHandWire(circuit: CircuitFile, wire: HandWire): CircuitFile {
  return { ...circuit, sketchWires: [...(circuit.sketchWires ?? []), wire] };
}

/**
 * 收笔：把这一笔正式接进网表（等价于 mergeNets）+ 存下轨迹。
 * 抽成纯函数，界面只负责算「松手落在谁的端口/哪根导线上」，连线判定可以单测。
 */
export function finishStroke(
  circuit: CircuitFile,
  stroke: { from: PinRef; pts: Pt[]; targetNet: string | null; targetPin: PinRef | null },
): { circuit: CircuitFile; ok: boolean; message: string } {
  const aNet = netOfPin(circuit, stroke.from);
  if (!aNet) return { circuit, ok: false, message: "起点端口已经不存在了，这一笔作废" };
  if (!stroke.targetNet) {
    return {
      circuit,
      ok: false,
      message: "松手的位置没落在端口或导线上，这一笔没接上：再拖一次（从端口拖到另一个端口/导线上）",
    };
  }
  if (stroke.targetNet === aNet) {
    const samePin =
      stroke.targetPin && stroke.targetPin.id === stroke.from.id && stroke.targetPin.idx === stroke.from.idx;
    return {
      circuit,
      ok: false,
      message: samePin
        ? "松手还停在原来的端口上，这一笔没接上（要画到另一个端口或已有导线上）"
        : "两端本来就在同一个节点上，这一笔没有新增连接",
    };
  }
  const pts = simplifyPath(stroke.pts, 1.3);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  if (pts.length < 2 || len < 6) return { circuit, ok: false, message: "这一笔太短了，没接上" };
  const wire: HandWire = { id: newWireId(circuit), a: stroke.from, b: stroke.targetPin, pts };
  const merged = mergeNets(circuit, stroke.targetNet, aNet);
  const label = stroke.targetPin
    ? `${stroke.from.id}.${stroke.from.idx + 1} ↔ ${stroke.targetPin.id}.${stroke.targetPin.idx + 1}`
    : `${stroke.from.id}.${stroke.from.idx + 1} ↔ 已有导线`;
  return {
    circuit: withHandWire(merged, wire),
    ok: true,
    message: `已接通 ${label}：导线就按你画的轨迹走，点「优化图形」一键变教材图`,
  };
}

// ---------- 手绘排版 ----------

function lSegs(a: Pt, b: Pt): WireSeg[] {
  if (Math.abs(a.y - b.y) < 0.5 || Math.abs(a.x - b.x) < 0.5) return [{ a, b }];
  const corner = { x: b.x, y: a.y };
  return [
    { a, b: corner },
    { a: corner, b },
  ];
}

function mstSegs(pins: Pt[]): WireSeg[] {
  if (pins.length < 2) return [];
  const used = new Set<number>([0]);
  const segs: WireSeg[] = [];
  while (used.size < pins.length) {
    let best: { i: number; j: number; d: number } | null = null;
    for (const i of used) {
      for (let j = 0; j < pins.length; j++) {
        if (used.has(j)) continue;
        const d = dist(pins[i], pins[j]);
        if (!best || d < best.d) best = { i, j, d };
      }
    }
    if (!best) break;
    used.add(best.j);
    segs.push(...lSegs(pins[best.i], pins[best.j]));
  }
  return segs;
}

function pinAt(comps: CompLayout[], ref: PinRef): Pt | null {
  const cl = comps.find((c) => c.comp.id === ref.id);
  return cl?.pins[ref.idx] ?? null;
}

/** 命中端口：返回离 p 最近、且在半径内的端口（出线能力由器件端口数决定） */
export function hitPinAt(layout: Layout, p: Pt, radius = 12): PinRef | null {
  let best: PinRef | null = null;
  let bestD = radius;
  for (const cl of layout.comps) {
    for (let i = 0; i < cl.pins.length; i++) {
      const d = dist(cl.pins[i], p);
      if (d <= bestD) {
        bestD = d;
        best = { id: cl.comp.id, idx: i };
      }
    }
  }
  return best;
}

/** 命中导线（含手绘轨迹）：返回该线所属节点 */
export function hitWireAt(layout: Layout, p: Pt, radius = 9): string | null {
  let best: { id: string; d: number } | null = null;
  for (const nl of layout.nets) {
    for (const s of nl.segs) {
      const d = distToSeg(p, s.a, s.b);
      if (d <= radius && (!best || d < best.d)) best = { id: nl.id, d };
    }
    for (const path of nl.handPaths ?? []) {
      for (let i = 0; i < path.length - 1; i++) {
        const d = distToSeg(p, path[i], path[i + 1]);
        if (d <= radius && (!best || d < best.d)) best = { id: nl.id, d };
      }
    }
  }
  return best?.id ?? null;
}

function boundsOf(comps: CompLayout[], nets: NetLayout[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x: number, y: number) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const cl of comps) {
    grow(cl.center.x - cl.hw - 40, cl.center.y - cl.hh - 24);
    grow(cl.center.x + cl.hw + 80, cl.center.y + cl.hh + 30);
  }
  for (const nl of nets) {
    for (const s of nl.segs) {
      grow(Math.min(s.a.x, s.b.x) - 12, Math.min(s.a.y, s.b.y) - 16);
      grow(Math.max(s.a.x, s.b.x) + 50, Math.max(s.a.y, s.b.y) + 16);
    }
    for (const path of nl.handPaths ?? []) {
      for (const p of path) {
        grow(p.x - 12, p.y - 16);
        grow(p.x + 12, p.y + 16);
      }
    }
  }
  if (!Number.isFinite(x0)) { x0 = 0; y0 = 0; x1 = 420; y1 = 300; }
  return { x0, y0, x1, y1 };
}

/**
 * 手绘接线布局：元件位置完全按 circuit.layout（进入手绘模式时由画布锁定当前位置），
 * 导线按用户拖出来的轨迹画，没画过的节点用正交线补齐。
 */
export function computeHandLayout(circuit: CircuitFile): Layout {
  const needFallback = circuit.components.some((c) => !circuit.layout?.[c.id]);
  const fb = needFallback ? computeStandardSchematic(circuit) : null;

  const comps: CompLayout[] = circuit.components.map((c) => {
    const p = circuit.layout?.[c.id];
    const auto = fb?.comps.find((x) => x.comp.id === c.id);
    const center: Pt = p ? { x: snap(p.x), y: snap(p.y) } : auto?.center ?? { x: 240, y: 200 };
    const rot: Rot = (p?.rot ?? auto?.rot ?? 0) as Rot;
    const e = bodyExtent(c.type, rot);
    return { comp: c, center, rot, pins: pinPoints(c.type, center, rot), hw: e.hw, hh: e.hh };
  });

  // 每个节点上的引脚
  const groups = new Map<string, { pins: Pt[]; refs: PinRef[] }>();
  for (const cl of comps) {
    cl.comp.pins.forEach((pin, i) => {
      if (!groups.has(pin.net)) groups.set(pin.net, { pins: [], refs: [] });
      groups.get(pin.net)!.pins.push(cl.pins[i]);
      groups.get(pin.net)!.refs.push({ id: cl.comp.id, idx: i });
    });
  }

  // 手绘轨迹按所属节点归档（端点吸附到当前端口位置）
  const pathsOf = new Map<string, Pt[][]>();
  const dotsOf = new Map<string, Pt[]>();
  const coveredOf = new Map<string, Set<string>>();
  for (const w of validWires(circuit)) {
    const net = netOfPin(circuit, w.a);
    if (!net || !groups.has(net)) continue;
    const a1 = pinAt(comps, w.a);
    if (!a1) continue;
    const b1 = w.b ? pinAt(comps, w.b) : null;
    const a0 = w.pts[0];
    const b0 = w.pts[w.pts.length - 1];
    const pts = deformPath(w.pts, a0, b0, a1, b1 ?? b0);
    if (!pathsOf.has(net)) pathsOf.set(net, []);
    pathsOf.get(net)!.push(pts);
    // T 形接入：这一笔的尾巴落在别的导线上，那里要打一个实心节点圆点
    if (!w.b) {
      if (!dotsOf.has(net)) dotsOf.set(net, []);
      dotsOf.get(net)!.push(pts[pts.length - 1]);
    }
    if (!coveredOf.has(net)) coveredOf.set(net, new Set());
    coveredOf.get(net)!.add(key(w.a));
    if (w.b) coveredOf.get(net)!.add(key(w.b));
  }

  const nets: NetLayout[] = [];
  for (const [id, g] of groups) {
    const isGround = id === circuit.groundNet;
    const handPaths = pathsOf.get(id) ?? [];
    const covered = coveredOf.get(id) ?? new Set<string>();
    const segs: WireSeg[] = [];

    const loose = g.refs
      .map((r, i) => ({ r, p: g.pins[i] }))
      .filter((x) => !covered.has(key(x.r)));
    if (loose.length > 0) {
      const anchors = g.refs
        .map((r, i) => ({ r, p: g.pins[i] }))
        .filter((x) => covered.has(key(x.r)))
        .map((x) => x.p);
      if (anchors.length === 0) {
        segs.push(...mstSegs(g.pins));
      } else {
        for (const { p } of loose) {
          const near = anchors.reduce((best, q) => (dist(p, q) < dist(p, best) ? q : best), anchors[0]);
          segs.push(...lSegs(p, near));
        }
      }
    }

    // 接地符号挂在该节点最靠下的位置
    let groundPt: Pt | undefined;
    if (isGround) {
      let low: Pt = handPaths[0]?.[0] ?? segs[0]?.a ?? g.pins[0] ?? { x: 0, y: 0 };
      for (const path of handPaths) for (const p of path) if (p.y > low.y) low = p;
      for (const s of segs) {
        if (s.a.y > low.y) low = s.a;
        if (s.b.y > low.y) low = s.b;
      }
      groundPt = { x: low.x, y: low.y + 10 };
      segs.push({ a: low, b: groundPt });
    }

    const first = handPaths[0]?.[0] ?? g.pins[0] ?? { x: 0, y: 0 };
    nets.push({
      id,
      segs,
      isGround,
      groundPt,
      handPaths: handPaths.length > 0 ? handPaths : undefined,
      handDots: dotsOf.get(id),
      labelAt: groundPt ? { x: groundPt.x + 16, y: groundPt.y + 8 } : { x: first.x + 8, y: first.y - 10 },
      labelAnchor: "start",
    });
  }

  return { mode: "free", comps, nets, bounds: boundsOf(comps, nets) };
}

/** 接入锁定的位置（进入手绘模式时，把画布当前看到的坐标写进 circuit.layout） */
export function placementsOf(comps: CompLayout[]): Record<string, { x: number; y: number; rot: Rot }> {
  const out: Record<string, { x: number; y: number; rot: Rot }> = {};
  for (const cl of comps) out[cl.comp.id] = { x: cl.center.x, y: cl.center.y, rot: cl.rot };
  return out;
}

/** 「创建电路」里点「+元件」时找一个不压住已有元件的位置（标准图右下方开始扫） */
export function stagingSpot(circuit: CircuitFile): Pt {
  const base = computeStandardSchematic(circuit);
  // 空画布：直接放在画布中央，别把第一个元件丢到左上角外面
  if (circuit.components.length === 0) {
    return { x: Math.round((base.bounds.x0 + base.bounds.x1) / 2), y: Math.round((base.bounds.y0 + base.bounds.y1) / 2) };
  }
  const boxes = circuit.components.map((c) => {
    const p = circuit.layout?.[c.id];
    const center = p ?? base.comps.find((x) => x.comp.id === c.id)?.center ?? { x: 240, y: 200 };
    const e = bodyExtent(c.type, (p?.rot ?? 0) as Rot);
    return { x0: center.x - e.hw - 12, x1: center.x + e.hw + 12, y0: center.y - e.hh - 16, y1: center.y + e.hh + 30 };
  });
  const y0 = Math.round(base.bounds.y1) + 8;
  for (let row = 0; row < 8; row++) {
    const y = y0 + row * 84;
    for (let x = Math.round(base.bounds.x0) + 40; x < Math.round(base.bounds.x0) + 900; x += 104) {
      const box = { x0: x - 44, x1: x + 44, y0: y - 34, y1: y + 46 };
      if (!boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) {
        return { x, y };
      }
    }
  }
  return { x: Math.round(base.bounds.x0) + 40, y: y0 };
}
