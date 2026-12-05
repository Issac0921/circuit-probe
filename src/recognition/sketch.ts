// 手绘电路识别：确定性笔画分类 + 连通性分析，纯 TS，无网络请求
// 识别结果一律是"候选"：所有元件 confidence=0.5 并进 uncertain，由人确认后才能当真
import type { CircuitFile } from "../engine/types";

export interface Pt {
  x: number;
  y: number;
}
export type Stroke = Pt[];

const SNAP = 24; // 端点吸附距离（px）

// ---------- 几何工具 ----------
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
function pathLen(s: Stroke): number {
  let L = 0;
  for (let i = 1; i < s.length; i++) L += dist(s[i - 1], s[i]);
  return L;
}
function bboxOf(s: Stroke): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of s) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}
// 等距重采样
function resample(s: Stroke, step: number): Stroke {
  if (s.length < 2) return s;
  const out: Stroke = [s[0]];
  let carry = 0;
  for (let i = 1; i < s.length; i++) {
    let a = s[i - 1];
    const b = s[i];
    let seg = dist(a, b);
    while (carry + seg >= step) {
      const t = (step - carry) / seg;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      out.push(p);
      a = p;
      seg = dist(a, b);
      carry = 0;
    }
    carry += seg;
  }
  out.push(s[s.length - 1]);
  return out;
}
// 急转弯次数（相邻段夹角 > 55°）
function sharpTurns(s: Stroke): number {
  const r = resample(s, 8);
  let n = 0;
  for (let i = 2; i < r.length; i++) {
    const a1 = Math.atan2(r[i - 1].y - r[i - 2].y, r[i - 1].x - r[i - 2].x);
    const a2 = Math.atan2(r[i].y - r[i - 1].y, r[i].x - r[i - 1].x);
    let d = Math.abs(a2 - a1);
    if (d > Math.PI) d = 2 * Math.PI - d;
    if (d > (55 * Math.PI) / 180) n++;
  }
  return n;
}
// 主轴方向振荡次数（y 或 x 符号变化）
function oscillations(s: Stroke, horizontal: boolean): number {
  const r = resample(s, 6);
  let n = 0;
  let last = 0;
  for (let i = 1; i < r.length; i++) {
    const d = horizontal ? r[i].y - r[i - 1].y : r[i].x - r[i - 1].x;
    const sign = d > 1 ? 1 : d < -1 ? -1 : 0;
    if (sign !== 0) {
      if (last !== 0 && sign !== last) n++;
      last = sign;
    }
  }
  return n;
}

// ---------- 符号检测 ----------
interface Sym {
  kind: "R" | "L" | "C" | "V";
  x0: number; y0: number; x1: number; y1: number;
  terminals: [Pt, Pt];
  ambiguousRL: boolean;
}
interface Gnd {
  x: number; y: number; // 接地点（最上面那条线的中点）
  usedIdx: number[];
}

