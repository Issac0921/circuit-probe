// 电路图画布：两种视图
//   · 标准输出（auto）：标准电路图模块按拓扑唯一确定，教材式正交走线
//   · 创建电路（free）：唯一的手动接线方式——按住端口拖出一笔，导线严格跟着鼠标轨迹；
//     同时元件可以任意拖动摆放（旧的「自由草图 / 点—点连线」已合并进这一个模式）
// 画完点「优化图形」→ 立刻切成教材规范图。
import { useEffect, useMemo, useRef, useState } from "react";
import type { CircuitComponent, CircuitFile, ComponentPlacement, ComponentType } from "../engine/types";
import { defaultDeviceValue, pinCountOf } from "../engine/types";
import { formatSI, parseComponentValue, UNIT_OF_TYPE } from "../engine/units";
import { isAcSource, parseAcSource } from "../engine/ac";
import { fmt, fmtEng, type SolveOutcome } from "../engine/readings";
import { isNonlinear, parseDeviceParams } from "../engine/nonlinear";
import {
  GRID,
  collectNetIds,
  computePhotoLayout,
  nextCompId,
  pinOffsets,
  rotPt,
  type CompLayout,
  type Layout,
  type LayoutMode,
  type NetLayout,
  type Pt,
} from "../engine/layout";
import { computeStandardSchematic } from "../engine/standardSchematic";
import {
  computeHandLayout,
  finishStroke,
  hitPinAt,
  hitWireAt,
  placementsOf,
  smoothPathD,
  validWires,
} from "../engine/handwire";
import { junctionPoints, polishLayout, schematicIssues, type PolishReport } from "../engine/polish";
import { danglingPortCount, isPortWired } from "../engine/connect";
import type { ValidationIssue } from "../engine/validate";
import type { Selection } from "../App";

const STROKE = "#1f2a26";
const PAPER = "#fcfcf9";
const SW = 1.7;
const PROBE = "#0369a1";
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

export { formatSI as fmtUnit };

function compValueText(c: CircuitComponent): { text: string; ok: boolean } {
  if (c.type === "OPAMP") return { text: "", ok: true };
  if (isNonlinear(c.type)) {
    const p = parseDeviceParams(c.type, c.value);
    if ("error" in p) return { text: c.value, ok: false };
    const isPart = p.Is === 1e-14 ? "" : `Is=${p.Is.toExponential(0)} `;
    if (c.type === "D") return { text: `${isPart}n=${p.n}`, ok: true };
    return { text: `β=${p.beta}${isPart ? ` ${isPart.trim()}` : ""}`, ok: true };
  }
  // 交流源：显示「峰值 ∿ 频率」，相位非零时补上
  if ((c.type === "V" || c.type === "I") && isAcSource(c.value)) {
    const ac = parseAcSource(c.value);
    if (!ac) return { text: c.value, ok: false };
    const unit = c.type === "V" ? "V" : "A";
    const ph = Math.abs(ac.phaseDeg) > 1e-9 ? ` ∠${Math.round(ac.phaseDeg)}°` : "";
    return { text: `${formatSI(ac.amp, unit)} ∿${formatSI(ac.freq, "Hz")}${ph}`, ok: true };
  }
  const parsed = parseComponentValue(c.type, c.value);
  if (!parsed.ok) return { text: c.value, ok: false };
  if (c.type === "E" || c.type === "G" || c.type === "H" || c.type === "F") {
    return { text: `×${fmt(parsed.num)}`, ok: true };
  }
  return { text: formatSI(parsed.num, UNIT_OF_TYPE[c.type] ?? ""), ok: true };
}

