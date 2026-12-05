// 电路图“教材化”收尾（polish）
// 参考 Sadiku《Fundamentals of Electric Circuits》的制图惯例：
//   1. 只走正交线（严格水平/垂直），绝不对角走线；
//   2. 同一直线上的相邻线段合并成一条，去掉零长碎段；
//   3. 只在线段的“拐点 = 2 个方向”处不加圆点；三路及以上交汇（T 形/十字）才画实心节点圆点；
//   4. 坐标吸附栅格，保证引脚与导线端点严格重合（连接关系看得见）。
// 纯函数：不改拓扑、不改元件，只整理渲染用的线段集合。
import { GRID, type Layout, type NetLayout, type Pt, type WireSeg } from "./layout";

export interface PolishReport {
  mergedSegs: number; // 合并掉的共线冗余段
  droppedSegs: number; // 丢弃的零长段
  orthoFixed: number; // 规整成正交的斜线段
  junctionDots: number; // 最终的节点圆点数量
}

const snap = (v: number) => Math.round(v / GRID) * GRID;
const same = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;

function normalizeSegs(segs: WireSeg[], doSnap: boolean): { segs: WireSeg[]; merged: number; dropped: number; ortho: number } {
  let merged = 0;
  let dropped = 0;
  let ortho = 0;

  // 1) 吸附栅格 + 去零长 + 斜线拆成 L 形
  let list: WireSeg[] = [];
  for (const s of segs) {
    const a = doSnap ? { x: snap(s.a.x), y: snap(s.a.y) } : { ...s.a };
    const b = doSnap ? { x: snap(s.b.x), y: snap(s.b.y) } : { ...s.b };
    if (same(a, b)) {
      dropped++;
      continue;
    }
    const horiz = Math.abs(a.y - b.y) < 0.5;
    const vert = Math.abs(a.x - b.x) < 0.5;
    if (horiz || vert) {
      list.push({ a, b });
    } else {
      ortho++;
      const corner = { x: b.x, y: a.y }; // 先横后竖，与主流教材的走线习惯一致
      list.push({ a, b: corner }, { a: corner, b });
    }
  }

  // 2) 合并同一直线上首尾相接的段（迭代到不再变化）
  let changed = true;
  while (changed) {
    changed = false;
    const out: WireSeg[] = [];
    for (const s of list) {
      let mergedThis = false;
      for (let i = 0; i < out.length; i++) {
        const t = out[i];
        const h = Math.abs(s.a.y - s.b.y) < 0.5 && Math.abs(t.a.y - t.b.y) < 0.5 && Math.abs(s.a.y - t.a.y) < 0.5;
        const v = Math.abs(s.a.x - s.b.x) < 0.5 && Math.abs(t.a.x - t.b.x) < 0.5 && Math.abs(s.a.x - t.a.x) < 0.5;
        if (!h && !v) continue;
        // 首尾相接（任意端点重合）
        const touch = same(s.a, t.a) || same(s.a, t.b) || same(s.b, t.a) || same(s.b, t.b);
        if (!touch) continue;
        const xs = [s.a.x, s.b.x, t.a.x, t.b.x];
        const ys = [s.a.y, s.b.y, t.a.y, t.b.y];
        out[i] = h
          ? { a: { x: Math.min(...xs), y: s.a.y }, b: { x: Math.max(...xs), y: s.a.y } }
          : { a: { x: s.a.x, y: Math.min(...ys) }, b: { x: s.a.x, y: Math.max(...ys) } };
        merged++;
        mergedThis = true;
        changed = true;
        break;
      }
      if (!mergedThis) out.push(s);
    }
    list = out;
  }

  // 3) 去掉完全重复的段
  const seen = new Set<string>();
  const uniq: WireSeg[] = [];
  for (const s of list) {
    const k = [s.a.x, s.a.y, s.b.x, s.b.y].join(",");
    const kr = [s.b.x, s.b.y, s.a.x, s.a.y].join(",");
    if (seen.has(k) || seen.has(kr)) {
      dropped++;
      continue;
    }
    seen.add(k);
    uniq.push(s);
  }
  return { segs: uniq, merged, dropped, ortho };
}