function detectSymbols(strokes: Stroke[]): { syms: Sym[]; gnds: Gnd[]; wires: Stroke[]; consumed: boolean[] } {
  const consumed = new Array(strokes.length).fill(false);
  const syms: Sym[] = [];
  const wires: Stroke[] = [];
  interface Line { idx: number; cx: number; cy: number; len: number; horiz: boolean; bb: ReturnType<typeof bboxOf> }
  const shortLines: Line[] = [];

  strokes.forEach((s, idx) => {
    if (s.length < 2) { consumed[idx] = true; return; }
    const L = pathLen(s);
    const bb = bboxOf(s);
    const w = bb.x1 - bb.x0;
    const h = bb.y1 - bb.y0;
    const endD = dist(s[0], s[s.length - 1]);
    const closed = endD < Math.max(18, L * 0.22);
    const straight = L > 1 ? endD / L : 1;

    // 闭合且近圆 → 电源（默认电压源，可改电流源）
    if (closed && w > 16 && h > 16 && w / h > 0.55 && w / h < 1.8) {
      consumed[idx] = true;
      const cy = (bb.y0 + bb.y1) / 2;
      syms.push({
        kind: "V", x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1,
        terminals: [{ x: bb.x0, y: cy }, { x: bb.x1, y: cy }],
        ambiguousRL: false,
      });
      return;
    }
    // 折线/波浪 → R 或 L（锯齿急转 = R，平滑振荡 = L，相近时标歧义）
    const horiz = w >= h;
    const osc = oscillations(s, horiz);
    const sharp = sharpTurns(s);
    if (osc >= 2 && Math.max(w, h) > 24) {
      consumed[idx] = true;
      const isL = sharp <= 1; // 平滑半圆波
      const t: [Pt, Pt] = horiz
        ? [{ x: bb.x0, y: (bb.y0 + bb.y1) / 2 }, { x: bb.x1, y: (bb.y0 + bb.y1) / 2 }]
        : [{ x: (bb.x0 + bb.x1) / 2, y: bb.y0 }, { x: (bb.x0 + bb.x1) / 2, y: bb.y1 }];
      syms.push({
        kind: isL ? "L" : "R",
        x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1,
        terminals: t,
        ambiguousRL: sharp >= 2 && sharp <= 4, // 折得不够利落 → 可能是 L 画歪了
      });
      return;
    }
    // 短直线 → 候选：电容极板 / 地线 / 短连线
    if (straight > 0.85 && L < 70) {
      shortLines.push({ idx, cx: (bb.x0 + bb.x1) / 2, cy: (bb.y0 + bb.y1) / 2, len: L, horiz: w >= h, bb });
      return;
    }
    // 其余长直/自由线 → 导线
    wires.push(s);
  });

  // ---- 短直线归组：先地线（≥2 条水平线竖直堆叠、长度递减），再电容（一对平行板）----
  const gnds: Gnd[] = [];
  const usedLine = new Set<number>();
  const horizLines = shortLines.filter((l) => l.horiz);
  for (let i = 0; i < horizLines.length; i++) {
    if (usedLine.has(i)) continue;
    const group = [i];
    for (let j = i + 1; j < horizLines.length; j++) {
      if (usedLine.has(j)) continue;
      const a = horizLines[i];
      const b = horizLines[j];
      const xOverlap = Math.min(a.bb.x1, b.bb.x1) - Math.max(a.bb.x0, b.bb.x0);
      if (xOverlap > -8 && Math.abs(a.cy - b.cy) < 36 && Math.abs(a.cx - b.cx) < 30) group.push(j);
    }
    if (group.length >= 2) {
      group.forEach((g) => usedLine.add(g));
      const lines = group.map((g) => horizLines[g]).sort((a, b) => a.cy - b.cy);
      gnds.push({ x: lines[0].cx, y: lines[0].cy, usedIdx: lines.map((l) => l.idx) });
      lines.forEach((l) => { consumed[l.idx] = true; });
    }
  }
  // 电容：两条平行短线，间距 4..44，投影重叠
  const remaining = shortLines.filter((l) => !consumed[l.idx]);
  for (let i = 0; i < remaining.length; i++) {
    const a = remaining[i];
    if (consumed[a.idx]) continue;
    for (let j = i + 1; j < remaining.length; j++) {
      const b = remaining[j];
      if (a.horiz !== b.horiz) continue;
      const gap = a.horiz ? Math.abs(a.cy - b.cy) : Math.abs(a.cx - b.cx);
      const overlap = a.horiz
        ? Math.min(a.bb.x1, b.bb.x1) - Math.max(a.bb.x0, b.bb.x0)
        : Math.min(a.bb.y1, b.bb.y1) - Math.max(a.bb.y0, b.bb.y0);
      if (gap > 4 && gap < 44 && overlap > Math.min(a.len, b.len) * 0.5) {
        consumed[a.idx] = true;
        consumed[b.idx] = true;
        const x0 = Math.min(a.bb.x0, b.bb.x0), x1 = Math.max(a.bb.x1, b.bb.x1);
        const y0 = Math.min(a.bb.y0, b.bb.y0), y1 = Math.max(a.bb.y1, b.bb.y1);
        const cy = (y0 + y1) / 2;
        const cx = (x0 + x1) / 2;
        syms.push({
          kind: "C", x0, y0, x1, y1,
          terminals: a.horiz
            ? [{ x: cx, y: y0 }, { x: cx, y: y1 }]
            : [{ x: x0, y: cy }, { x: x1, y: cy }],
          ambiguousRL: false,
        });
        break;
      }
    }
  }
  // 落单的短直线 → 并入导线
  for (const l of shortLines) {
    if (!consumed[l.idx]) wires.push(strokes[l.idx]);
  }
  return { syms, gnds, wires, consumed };
}