// ---------- 符号（局部坐标，pin1 在 −x 侧，引线到 ±24） ----------
function SymbolBody({ type, ac }: { type: ComponentType; ac?: boolean }) {
  const lead = (b: number) => (
    <>
      <line x1={-24} y1={0} x2={-b} y2={0} />
      <line x1={b} y1={0} x2={24} y2={0} />
    </>
  );
  switch (type) {
    case "R":
      // 教材（Sadiku）画法：折线锯齿，而不是 IEC 方框
      return (
        <>
          {lead(14)}
          <polyline
            points="-14,0 -11.5,-7 -7,7 -2.5,-7 2,7 6.5,-7 11,7 14,0"
            fill="none"
          />
        </>
      );
    case "C":
      return (
        <>
          {lead(3)}
          <line x1={-3} y1={-8} x2={-3} y2={8} />
          <line x1={3} y1={-8} x2={3} y2={8} />
        </>
      );
    case "L":
      // 教材画法：4 个半圆线圈
      return (
        <>
          {lead(16)}
          <path
            d="M -16 0 A 4 4 0 0 1 -8 0 A 4 4 0 0 1 0 0 A 4 4 0 0 1 8 0 A 4 4 0 0 1 16 0"
            fill="none"
          />
        </>
      );
    case "V":
      // 交流电压源：圆圈内画正弦（Sadiku 图 9.x 的画法）；直流仍是 +/− 号
      return (
        <>
          {lead(13)}
          <circle r={13} fill="#fff" />
          {ac ? (
            <path d="M -7 0 q 3.5 -6.5 7 0 t 7 0" fill="none" />
          ) : (
            <>
              <line x1={-5} y1={-3.5} x2={-5} y2={3.5} />
              <line x1={-8.5} y1={0} x2={-1.5} y2={0} />
              <line x1={2} y1={0} x2={8} y2={0} />
            </>
          )}
        </>
      );
    case "I":
      return (
        <>
          {lead(13)}
          <circle r={13} fill="#fff" />
          {ac ? (
            <>
              <path d="M -7 0 q 3.5 -6.5 7 0 t 7 0" fill="none" />
              <polygon points="0,-8.5 0,-4.5 4,-6.5" fill={STROKE} stroke="none" />
            </>
          ) : (
            <>
              <line x1={-7} y1={0} x2={5} y2={0} />
              <polygon points="8,0 1,-3.4 1,3.4" fill={STROKE} stroke="none" />
            </>
          )}
        </>
      );
    case "E":
    case "H":
      return (
        <>
          {lead(14)}
          <polygon points="0,-9 14,0 0,9 -14,0" fill="#fff" />
          <line x1={-5} y1={-2.4} x2={-5} y2={2.4} />
          <line x1={-8} y1={0} x2={-2} y2={0} />
          <line x1={2} y1={0} x2={8} y2={0} />
          <line x1={-6} y1={-20} x2={-6} y2={-9} />
          <line x1={6} y1={-20} x2={6} y2={-9} />
        </>
      );
    case "G":
    case "F":
      return (
        <>
          {lead(14)}
          <polygon points="0,-9 14,0 0,9 -14,0" fill="#fff" />
          <line x1={-6} y1={0} x2={3} y2={0} />
          <polygon points="7,0 0,-3 0,3" fill={STROKE} stroke="none" />
          <line x1={-6} y1={-20} x2={-6} y2={-9} />
          <line x1={6} y1={-20} x2={6} y2={-9} />
        </>
      );
    case "OPAMP":
      return (
        <>
          <line x1={-31} y1={-5} x2={-19} y2={-5} />
          <line x1={-31} y1={5} x2={-19} y2={5} />
          <line x1={19} y1={0} x2={31} y2={0} />
          <polygon points="-19,-19 -19,19 19,0" fill="#fff" />
          <line x1={-15} y1={-8.5} x2={-15} y2={-1.5} />
          <line x1={-18.5} y1={-5} x2={-11.5} y2={-5} />
          <line x1={-18.5} y1={5} x2={-11.5} y2={5} />
        </>
      );
    case "D":
      return (
        <>
          {lead(9)}
          <polygon points="-9,-8 -9,8 9,0" fill="#fff" />
          <line x1={9} y1={-8} x2={9} y2={8} />
        </>
      );
    case "NPN":
    case "PNP": {
      const arrow = type === "NPN"
        ? "5.6,11.6 -1.9,10.3 0.5,5.9"
        : "0.5,5.9 -1.9,10.3 3.1,15.3";
      return (
        <>
          <line x1={-26} y1={0} x2={-9} y2={0} />
          <line x1={-9} y1={-10} x2={-9} y2={10} />
          <path d="M -9 -4 L 10 -15 L 10 -20" fill="none" />
          <path d="M -9 4 L 10 15 L 10 20" fill="none" />
          <polygon points={arrow} fill={STROKE} stroke="none" />
          <circle cx={-1} cy={0} r={14} fill="none" strokeWidth={1.2} />
        </>
      );
    }
  }
}

function Symbol({
  cl,
  color,
  width,
  flowDir,
}: {
  cl: CompLayout;
  color: string;
  width: number;
  flowDir?: 1 | -1 | 0;
}) {
  const rot = cl.rot;
  return (
    <g transform={`translate(${cl.center.x},${cl.center.y}) rotate(${rot})`}>
      <rect
        x={-cl.hw + 3} y={-cl.hh + 3} width={cl.hw * 2 - 6} height={cl.hh * 2 - 6}
        rx={4} fill={PAPER} stroke="none"
      />
      <g stroke={color} strokeWidth={width} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <SymbolBody
          type={cl.comp.type}
          ac={(cl.comp.type === "V" || cl.comp.type === "I") && isAcSource(cl.comp.value)}
        />
      </g>
      {flowDir ? (
        <polygon
          points={flowDir > 0 ? "-22,-2.6 -16,0 -22,2.6" : "-16,-2.6 -22,0 -16,2.6"}
          fill={color === PROBE ? PROBE : "#0284c7"}
          stroke="none"
          opacity={color === PROBE ? 1 : 0.72}
        />
      ) : null}
    </g>
  );
}

function hitPin(layout: Layout, p: Pt, radius = 12): { id: string; idx: number } | null {
  return hitPinAt(layout, p, radius);
}

function hitNet(layout: Layout, p: Pt, radius = 9): string | null {
  return hitWireAt(layout, p, radius);
}

function Segs({ nl, color, opacity = 1 }: { nl: NetLayout; color: string; opacity?: number }) {
  return (
    <g opacity={opacity}>
      {nl.segs.map((s, i) => (
        <line
          key={i}
          x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y}
          stroke={color} strokeWidth={SW} strokeLinecap="round"
        />
      ))}
    </g>
  );
}

// 节点圆点：只有 3 路及以上交汇才画（拐点不画）——教材惯例
function junctionDots(nl: NetLayout): Pt[] {
  return junctionPoints(nl);
}

// ---------- 创建电路（唯一的手动接线方式） ----------
type OptReport = PolishReport & { handWires?: number; handSegs?: number };

