// 手绘电路画板：鼠标/触屏直接画，识别为候选网表（全部待确认，由人确认后进求解）
// 上课用的小改进：
//   1. 落笔吸附 8px 栅格、几乎笔直的笔画自动拉直 → 手画图不再“毛毛虫”，识别率也更高；
//   2. 撤销 / 重做 按钮 + Ctrl+Z / Ctrl+Shift+Z，画错一笔不用整张重来；
//   3. 提示按教材（Sadiku）的画法：电阻锯齿、电源圆圈带 +/−、电容两平行板、地三横线。
import { useCallback, useEffect, useRef, useState } from "react";
import { recognizeSketch, type Stroke } from "../recognition/sketch";
import type { CircuitFile } from "../engine/types";

const W = 880;
const H = 540;
const SNAP = 8;
const STRAIGHTEN_PX = 7; // 偏离首尾连线小于这个距离，就当成直线

const snap = (v: number) => Math.round(v / SNAP) * SNAP;

/** 笔画末了做一次“整理”：几乎水平/垂直/笔直的笔画拉成标准直线 */
function tidyStroke(raw: Stroke): Stroke {
  if (raw.length < 3) return raw;
  const a = raw[0];
  const b = raw[raw.length - 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 12) return raw;
  let maxDev = 0;
  for (const p of raw) {
    const dev = Math.abs((dx * (p.y - a.y) - dy * (p.x - a.x)) / len);
    maxDev = Math.max(maxDev, dev);
  }
  if (maxDev > STRAIGHTEN_PX) return raw;
  // 更接近水平 → 强制水平；更接近垂直 → 强制垂直；否则保留端点直连
  if (Math.abs(dx) >= Math.abs(dy) * 2) {
    const y = snap((a.y + b.y) / 2);
    return [
      { x: snap(a.x), y },
      { x: snap(b.x), y },
    ];
  }
  if (Math.abs(dy) >= Math.abs(dx) * 2) {
    const x = snap((a.x + b.x) / 2);
    return [
      { x, y: snap(a.y) },
      { x, y: snap(b.y) },
    ];
  }
  return [
    { x: snap(a.x), y: snap(a.y) },
    { x: snap(b.x), y: snap(b.y) },
  ];
}

export function SketchPad(props: {
  onDone: (circuit: CircuitFile, image: string) => void;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [redoStack, setRedoStack] = useState<Stroke[][]>([]);
  const drawingRef = useRef<Stroke | null>(null);

  const redraw = (all: Stroke[]) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    // 浅色网格
    ctx.strokeStyle = "#eceee9";
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 24) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y <= H; y += 24) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.strokeStyle = "#1c2321";
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const s of all) {
      if (s.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
      ctx.stroke();
    }
  };

  useEffect(() => {
    redraw(strokes);
  }, [strokes]);

  const undo = useCallback(() => {
    setStrokes((s) => {
      if (s.length === 0) return s;
      setRedoStack((r) => [...r, s]);
      return s.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const last = r[r.length - 1];
      setStrokes(last);
      return r.slice(0, -1);
    });
  }, []);

  const clearAll = () => {
    if (strokes.length === 0) return;
    setRedoStack((r) => [...r, strokes]);
    setStrokes([]);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  const toLocal = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return {
      x: snap(((e.clientX - rect.left) / rect.width) * W),
      y: snap(((e.clientY - rect.top) / rect.height) * H),
    };
  };

  const onDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drawingRef.current = [toLocal(e)];
  };
  const onMove = (e: React.PointerEvent) => {
    const cur = drawingRef.current;
    if (!cur) return;
    const p = toLocal(e);
    const last = cur[cur.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) < 2) return;
    cur.push(p);
    redraw([...strokes, cur]);
  };
  const onUp = () => {
    const cur = drawingRef.current;
    drawingRef.current = null;
    if (cur && cur.length >= 2) {
      setStrokes((s) => [...s, tidyStroke(cur)]);
      setRedoStack([]);
    } else redraw(strokes);
  };

  const recognize = () => {
    const circuit = recognizeSketch(strokes, W, H);
    const image = canvasRef.current!.toDataURL("image/png");
    props.onDone(circuit, image);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3">
      <div className="bg-[#f7f8f5] border border-neutral-400 w-[min(94vw,920px)] p-3 space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">手绘电路 → 识别生成</h2>
          <button onClick={props.onClose} className="text-neutral-500 text-lg leading-none px-1">×</button>
        </div>
        <p className="text-[11px] text-neutral-500">
          按教材画法：电阻画锯齿、电源画圆圈（默认电压源，圈内标 +/−）、电容画两条等长平行板、地画两三横线递减，
          其余长直线当导线；线碰到就算相连，交叉也算相连。落笔会吸附栅格，几乎笔直的笔画自动拉直。
          识别结果全部标"待确认"，类型与数值请在画布上点元件后修改。
        </p>
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          className="w-full border border-neutral-400 bg-white touch-none cursor-crosshair"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerLeave={onUp}
        />
        <div className="flex items-center gap-2">
          <button
            onClick={undo}
            disabled={strokes.length === 0}
            className="px-3 py-1.5 text-xs border border-neutral-400 bg-white hover:border-neutral-600 disabled:opacity-40"
            title="撤销上一笔（Ctrl+Z）"
          >
            ← 撤销
          </button>
          <button
            onClick={redo}
            disabled={redoStack.length === 0}
            className="px-3 py-1.5 text-xs border border-neutral-400 bg-white hover:border-neutral-600 disabled:opacity-40"
            title="重做（Ctrl+Shift+Z）"
          >
            重做 →
          </button>
          <button
            onClick={clearAll}
            disabled={strokes.length === 0}
            className="px-3 py-1.5 text-xs border border-neutral-400 bg-white hover:border-neutral-600 disabled:opacity-40"
          >
            清空
          </button>
          <span className="text-[11px] text-neutral-400">
            {strokes.length} 笔 · 可撤销 {strokes.length} 步 / 可重做 {redoStack.length} 步
          </span>
          <div className="flex-1" />
          <button
            onClick={props.onClose}
            className="px-3 py-1.5 text-xs border border-neutral-400 bg-white"
          >
            取消
          </button>
          <button
            onClick={recognize}
            disabled={strokes.length === 0}
            className="px-4 py-1.5 text-xs bg-[#232a26] text-white hover:bg-neutral-700 disabled:opacity-40"
          >
            识别生成电路
          </button>
        </div>
      </div>
    </div>
  );
}