// ---------- 主入口 ----------
export function recognizeSketch(strokes: Stroke[], W: number, H: number): CircuitFile {
  const { syms, gnds, wires } = detectSymbols(strokes.filter((s) => s.length >= 2));

  // 并查集：端子 + 导线端点
  const pts: Pt[] = [];
  const tag: Array<{ kind: "term"; si: number; ti: number } | { kind: "wire"; wi: number }> = [];
  const termIdx: number[][] = []; // termIdx[si][ti] → pts 下标
  syms.forEach((s, si) => {
    termIdx[si] = [];
    s.terminals.forEach((p, ti) => {
      termIdx[si][ti] = pts.length;
      pts.push(p);
      tag.push({ kind: "term", si, ti });
    });
  });
  const wirePts: Pt[][] = wires.map((w) => resample(w, 10));
  wirePts.forEach((wp, wi) => wp.forEach((p) => { pts.push(p); tag.push({ kind: "wire", wi }); }));

  const parent = pts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => { parent[find(a)] = find(b); };
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (dist(pts[i], pts[j]) < SNAP) union(i, j);
    }
  }
  // 导线中段相交也视为相连（手绘不画跨线跳点）
  const wireRoot = (wi: number) => find(tag.findIndex((t) => t.kind === "wire" && t.wi === wi));
  for (let a = 0; a < wires.length; a++) {
    for (let b = a + 1; b < wires.length; b++) {
      outer: for (const pa of wirePts[a]) {
        for (let k = 1; k < wirePts[b].length; k++) {
          if (distToSeg(pa, wirePts[b][k - 1], wirePts[b][k]) < 6) {
            union(wireRoot(a), wireRoot(b));
            break outer;
          }
        }
      }
    }
  }

  // 收集 net 分组（只保留含端子的组）
  const groups = new Map<number, number[]>();
  tag.forEach((t, i) => {
    if (t.kind !== "term") return;
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(i);
  });
  const netIds = new Map<number, string>();
  let n = 1;
  for (const r of groups.keys()) netIds.set(r, `n${n++}`);

  // 地：有地线符号 → 它所在的组；否则取端子最多、位置最低的组
  let groundRoot: number | null = null;
  for (const g of gnds) {
    let best: { r: number; d: number } | null = null;
    for (const r of groups.keys()) {
      const d = Math.min(...groups.get(r)!.map((i) => dist(pts[i], g)));
      if (!best || d < best.d) best = { r, d };
    }
    if (best && best.d < SNAP * 3) groundRoot = best.r;
    if (groundRoot) break;
  }
  if (groundRoot === null && groups.size > 0) {
    let bestR = -1;
    let bestScore = -1;
    for (const [r, idxs] of groups) {
      const maxY = Math.max(...idxs.map((i) => pts[i].y));
      const score = idxs.length * 1000 + maxY;
      if (score > bestScore) { bestScore = score; bestR = r; }
    }
    groundRoot = bestR;
  }
  if (groundRoot !== null) netIds.set(groundRoot, "0");

  const nx = (v: number) => Number((v / W).toFixed(4));
  const ny = (v: number) => Number((v / H).toFixed(4));

  const counters: Record<string, number> = { R: 0, L: 0, C: 0, V: 0 };
  const components: CircuitFile["components"] = [];
  const uncertain: CircuitFile["uncertain"] = [];
  syms.forEach((s) => {
    counters[s.kind]++;
    const id = `${s.kind}${counters[s.kind]}`;
    const si = syms.indexOf(s);
    const netsOf = s.terminals.map((_, ti) => {
      const r = find(termIdx[si][ti]);
      return netIds.get(r) ?? `n${n++}`;
    });
    components.push({
      id,
      type: s.kind,
      value: s.kind === "R" ? "1k" : s.kind === "L" ? "1m" : s.kind === "C" ? "1u" : "12V",
      pins: s.terminals.map((t, ti) => ({ net: netsOf[ti], xy: [nx(t.x), ny(t.y)] as [number, number] })),
      bbox: [nx(s.x0), ny(s.y0), nx(s.x1 - s.x0), ny(s.y1 - s.y0)],
      confidence: 0.5,
      source: "user",
    });
    uncertain.push({
      target: id,
      reason: s.ambiguousRL
        ? "手绘笔画介于锯齿与波浪之间，请确认是电阻还是电感"
        : s.kind === "V"
          ? "圆形符号按电压源识别；若为电流源请在下方属性面板改类型"
          : "手绘识别，请确认类型与数值",
    });
  });

  const nets = [...netIds.entries()].map(([r, id]) => {
    const jx: Array<[number, number]> = [];
    tag.forEach((t, i) => {
      if (t.kind === "wire" && find(i) === r && jx.length < 24) jx.push([nx(pts[i].x), ny(pts[i].y)]);
    });
    return { id, name: id === "0" ? "地" : id, junctions: jx };
  });

  const notes = gnds.length === 0
    ? "手绘识别：未识别到接地符号，已自动假定端子最多且位置最低的节点为地，请确认"
    : "手绘识别生成";

  return {
    version: 1,
    components,
    nets,
    groundNet: "0",
    uncertain,
    notes,
  };
}

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  if (L2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