/** 节点圆点的位置：只在线段方向数 ≥ 3 的交汇处打点（拐点不打点） */
export function junctionPoints(nl: NetLayout): Pt[] {
  const pts: Pt[] = [];
  const dirsOf = (p: Pt): Set<string> => {
    const d = new Set<string>();
    for (const s of nl.segs) {
      const onA = same(p, s.a);
      const onB = same(p, s.b);
      if (onA || onB) {
        const q = onA ? s.b : s.a;
        if (Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5) continue;
        d.add(q.x > p.x ? "E" : q.x < p.x ? "W" : q.y > p.y ? "S" : "N");
        continue;
      }
      // 端点落在另一条线段内部 → 该段在两侧各提供一个方向
      const withinX = p.x >= Math.min(s.a.x, s.b.x) - 0.5 && p.x <= Math.max(s.a.x, s.b.x) + 0.5;
      const withinY = p.y >= Math.min(s.a.y, s.b.y) - 0.5 && p.y <= Math.max(s.a.y, s.b.y) + 0.5;
      if (!withinX || !withinY) continue;
      const horizontal = Math.abs(s.a.y - s.b.y) < 0.5;
      const onLine = horizontal ? Math.abs(p.y - s.a.y) < 0.5 : Math.abs(p.x - s.a.x) < 0.5;
      if (!onLine) continue;
      if (horizontal) {
        d.add("E");
        d.add("W");
      } else {
        d.add("N");
        d.add("S");
      }
    }
    return d;
  };

  const candidates = new Map<string, Pt>();
  for (const s of nl.segs) {
    candidates.set(`${s.a.x},${s.a.y}`, s.a);
    candidates.set(`${s.b.x},${s.b.y}`, s.b);
  }
  // 两条互相垂直的线段在各自“内部”相交时，交点也可能是真节点（十字/T 形）
  for (let i = 0; i < nl.segs.length; i++) {
    for (let j = i + 1; j < nl.segs.length; j++) {
      const s = nl.segs[i];
      const t = nl.segs[j];
      const sH = Math.abs(s.a.y - s.b.y) < 0.5;
      const tH = Math.abs(t.a.y - t.b.y) < 0.5;
      if (sH === tH) continue;
      const h = sH ? s : t;
      const v = sH ? t : s;
      const y = h.a.y;
      const x = v.a.x;
      const inH = x >= Math.min(h.a.x, h.b.x) - 0.5 && x <= Math.max(h.a.x, h.b.x) + 0.5;
      const inV = y >= Math.min(v.a.y, v.b.y) - 0.5 && y <= Math.max(v.a.y, v.b.y) + 0.5;
      if (inH && inV) candidates.set(`${x},${y}`, { x, y });
    }
  }
  for (const p of candidates.values()) {
    if (dirsOf(p).size >= 3) pts.push(p);
  }
  return pts;
}

/** 整理整张图：正交化 + 共线合并 + 去重 + 栅格吸附 */
export function polishLayout(
  layout: Layout,
  opts: { snap?: boolean } = {},
): { layout: Layout; report: PolishReport } {
  const doSnap = opts.snap !== false;
  let merged = 0;
  let dropped = 0;
  let ortho = 0;
  const nets: NetLayout[] = layout.nets.map((nl) => {
    const r = normalizeSegs(nl.segs, doSnap);
    merged += r.merged;
    dropped += r.dropped;
    ortho += r.ortho;
    return { ...nl, segs: r.segs };
  });
  const dots = nets.reduce((n, nl) => n + junctionPoints(nl).length, 0);
  return {
    layout: { ...layout, nets },
    report: { mergedSegs: merged, droppedSegs: dropped, orthoFixed: ortho, junctionDots: dots },
  };
}

/** 统计图面问题（用于「优化」按钮给出可核对的数字） */
export function schematicIssues(layout: Layout): { diagonals: number; overlaps: number } {
  let diagonals = 0;
  let overlaps = 0;
  for (const nl of layout.nets) {
    for (let i = 0; i < nl.segs.length; i++) {
      const s = nl.segs[i];
      if (Math.abs(s.a.x - s.b.x) > 0.5 && Math.abs(s.a.y - s.b.y) > 0.5) diagonals++;
      for (let j = i + 1; j < nl.segs.length; j++) {
        const t = nl.segs[j];
        const h = Math.abs(s.a.y - s.b.y) < 0.5 && Math.abs(t.a.y - t.b.y) < 0.5 && Math.abs(s.a.y - t.a.y) < 0.5;
        const v = Math.abs(s.a.x - s.b.x) < 0.5 && Math.abs(t.a.x - t.b.x) < 0.5 && Math.abs(s.a.x - t.a.x) < 0.5;
        if (!h && !v) continue;
        const lo1 = h ? Math.min(s.a.x, s.b.x) : Math.min(s.a.y, s.b.y);
        const hi1 = h ? Math.max(s.a.x, s.b.x) : Math.max(s.a.y, s.b.y);
        const lo2 = h ? Math.min(t.a.x, t.b.x) : Math.min(t.a.y, t.b.y);
        const hi2 = h ? Math.max(t.a.x, t.b.x) : Math.max(t.a.y, t.b.y);
        if (Math.min(hi1, hi2) - Math.max(lo1, lo2) > 0.5) overlaps++;
      }
    }
  }
  return { diagonals, overlaps };
}
