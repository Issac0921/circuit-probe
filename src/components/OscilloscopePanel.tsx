// 迷你示波器面板：由接入的 CircuitJS1 逐帧推进时间，绘制纯 SVG 瞬态波形
// 当电路含 C 或 L 时自动激活，拖动参数滑块时波形实时联动
import { useDeferredValue, useMemo, useState } from "react";
import type { CircuitFile } from "../engine/types";
import { solveTransient } from "../engine/transient";
import { formatSI } from "../engine/units";
import type { Selection } from "../App";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

export function OscilloscopePanel(props: {
  circuit: CircuitFile;
  selection: Selection;
  blocked: boolean;
}) {
  const { circuit, selection, blocked } = props;
  const hasReactive = useMemo(
    () => circuit.components.some((c) => c.type === "C" || c.type === "L"),
    [circuit.components],
  );
  const [channelMode, setChannelMode] = useState<"auto" | "voltage" | "current">("auto");

  const deferredCircuit = useDeferredValue(circuit);
  const tran = useMemo(() => {
    if (!hasReactive || blocked) return null;
    return solveTransient(deferredCircuit);
  }, [deferredCircuit, hasReactive, blocked]);

  if (!hasReactive || blocked || !tran) return null;

  if (!tran.ok) {
    return (
      <section>
        <h2 className="text-xs font-semibold text-neutral-600 mb-2">瞬态波形（示波器）</h2>
        <p className="bg-white border border-neutral-300 p-2 text-[11px] text-red-700">
          瞬态求解失败：{tran.message}
        </p>
      </section>
    );
  }

  // 决定追踪的通道：优先选中元件/节点，否则默认第一个电容/电感电压
  const selComp = selection?.kind === "comp"
    ? circuit.components.find((c) => c.id === selection.id)
    : null;
  const defaultReactive = circuit.components.find((c) => c.type === "C" || c.type === "L") ?? null;

  let label = "";
  let unit = "V";
  let series: Array<{ t: number; y: number }> = [];

  // 新内核 t=0 为零状态（储能元件初始能量为 0），跳过首点避免左端垂直跳变
  const tranPts = tran.points.length > 2 ? tran.points.slice(1) : tran.points;

  if (selection?.kind === "net") {
    const netName = circuit.nets.find((n) => n.id === selection.id)?.name ?? selection.id;
    label = `节点 ${netName} 电压`;
    unit = "V";
    series = tranPts.map((pt) => ({ t: pt.t, y: pt.nodeV[selection.id] ?? 0 }));
  } else {
    const targetComp = selComp ?? defaultReactive;
    if (targetComp) {
      const showCurrent =
        channelMode === "current" || (channelMode === "auto" && targetComp.type === "L");
      if (showCurrent) {
        label = `${targetComp.id} 电流`;
        unit = "A";
        series = tranPts.map((pt) => ({ t: pt.t, y: pt.elemI[targetComp.id] ?? 0 }));
      } else {
        label = `${targetComp.id} 电压`;
        unit = "V";
        series = tranPts.map((pt) => ({ t: pt.t, y: pt.elemV[targetComp.id] ?? 0 }));
      }
    }
  }

  if (series.length < 2) return null;

  // 下采样到最多 120 个点以保证拖动滑块时 60fps 渲染
  const step = Math.max(1, Math.floor(series.length / 120));
  const sampled = series.filter((_, idx) => idx % step === 0 || idx === series.length - 1);

  let yMin = Infinity;
  let yMax = -Infinity;
  for (const p of sampled) {
    if (p.y < yMin) yMin = p.y;
    if (p.y > yMax) yMax = p.y;
  }
  if (Math.abs(yMax - yMin) < 1e-12) {
    const pad = Math.max(1e-3, Math.abs(yMax) * 0.1);
    yMin -= pad;
    yMax += pad;
  } else {
    const pad = (yMax - yMin) * 0.08;
    yMin -= pad;
    yMax += pad;
  }

  const W = 280;
  const H = 112;
  const ML = 6;
  const MR = 6;
  const MT = 8;
  const MB = 18;
  const pw = W - ML - MR;
  const ph = H - MT - MB;
  const tMax = Math.max(tran.tstop, 1e-12);

  const sx = (t: number) => ML + (t / tMax) * pw;
  const sy = (y: number) => MT + ph - ((y - yMin) / (yMax - yMin)) * ph;

  const pathD = sampled
    .map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.t).toFixed(1)} ${sy(p.y).toFixed(1)}`)
    .join(" ");

  // 零基线
  const showZero = yMin < 0 && yMax > 0;
  const zeroY = sy(0);
  const startVal = sampled[0].y;
  const endVal = sampled[sampled.length - 1].y;
  const tauVal = tran.tau && Number.isFinite(tran.tau) && tran.tau > 0 ? Math.min(tran.tau, tMax) : tMax / 5;
  const tauX = sx(tauVal);

  return (
    <section>
      <div className="flex items-center justify-between mb-1.5">
        <h2 className="text-xs font-semibold text-neutral-600">瞬态波形 · {label}</h2>
        {selection?.kind !== "net" && (
          <div className="flex border border-neutral-300 bg-white text-[10px]">
            <button
              onClick={() => setChannelMode("voltage")}
              className={`px-1.5 py-0.5 ${unit === "V" ? "bg-neutral-800 text-white" : "text-neutral-600"}`}
            >
              U(t)
            </button>
            <button
              onClick={() => setChannelMode("current")}
              className={`px-1.5 py-0.5 border-l border-neutral-300 ${unit === "A" ? "bg-neutral-800 text-white" : "text-neutral-600"}`}
            >
              I(t)
            </button>
          </div>
        )}
      </div>

      <div className="bg-white border border-neutral-300 p-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block">
          {/* 仪器网格线 */}
          {[0.25, 0.5, 0.75].map((f) => (
            <line
              key={`h-${f}`}
              x1={ML} y1={MT + ph * f} x2={ML + pw} y2={MT + ph * f}
              stroke="#e5e7eb" strokeWidth={0.8}
            />
          ))}
          {[0.2, 0.4, 0.6, 0.8].map((f) => (
            <line
              key={`v-${f}`}
              x1={ML + pw * f} y1={MT} x2={ML + pw * f} y2={MT + ph}
              stroke="#e5e7eb" strokeWidth={0.8}
            />
          ))}
          {/* 1τ 参考虚线 */}
          <line
            x1={tauX} y1={MT} x2={tauX} y2={MT + ph}
            stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2"
          />
          {showZero && (
            <line x1={ML} y1={zeroY} x2={ML + pw} y2={zeroY} stroke="#cbd5e1" strokeWidth={1} />
          )}
          {/* 外框 */}
          <rect x={ML} y={MT} width={pw} height={ph} fill="none" stroke="#d4d4d4" strokeWidth={0.9} />
          {/* 波形曲线 */}
          <path d={pathD} fill="none" stroke="#0369a1" strokeWidth={1.8} strokeLinejoin="round" />
          {/* 坐标标注 */}
          <text x={ML + 2} y={H - 4} fontSize={9} fontFamily={MONO} fill="#737373">0</text>
          <text x={tauX + 2} y={MT + 10} fontSize={8.5} fontFamily={MONO} fill="#64748b">
            τ={formatSI(tauVal, "s", 2)}
          </text>
          <text x={ML + pw - 2} y={H - 4} textAnchor="end" fontSize={9} fontFamily={MONO} fill="#737373">
            {formatSI(tMax, "s", 3)}
          </text>
        </svg>

        <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono text-neutral-600 border-t border-neutral-200 pt-1">
          <span>t=0: {formatSI(startVal, unit, 3)}</span>
          <span className="text-sky-800 font-semibold">稳态: {formatSI(endVal, unit, 3)}</span>
        </div>
      </div>
    </section>
  );
}