export function SchematicCanvas(props: {
  circuit: CircuitFile;
  setCircuit: (c: CircuitFile) => void;
  result: SolveOutcome;
  issues: ValidationIssue[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  mode: LayoutMode;
  setMode: (m: LayoutMode) => void;
  showValues: boolean;
  setShowValues: (v: boolean) => void;
  onDropComponent: (type: ComponentType | "GND", at: Pt, netId?: string, value?: string) => void;
  /** 进入「创建电路」：把画布当前坐标交给上层锁定（视觉上不跳） */
  onEnterFreeMode?: (placements: Record<string, ComponentPlacement>) => void;
}) {
  const { circuit, result, selection, mode } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 900, h: 560 });
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [showFlow, setShowFlow] = useState(true);
  const [hoverPin, setHoverPin] = useState<Pt | null>(null);
  /** 正在拖出来的这一笔（手绘导线预览） */
  const [stroke, setStroke] = useState<{ pts: Pt[]; ok: boolean; snapPt: Pt | null } | null>(null);
  const dragRef = useRef<
    | { kind: "pan"; sx: number; sy: number; vx: number; vy: number; moved: boolean }
    | { kind: "comp"; id: string; dx: number; dy: number; moved: boolean }
    | { kind: "wire"; id: string; idx: number; net: string; from: Pt; pts: Pt[]; moved: boolean }
    | null
  >(null);
  const [draggingPin, setDraggingPin] = useState<{ id: string; idx: number } | null>(null);
  const movedRef = useRef(false);

  const [hint, setHint] = useState<{ text: string; ok: boolean } | null>(null);
  const hintTimer = useRef<number | undefined>(undefined);
  const say = (text: string, ok = true) => {
    setHint({ text, ok });
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 3200);
  };

  // 端口占用：节点上 ≥2 个引脚就算“连上了”，否则是悬空端口（画红圈）
  const pinIsWired = (net: string) => isPortWired(circuit, net);
  const danglingPins = useMemo(() => danglingPortCount(circuit), [circuit]);

  // 核心：mode === "auto" 时严格使用「标准电路图输出模块」，仅由拓扑唯一决定；
  // 之后统一过一遍 polish（正交化 / 共线合并 / 去零长），渲染前图面就是干净的
  // mode === "free"（手绘接线）时反过来：绝不做正交化，用户画的歪线原样画出来
  const polished = useMemo(() => {
    const raw =
      mode === "auto" ? computeStandardSchematic(circuit)
      : mode === "free" ? computeHandLayout(circuit)
      : computePhotoLayout(circuit);
    const before = schematicIssues(raw);
    if (mode === "free") {
      const dots = raw.nets.reduce((n, nl) => n + junctionPoints(nl).length, 0);
      const hand = validWires(circuit).length;
      let handSegs = 0;
      for (const nl of raw.nets) for (const p of nl.handPaths ?? []) handSegs += Math.max(0, p.length - 1);
      const report: OptReport = {
        mergedSegs: 0, droppedSegs: 0, orthoFixed: 0, junctionDots: dots, handWires: hand, handSegs,
      };
      return { layout: raw, before, report };
    }
    return { ...polishLayout(raw, { snap: false }), before };
  }, [circuit, mode]);
  const layout = polished.layout;
  const reportRef = useRef<OptReport | null>(null);
  reportRef.current = polished.report;
  const handPathCount = useMemo(() => validWires(circuit).length, [circuit]);

  const errTargets = useMemo(() => new Set([
    ...(!result.ok ? result.targets : []),
    ...props.issues.map((i) => i.target),
  ]), [result, props.issues]);
  const uncertainTargets = useMemo(() => new Set([
    ...circuit.uncertain.map((u) => u.target),
    ...circuit.components.filter((c) => c.confidence < 0.8).map((c) => c.id),
  ]), [circuit]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const fitView = () => {
    const b = layout.bounds;
    const bw = Math.max(1, b.x1 - b.x0);
    const bh = Math.max(1, b.y1 - b.y0);
    const k = Math.max(0.35, Math.min(1.25, Math.min(size.w / bw, size.h / bh) * 0.88));
    setView({
      k,
      x: (size.w - bw * k) / 2 - b.x0 * k,
      y: (size.h - bh * k) / 2 - b.y0 * k,
    });
  };

  // fitKey 只看拓扑结构、元件数量与模式：改数值 / 挪元件 / 画线时视角不跳
  const fitKey =
    circuit.components.map((c) => `${c.id}:${c.pins.map((p) => p.net).join("/")}`).join(",") +
    "|" + circuit.nets.map((n) => n.id).join(",") + "|" + circuit.groundNet + "|" + mode;
  const lastFit = useRef({ key: "", w: 0, h: 0 });
  useEffect(() => {
    // 正在拖线 / 拖元件时绝不重设视角：否则鼠标到世界坐标的映射会在手势中途变掉
    if (dragRef.current) return;
    const cur = lastFit.current;
    if (cur.key !== fitKey || Math.abs(cur.w - size.w) > 1 || Math.abs(cur.h - size.h) > 1) {
      lastFit.current = { key: fitKey, w: size.w, h: size.h };
      fitView();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, size]);

  const toWorld = (e: { clientX: number; clientY: number }): Pt => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left - view.x) / view.k, y: (e.clientY - rect.top - view.y) / view.k };
  };

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      setView((v) => {
        const k2 = Math.max(0.35, Math.min(2.2, v.k * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
        const wx = (mx - v.x) / v.k;
        const wy = (my - v.y) / v.k;
        return { k: k2, x: mx - wx * k2, y: my - wy * k2 };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // ---------- 拖拽（标准输出模式下锁定结构：拖元件不破坏电路；手绘模式可自由摆放 + 手绘接线） ----------
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    const w = toWorld(e);
    if (!d) {
      const hp = hitPin(layout, w);
      setHoverPin(hp ? layout.comps.find((c) => c.comp.id === hp.id)?.pins[hp.idx] ?? null : null);
      return;
    }
    if (d.kind === "pan") {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) {
        d.moved = true;
        movedRef.current = true;
      }
      setView((v) => ({ ...v, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }));
    } else if (d.kind === "comp") {
      d.moved = true;
      movedRef.current = true;
      props.setCircuit(moveComponent(circuit, d.id, w.x - d.dx, w.y - d.dy));
    } else {
      // 手绘接线：轨迹严格跟着鼠标走（每 1.5px 存一个点，松手时再抽稀）
      movedRef.current = true;
      const last = d.pts[d.pts.length - 1];
      if (Math.hypot(w.x - last.x, w.y - last.y) >= 1.5) d.pts.push(w);
      if (Math.hypot(w.x - d.from.x, w.y - d.from.y) > 3) d.moved = true;
      const hp = hitPin(layout, w, 13);
      const hpPin = hp ? layout.comps.find((c) => c.comp.id === hp.id)?.pins[hp.idx] ?? null : null;
      const hpNet = hp ? circuit.components.find((c) => c.id === hp.id)?.pins[hp.idx]?.net : undefined;
      const netHit = hp ? null : hitNet(layout, w, 10);
      const ok = Boolean((hp && hpNet && hpNet !== d.net) || (!hp && netHit && netHit !== d.net));
      setStroke({ pts: [...d.pts, w], ok, snapPt: hpPin ?? (netHit ? w : null) });
    }
  };

  const endDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    const w = toWorld(e);
    if (d.kind === "pan") {
      setTimeout(() => { movedRef.current = false; }, 0);
      return;
    }
    if (d.kind === "comp") {
      if (d.moved) {
        const p = circuit.layout?.[d.id];
        if (p) {
          props.setCircuit({
            ...circuit,
            layout: {
              ...circuit.layout,
              [d.id]: { x: Math.round(p.x / GRID) * GRID, y: Math.round(p.y / GRID) * GRID, rot: p.rot },
            },
          });
        }
      }
      setTimeout(() => { movedRef.current = false; }, 0);
      return;
    }
    // 创建电路：收笔
    setStroke(null);
    setDraggingPin(null);
    if (!d.moved) {
      // 只点了一下端口没拖：不再有「点—点自动连线」，提示正确手势
      say("接线要按住端口往另一个端口拖一笔（不是点一下）：松手落在端口或导线上就接通", false);
      setTimeout(() => { movedRef.current = false; }, 0);
      return;
    }
    const hp = hitPin(layout, w, 13);
    const hpNet = hp ? circuit.components.find((c) => c.id === hp.id)?.pins[hp.idx]?.net : undefined;
    const targetNet = hp ? hpNet ?? null : hitNet(layout, w, 10);
    if (targetNet) {
      const end = hp ? layout.comps.find((c) => c.comp.id === hp.id)!.pins[hp.idx] : w;
      const done = finishStroke(circuit, {
        from: { id: d.id, idx: d.idx },
        pts: [d.from, ...d.pts, end],
        targetNet,
        targetPin: hp ? { id: hp.id, idx: hp.idx } : null,
      });
      if (done.circuit !== circuit) props.setCircuit(done.circuit);
      say(done.message, done.ok);
    } else {
      say("松手的位置没落在端口或导线上，这一笔没接上：再拖一次即可", false);
    }
    setTimeout(() => { movedRef.current = false; }, 0);
  };

  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    movedRef.current = false;
    dragRef.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
  };

  const startCompDrag = (e: React.PointerEvent, cl: CompLayout) => {
    // 「创建电路」里元件可以任意摆位置；标准输出/原图对照下位置由排版决定，拖元件 = 平移画布
    if (mode !== "free") {
      return;
    }
    e.stopPropagation();
    movedRef.current = false;
    const w = toWorld(e);
    dragRef.current = { kind: "comp", id: cl.comp.id, dx: w.x - cl.center.x, dy: w.y - cl.center.y, moved: false };
  };

  /** 进入「创建电路」：让上层把画布当前坐标锁定下来，画面上不跳 */
  const enterFree = () => {
    props.onEnterFreeMode?.(placementsOf(layout.comps));
    if (!props.onEnterFreeMode) props.setMode("free");
  };

  const startPinDrag = (e: React.PointerEvent, cl: CompLayout, idx: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    movedRef.current = false;
    const net = cl.comp.pins[idx].net;
    dragRef.current = { kind: "wire", id: cl.comp.id, idx, net, from: cl.pins[idx], pts: [cl.pins[idx]], moved: false };
    setDraggingPin({ id: cl.comp.id, idx });
    setStroke({ pts: [cl.pins[idx]], ok: false, snapPt: null });
    // 不管当前在哪个模式：一按端口就切到手绘接线（先把当前坐标锁住，视觉上不跳）
    if (mode !== "free") enterFree();
  };

  const clickEmpty = () => {
    if (!movedRef.current) props.onSelect(null);
  };

  // 导出当前（已优化）电路图为 SVG：白底、无边距、去掉交互热区
  const exportSvg = () => {
    const src = svgRef.current;
    if (!src) return;
    const NS = "http://www.w3.org/2000/svg";
    const clone = src.cloneNode(true) as SVGSVGElement;
    clone.querySelectorAll('rect[fill="url(#grid)"]').forEach((n) => n.remove());
    clone.querySelectorAll('line[stroke="transparent"]').forEach((n) => n.remove());
    clone.querySelectorAll('path[stroke="transparent"]').forEach((n) => n.remove());
    clone.querySelectorAll('circle[fill="transparent"]').forEach((n) => n.remove());
    clone.querySelectorAll("polyline[stroke-dasharray]").forEach((n) => n.remove());
    const g = clone.querySelector("g");
    g?.setAttribute("transform", "translate(0,0) scale(1)");
    const b = layout.bounds;
    const pad = 20;
    const w = Math.max(80, Math.round(b.x1 - b.x0 + pad * 2));
    const h = Math.max(60, Math.round(b.y1 - b.y0 + pad * 2));
    clone.setAttribute("xmlns", NS);
    clone.setAttribute("viewBox", `${b.x0 - pad} ${b.y0 - pad} ${w} ${h}`);
    clone.setAttribute("width", String(w));
    clone.setAttribute("height", String(h));
    clone.removeAttribute("class");
    clone.removeAttribute("style");
    const bg = document.createElementNS(NS, "rect");
    bg.setAttribute("x", String(b.x0 - pad));
    bg.setAttribute("y", String(b.y0 - pad));
    bg.setAttribute("width", String(w));
    bg.setAttribute("height", String(h));
    bg.setAttribute("fill", "#ffffff");
    clone.insertBefore(bg, clone.firstChild);
    const xml = new XMLSerializer().serializeToString(clone);
    const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `电路图_${circuit.components.length}元件.svg`;
    a.click();
    URL.revokeObjectURL(url);
    say("已导出 SVG（矢量图，可直接插进报告/作业）");
  };

  // 「优化图形」：回到标准输出并重排，然后报告这次做了什么
  // 手绘接线 → 标准图是这一步的核心：歪线全部换成正交走线，节点重新对齐
  const optimize = () => {
    const handWires = reportRef.current?.handWires ?? handPathCount;
    const handSegs = reportRef.current?.handSegs ?? 0;
    const beforeDiag = polished.before.diagonals;
    // 优化后的结果直接算一遍（不能等 setMode 生效后再读，那时的 report 已经换了）
    const after = polishLayout(computeStandardSchematic(circuit), { snap: false }).report;
    const wasFree = mode === "free";
    props.setMode("auto");
    window.setTimeout(() => {
      fitView();
      say(
        wasFree
          ? `已优化成教材图：${handWires} 根手绘导线（${handSegs} 段歪线）→ 全部正交走线 · ` +
            `共线合并 ${after.mergedSegs} 段 · 节点圆点 ${after.junctionDots} 个 · 元件重新按规范对齐`
          : `已按教材规范优化：正交走线 · 共线合并 ${after.mergedSegs} 段 · 去掉碎段 ${after.droppedSegs} 段 · ` +
            `节点圆点 ${after.junctionDots} 个${beforeDiag ? ` · 斜线 ${beforeDiag} 处已拉直` : ""}`,
      );
    }, 30);
  };

  const onDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("application/x-probe-component")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData("application/x-probe-component");
    if (!raw) return;
    e.preventDefault();
    const val = e.dataTransfer.getData("application/x-probe-value") || undefined;
    const w = toWorld(e);
    const net = hitNet(layout, w, 14);
    props.onDropComponent(
      raw as ComponentType | "GND",
      { x: Math.round(w.x / GRID) * GRID, y: Math.round(w.y / GRID) * GRID },
      net ?? undefined,
      val,
    );
  };

  const selComp = selection?.kind === "comp" ? circuit.components.find((c) => c.id === selection.id) : null;
  const selLayout = selComp ? layout.comps.find((c) => c.comp.id === selComp.id) : null;
  const selReading = result.ok && selComp ? result.elem.get(selComp.id) : null;
  const selDev = result.ok && selComp ? result.devices.get(selComp.id) : undefined;
  const cardPos = (() => {
    if (!selLayout) return null;
    const right = {
      x: view.x + (selLayout.center.x + selLayout.hw + 14) * view.k,
      y: Math.max(44, Math.min(size.h - 140, view.y + (selLayout.center.y - 26) * view.k)),
    };
    const left = {
      x: Math.max(8, view.x + (selLayout.center.x - selLayout.hw - 14) * view.k - 188),
      y: right.y,
    };
    return right.x + 190 > size.w ? left : right;
  })();

  const hasBbox =
    circuit.components.length > 0 &&
    circuit.components.every((c) => c.bbox[2] > 0 && c.bbox[3] > 0);

  return (
    <div
      ref={wrapRef}
      className="flex-1 min-h-0 relative bg-[#fcfcf9] overflow-hidden"
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <svg
        ref={svgRef}
        className="w-full h-full touch-none select-none block"
        onPointerDown={startPan}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        onClick={clickEmpty}
      >
        <defs>
          <pattern id="grid" width="16" height="16" patternUnits="userSpaceOnUse">
            <path d="M 16 0 L 0 0 0 16" fill="none" stroke="#ededE6" strokeWidth="0.6" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid)" />

        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {/* 走线 */}
          {layout.nets.map((nl) => {
            const selected = selection?.kind === "net" && selection.id === nl.id;
            const bad = errTargets.has(nl.id);
            const color = bad ? "#dc2626" : selected ? "#0284c7" : STROKE;
            return (
              <g key={nl.id}>
                <Segs nl={nl} color={color} />
                {/* 手绘导线：原样重画用户拖出来的轨迹（平滑笔触），不做任何正交化 */}
                {(nl.handPaths ?? []).map((pts, i) => (
                  <path
                    key={`hp${i}`}
                    data-probe-handwire={nl.id}
                    d={smoothPathD(pts)}
                    fill="none"
                    stroke={color}
                    strokeWidth={1.9}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
                <g stroke={color} strokeWidth={SW} strokeLinecap="round">
                  {junctionDots(nl).map((p, i) => (
                    <circle key={i} cx={p.x} cy={p.y} r={2.6} fill={color} stroke="none" />
                  ))}
                  {(nl.handDots ?? []).map((p, i) => (
                    <circle key={`hd${i}`} cx={p.x} cy={p.y} r={2.8} fill={color} stroke="none" />
                  ))}
                </g>
                {nl.isGround && <GroundSymbol nl={nl} color={color} />}
                {nl.segs.map((s, i) => (
                  <line
                    key={`h${i}`}
                    x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y}
                    stroke="transparent" strokeWidth={12}
                    style={{ cursor: "pointer" }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); if (!movedRef.current) props.onSelect({ kind: "net", id: nl.id }); }}
                  />
                ))}
                {(nl.handPaths ?? []).map((pts, i) => (
                  <path
                    key={`hc${i}`}
                    d={smoothPathD(pts)}
                    fill="none" stroke="transparent" strokeWidth={12}
                    style={{ cursor: "pointer" }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); if (!movedRef.current) props.onSelect({ kind: "net", id: nl.id }); }}
                  />
                ))}
                {result.ok && (
                  <text
                    x={nl.labelAt.x} y={nl.labelAt.y}
                    fontSize={10.5} fontFamily={MONO} fill={nl.isGround ? "#6b7280" : "#075985"}
                    stroke={PAPER} strokeWidth={3.5} paintOrder="stroke"
                  >
                    {nl.isGround ? "0 V" : formatSI(result.nodeV.get(nl.id) ?? 0, "V")}
                  </text>
                )}
              </g>
            );
          })}

          {/* 创建电路：这一笔的原样轨迹（跟着鼠标走，允许歪、允许绕） */}
          {stroke && stroke.pts.length > 1 && (
            <g data-probe-stroke="1">
              <path
                d={smoothPathD(stroke.pts)}
                fill="none"
                stroke={stroke.ok ? "#059669" : "#0f172a"}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.92}
              />
              {stroke.snapPt && (
                <circle
                  cx={stroke.snapPt.x} cy={stroke.snapPt.y} r={7}
                  fill="none" stroke={stroke.ok ? "#059669" : "#94a3b8"} strokeWidth={2}
                />
              )}
            </g>
          )}

          {/* 元件 */}
          {layout.comps.map((cl) => {
            const c = cl.comp;
            const selected = selection?.kind === "comp" && selection.id === c.id;
            const uncertain = uncertainTargets.has(c.id);
            const bad = errTargets.has(c.id);
            const val = compValueText(c);
            const rd = result.ok ? result.elem.get(c.id) : null;
            const flowDir: 1 | -1 | 0 =
              showFlow && rd && Math.abs(rd.i) > 1e-9 && c.type !== "OPAMP" && c.type !== "NPN" && c.type !== "PNP"
                ? (rd.i >= 0 ? 1 : -1)
                : 0;
            const labelAt = cl.labelAt ?? { x: cl.center.x, y: cl.center.y + cl.hh + 15 };
            const labelAnchor = cl.labelAnchor ?? "middle";
            const labelY = labelAt.y;
            const valueY = labelAt.y + 13;
            return (
              <g
                key={c.id}
                opacity={uncertain ? 0.6 : 1}
                style={{ cursor: mode === "free" ? "grab" : "pointer" }}
                onPointerDown={(e) => startCompDrag(e, cl)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (movedRef.current) return;
                  props.onSelect({ kind: "comp", id: c.id });
                }}
              >
                <Symbol cl={cl} color={selected ? PROBE : STROKE} width={selected ? 2.3 : SW} flowDir={flowDir} />
                {/* 端口热区：按住就是唯一接线手势（拖一笔），端口数决定能接几根线 */}
                {cl.pins.map((p, i) => {
                  const wired = pinIsWired(c.pins[i].net);
                  const isHovered = hoverPin && Math.hypot(hoverPin.x - p.x, hoverPin.y - p.y) < 2;
                  return (
                    <g key={i}>
                      {/* 固定器件接口端钮：已连线显示极简实心端子点，未连线显示红色虚线端口圈 */}
                      {wired ? (
                        <circle
                          cx={p.x} cy={p.y} r={2.2}
                          fill={PAPER} stroke={selected ? PROBE : STROKE} strokeWidth={1.3}
                          pointerEvents="none"
                        />
                      ) : (
                        <circle
                          cx={p.x} cy={p.y} r={4.5}
                          fill={PAPER} stroke="#dc2626" strokeWidth={1.3}
                          strokeDasharray="2.5 2.5" pointerEvents="none"
                        />
                      )}
                      {isHovered && (
                        <circle
                          cx={p.x} cy={p.y} r={6.5}
                          fill="none" stroke="#059669" strokeWidth={1.8}
                          pointerEvents="none"
                        />
                      )}
                      <circle
                        cx={p.x} cy={p.y} r={mode === "free" ? 10 : 7.5}
                        data-probe-pin={`${c.id}:${i}`}
                        fill={draggingPin && draggingPin.id === c.id && draggingPin.idx === i ? PROBE : "transparent"}
                        style={{ cursor: "crosshair" }}
                        onPointerDown={(e) => startPinDrag(e, cl, i)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </g>
                  );
                })}
                <text
                  x={labelAt.x} y={labelY} textAnchor={labelAnchor}
                  fontSize={11} fontWeight={600} fill={selected ? PROBE : STROKE}
                  stroke={PAPER} strokeWidth={3} paintOrder="stroke"
                >
                  {c.id}
                </text>
                {val.text && (
                  <text
                    x={labelAt.x} y={valueY} textAnchor={labelAnchor}
                    fontSize={10.5} fontFamily={MONO} fill={val.ok ? "#4b5563" : "#dc2626"}
                    stroke={PAPER} strokeWidth={3} paintOrder="stroke"
                  >
                    {val.text}
                  </text>
                )}
                {props.showValues && result.ok && rd && (
                  <g fontFamily={MONO} fontSize={9.5} fill="#0f766e">
                    <text x={cl.center.x} y={cl.center.y - cl.hh - 20} textAnchor="middle" stroke={PAPER} strokeWidth={3} paintOrder="stroke">
                      {`U ${fmtEng(rd.v, "V")}`}
                    </text>
                    <text x={cl.center.x} y={cl.center.y - cl.hh - 8} textAnchor="middle" stroke={PAPER} strokeWidth={3} paintOrder="stroke">
                      {`I ${fmtEng(rd.i, "A")} · P ${fmtEng(rd.p, "W")}`}
                    </text>
                  </g>
                )}
                {selected && (
                  <rect
                    x={cl.center.x - cl.hw - 5} y={cl.center.y - cl.hh - 5}
                    width={cl.hw * 2 + 10} height={cl.hh * 2 + 10}
                    fill="none" stroke="#0284c7" strokeWidth={1.4} strokeDasharray="5 3" rx={4}
                  />
                )}
                {uncertain && (
                  <g>
                    <rect
                      x={cl.center.x - cl.hw - 4} y={cl.center.y - cl.hh - 4}
                      width={cl.hw * 2 + 8} height={cl.hh * 2 + 8}
                      fill="none" stroke="#f59e0b" strokeWidth={1.4} rx={4}
                    />
                    <circle cx={cl.center.x + cl.hw + 4} cy={cl.center.y - cl.hh - 4} r={7} fill="#f59e0b" />
                    <text x={cl.center.x + cl.hw + 4} y={cl.center.y - cl.hh - 0.5} textAnchor="middle" fontSize={10} fontWeight={700} fill="#fff">?</text>
                  </g>
                )}
                {bad && (
                  <g>
                    <rect
                      x={cl.center.x - cl.hw - 4} y={cl.center.y - cl.hh - 4}
                      width={cl.hw * 2 + 8} height={cl.hh * 2 + 8}
                      fill="none" stroke="#dc2626" strokeWidth={1.4} rx={4}
                    />
                    <circle cx={cl.center.x - cl.hw - 4} cy={cl.center.y - cl.hh - 4} r={7} fill="#dc2626" />
                    <text x={cl.center.x - cl.hw - 4} y={cl.center.y - cl.hh - 0.5} textAnchor="middle" fontSize={10} fontWeight={700} fill="#fff">!</text>
                  </g>
                )}
              </g>
            );
          })}

          {hoverPin && <circle cx={hoverPin.x} cy={hoverPin.y} r={5} fill="none" stroke={PROBE} strokeWidth={1.6} />}
        </g>
      </svg>

      {/* 选中元件读数卡（HTML 浮层，不随画布缩放） */}
      {selComp && cardPos && (result.ok || selDev) && (
        <div
          className="absolute z-10 bg-white border border-sky-700 shadow-sm text-[11px] pointer-events-none"
          style={{ left: cardPos.x, top: cardPos.y, width: 186 }}
        >
          <div className="px-2 py-1 border-b border-sky-200 flex justify-between text-sky-900">
            <b>{selComp.id}</b>
            <span>{selDev ? selDev.region : compValueText(selComp).text}</span>
          </div>
          <div className="px-2 py-1 space-y-0.5 font-mono">
            {selDev ? (
              selDev.rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2">
                  <span className="text-neutral-500">{k}</span><span>{v}</span>
                </div>
              ))
            ) : selReading ? (
              <>
                <div className="flex justify-between"><span className="text-neutral-500">U</span><span>{formatSI(selReading.v, "V")}</span></div>
                <div className="flex justify-between"><span className="text-neutral-500">I</span><span>{formatSI(selReading.i, "A")}</span></div>
                <div className="flex justify-between"><span className="text-neutral-500">P</span><span>{formatSI(selReading.p, "W")}</span></div>
              </>
            ) : (
              <span className="text-neutral-500">无读数</span>
            )}
          </div>
          {selDev?.note && <div className="px-2 pb-1 text-[10px] text-amber-800">{selDev.note}</div>}
        </div>
      )}

      {/* 顶部工具栏：两个视图 —— 标准输出（看规范图）/ 创建电路（唯一的动手接线方式） */}
      <div className="absolute top-2 left-2 right-2 z-10 flex items-center gap-1 flex-wrap text-[11px] pointer-events-none">
        <div className="flex border border-neutral-400 bg-white pointer-events-auto">
          <button
            onClick={() => props.setMode("auto")}
            className={`px-2 py-1 ${mode === "auto" ? "bg-neutral-800 text-white font-medium" : ""}`}
            title="标准输出：仅由节点连接关系唯一确定电路图，教材式正交走线"
          >
            标准输出
          </button>
          <button
            onClick={enterFree}
            className={`px-2 py-1 border-l border-neutral-400 ${mode === "free" ? "bg-neutral-800 text-white font-medium" : ""}`}
            title="创建电路：拖元件任意摆位 + 按住端口拖出导线（唯一接线方式），画完点「优化图形」"
          >
            创建电路
          </button>
          {hasBbox && (
            <button
              onClick={() => props.setMode("photo")}
              className={`px-2 py-1 border-l border-neutral-400 ${mode === "photo" ? "bg-neutral-800 text-white" : ""}`}
              title="按识别原图的 bbox 位置对照查看（只看，不改接线）"
            >
              原图位置
            </button>
          )}
        </div>

        <button
          onClick={() => props.setShowValues(!props.showValues)}
          className={`px-2 py-1 border pointer-events-auto ${props.showValues ? "bg-neutral-800 text-white border-neutral-800" : "bg-white border-neutral-400"}`}
          title="在每个元件旁标出 U / I / P"
        >
          全部读数
        </button>

        <button
          onClick={optimize}
          className={`px-2 py-1 border pointer-events-auto ${
            mode === "free"
              ? "border-emerald-600 bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
              : "border-emerald-500 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
          }`}
          title="按教材制图规范重排：歪线拉直成正交走线、等距对齐、拐点不打点、标号避让"
        >
          优化图形
        </button>

        {mode === "free" && selection?.kind === "comp" && (
          <button
            onClick={() => props.setCircuit(rotateComponent(circuit, selection.id))}
            className="px-2 py-1 border border-neutral-400 bg-white pointer-events-auto"
            title="把选中的元件旋转 90°（接在上面的手绘导线会跟着走）"
          >
            旋转 90°
          </button>
        )}

        <button
          onClick={exportSvg}
          className="px-2 py-1 border border-neutral-400 bg-white pointer-events-auto"
          title="把当前（优化后）的电路图导出为 SVG 矢量图"
        >
          导出图
        </button>

        <button
          onClick={() => setShowFlow((v) => !v)}
          className={`px-2 py-1 border pointer-events-auto ${showFlow ? "border-sky-600 bg-sky-50 text-sky-800" : "bg-white border-neutral-400 text-neutral-600"}`}
          title="显示各支路实际电流方向箭头"
        >
          流向
        </button>

        {mode === "auto" && (
          <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 bg-emerald-50 border border-emerald-300 text-emerald-800 text-[10px] pointer-events-auto">
            拓扑唯一锁定
          </span>
        )}

        {mode === "free" && (
          <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 bg-neutral-100 border border-neutral-400 text-neutral-700 text-[10px] pointer-events-auto">
            创建电路 · 拖元件摆位 + 手绘接线
          </span>
        )}

        {danglingPins > 0 && (
          <span className="inline-flex items-center px-1.5 py-0.5 bg-red-50 border border-red-300 text-red-800 text-[10px] pointer-events-auto">
            未连端口 {danglingPins}
          </span>
        )}

        {hint && (
          <span
            className={`inline-flex items-center px-2 py-0.5 border text-[10px] pointer-events-auto ${
              hint.ok ? "bg-white border-sky-500 text-sky-900" : "bg-amber-50 border-amber-500 text-amber-900"
            }`}
          >
            {hint.text}
          </span>
        )}
      </div>

      {/* 右下：缩放 */}
      <div className="absolute bottom-2 right-2 z-10 flex gap-1">
        <button
          onClick={() => setView((v) => ({ ...v, k: Math.min(2.2, v.k * 1.2) }))}
          className="w-7 h-7 bg-white border border-neutral-400 text-sm"
        >＋</button>
        <button
          onClick={() => setView((v) => ({ ...v, k: Math.max(0.35, v.k / 1.2) }))}
          className="w-7 h-7 bg-white border border-neutral-400 text-sm"
        >－</button>
        <button onClick={fitView} className="h-7 px-2 bg-white border border-neutral-400 text-[11px]">复位</button>
      </div>

      <div className="hidden sm:block absolute bottom-2 left-2 z-10 text-[10px] text-neutral-500 bg-white/85 px-1.5 py-0.5">
        {stroke
          ? "正在画线：松手落在端口/导线上即接通 · 落在空白处作废"
          : mode === "free"
            ? "创建电路：按住端口拖出导线（可以歪）· 拖元件任意摆位 · R 旋转 · Ctrl+Z 撤回 · 点「优化图形」变教材图"
            : "标准输出：按拓扑唯一确定的规范图 · 拖空白平移 · 滚轮缩放 · 点「创建电路」动手接线"}
      </div>
    </div>
  );
}

function GroundSymbol({ nl, color }: { nl: NetLayout; color: string }) {
  const cx = nl.groundPt?.x ?? 0;
  const y = nl.groundPt?.y ?? 0;
  return (
    <g stroke={color} strokeWidth={SW} strokeLinecap="round">
      <line x1={cx - 10} y1={y} x2={cx + 10} y2={y} />
      <line x1={cx - 6} y1={y + 5} x2={cx + 6} y2={y + 5} />
      <line x1={cx - 2.5} y1={y + 10} x2={cx + 2.5} y2={y + 10} />
    </g>
  );
}

function moveComponent(c: CircuitFile, id: string, x: number, y: number): CircuitFile {
  const p = c.layout?.[id];
  return {
    ...c,
    layout: {
      ...(c.layout ?? {}),
      [id]: { x: Math.round(x / GRID) * GRID, y: Math.round(y / GRID) * GRID, rot: p?.rot ?? 0 },
    },
  };
}

// 把新元件放入网表（引脚各分配独立节点，待接线；标准输出模式下自动归入待接线区）
export function placeComponent(circuit: CircuitFile, type: ComponentType, at: Pt): CircuitFile {
  const id = nextCompId(circuit, type);
  const n = pinCountOf(type);
  const nets = [...circuit.nets];
  const used = new Set(collectNetIds(circuit));
  let k = 1;
  const fresh = () => {
    while (used.has(`n${k}`)) k++;
    const s = `n${k}`;
    used.add(s);
    nets.push({ id: s, junctions: [] });
    return s;
  };
  const pins: CircuitComponent["pins"] = [];
  for (let i = 0; i < n; i++) pins.push({ net: fresh(), xy: [0, 0] });
  const comp: CircuitComponent = {
    id,
    type,
    value:
      type === "R" ? "1k"
      : type === "V" ? "5V"
      : type === "I" ? "1m"
      : type === "C" ? "1u"
      : type === "L" ? "1m"
      : type === "D" || type === "NPN" || type === "PNP" ? defaultDeviceValue(type)
      : "1",
    pins,
    bbox: [0, 0, 0, 0],
    confidence: 1,
    source: "user",
  };
  return {
    ...circuit,
    components: [...circuit.components, comp],
    nets,
    layout: { ...(circuit.layout ?? {}), [id]: { x: at.x, y: at.y, rot: 0 } },
  };
}

export function rotateComponent(circuit: CircuitFile, id: string): CircuitFile {
  const p = circuit.layout?.[id];
  const rot = (((p?.rot ?? 0) + 90) % 360) as 0 | 90 | 180 | 270;
  const center = p ?? { x: 200, y: 200 };
  return { ...circuit, layout: { ...(circuit.layout ?? {}), [id]: { x: center.x, y: center.y, rot } } };
}

export { pinOffsets, rotPt };
