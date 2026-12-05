// 波特图面板（纯 SVG 仪器风）：展示 RC / RL / RLC 幅频特性（dB）与 -3 dB 截止频率 fc
import { useDeferredValue, useMemo, useState } from "react";
import type { CircuitFile } from "../engine/types";
import { solveAcSweep } from "../engine/ac";
import { formatSI } from "../engine/units";
import type { Selection } from "../App";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

export function BodePanel(props: {
  circuit: CircuitFile;
  selection: Selection;
  blocked: boolean;
}) {
  const { circuit, selection, blocked } = props;
  const [open, setOpen] = useState(false);
  const [showPhase, setShowPhase] = useState(false);
  const [manualOutNet, setManualOutNet] = useState("");
  const hasReactive = useMemo(
    () => circuit.components.some((c) => c.type === "C" || c.type === "L"),
    [circuit.components],
  );
  const deferredCircuit = useDeferredValue(circuit);
  const nonGndNets = useMemo(
    () => circuit.nets.filter((n) => n.id !== circuit.groundNet),
    [circuit.nets, circuit.groundNet],
  );
  const activeOutNet =
    (manualOutNet && nonGndNets.some((n) => n.id === manualOutNet) ? manualOutNet : null) ??
    (selection?.kind === "net" && selection.id !== circuit.groundNet ? selection.id : null) ??
    nonGndNets[nonGndNets.length - 1]?.id ??
    circuit.groundNet;

  const ac = useMemo(() => {
    if (!hasReactive || blocked || !open) return null;
    const src = deferredCircuit.components.find((c) => c.type === "V" || c.type === "I");
    return solveAcSweep(deferredCircuit, {
      inputId: src?.id ?? "V1",
      outputNet: activeOutNet,
      points: 64,
    });
  }, [deferredCircuit, hasReactive, blocked, open, activeOutNet]);

  if (!hasReactive || blocked) return null;

  return (
    <section>
      <div className="flex items-center justify-between mb-1.5">
        <h2 className="text-xs font-semibold text-neutral-600">频响波特图（AC）</h2>
        <button
          onClick={() => setOpen((v) => !v)}
          className="text-[11px] border border-neutral-400 bg-white px-2 py-0.5 hover:border-neutral-600"
        >
          {open ? "收起" : "展开波特图"}
        </button>
      </div>

      {open && ac && (
        ac.ok ? (() => {
          const pts = ac.points;
          const fMin = pts[0].freq;
          const fMax = pts[pts.length - 1].freq;
          const logMin = Math.log10(fMin);
          const logMax = Math.log10(fMax);
          let gMin = Math.min(-40, ...pts.map((p) => p.gainDb));
          let gMax = Math.max(3, ...pts.map((p) => p.gainDb));
          gMin = Math.max(-60, Math.floor(gMin / 10) * 10);
          gMax = Math.min(30, Math.ceil(gMax / 5) * 5);

          const W = 280;
          const H = 112;
          const ML = 26;
          const MR = 8;
          const MT = 8;
          const MB = 18;
          const pw = W - ML - MR;
          const ph = H - MT - MB;

          const sx = (f: number) => ML + ((Math.log10(f) - logMin) / Math.max(1e-6, logMax - logMin)) * pw;
          const sy = (db: number) => MT + ph - ((db - gMin) / Math.max(1e-6, gMax - gMin)) * ph;

          const pathD = pts
            .map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.freq).toFixed(1)} ${sy(p.gainDb).toFixed(1)}`)
            .join(" ");
          const syPhase = (deg: number) => MT + ph - ((deg + 180) / 360) * ph;
          const phaseD = showPhase
            ? pts
                .map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.freq).toFixed(1)} ${syPhase(p.phaseDeg).toFixed(1)}`)
                .join(" ")
            : "";
          const fcX = ac.fc ? sx(ac.fc) : null;
          const fcHighX = ac.fcHigh ? sx(ac.fcHigh) : null;
          const db3Y = sy(-3);

          return (
            <div className="bg-white border border-neutral-300 p-2">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                <label className="flex items-center gap-1 text-neutral-500">
                  输出节点
                  <select
                    value={activeOutNet}
                    onChange={(e) => setManualOutNet(e.target.value)}
                    className="border border-neutral-300 bg-white px-1 py-0.5 text-neutral-800"
                  >
                    {nonGndNets.map((n) => (
                      <option key={n.id} value={n.id}>{n.name || n.id}</option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1 text-neutral-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showPhase}
                    onChange={(e) => setShowPhase(e.target.checked)}
                    className="accent-emerald-700"
                  />
                  相频 ∠H
                </label>
              </div>
              <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block">
                {[0, -20, -40].filter((d) => d >= gMin && d <= gMax).map((d) => (
                  <g key={d}>
                    <line x1={ML} y1={sy(d)} x2={ML + pw} y2={sy(d)} stroke="#e5e7eb" strokeWidth={0.8} />
                    <text x={ML - 3} y={sy(d) + 3} textAnchor="end" fontSize={8} fontFamily={MONO} fill="#737373">
                      {d}
                    </text>
                  </g>
                ))}
                {db3Y >= MT && db3Y <= MT + ph && (
                  <line x1={ML} y1={db3Y} x2={ML + pw} y2={db3Y} stroke="#cbd5e1" strokeWidth={0.8} strokeDasharray="2 2" />
                )}
                {fcX !== null && (
                  <line x1={fcX} y1={MT} x2={fcX} y2={MT + ph} stroke="#0369a1" strokeWidth={0.9} strokeDasharray="3 2" />
                )}
                {fcHighX !== null && (
                  <line x1={fcHighX} y1={MT} x2={fcHighX} y2={MT + ph} stroke="#0369a1" strokeWidth={0.9} strokeDasharray="3 2" />
                )}
                <rect x={ML} y={MT} width={pw} height={ph} fill="none" stroke="#d4d4d4" strokeWidth={0.9} />
                {showPhase && phaseD && (
                  <path d={phaseD} fill="none" stroke="#059669" strokeWidth={1.2} strokeDasharray="3 2" strokeLinejoin="round" />
                )}
                <path d={pathD} fill="none" stroke="#0369a1" strokeWidth={1.8} strokeLinejoin="round" />
                <text x={ML + 2} y={H - 4} fontSize={8.5} fontFamily={MONO} fill="#737373">
                  {formatSI(fMin, "Hz", 2)}
                </text>
                <text x={ML + pw - 2} y={H - 4} textAnchor="end" fontSize={8.5} fontFamily={MONO} fill="#737373">
                  {formatSI(fMax, "Hz", 2)}
                </text>
              </svg>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono text-neutral-600 border-t border-neutral-200 pt-1">
                <span>
                  幅频 |H| (dB){showPhase ? " · 虚线 ∠H (±180°)" : ""}
                </span>
                {ac.fc && ac.fcHigh ? (
                  <span className="text-sky-800 font-semibold">
                    fL={formatSI(ac.fc, "Hz", 3)} · fH={formatSI(ac.fcHigh, "Hz", 3)}
                  </span>
                ) : ac.fc ? (
                  <span className="text-sky-800 font-semibold">fc = {formatSI(ac.fc, "Hz", 3)}</span>
                ) : null}
              </div>
              {ac.message && (
                <p className="mt-0.5 text-[10px] text-neutral-500 leading-tight">{ac.message}</p>
              )}
            </div>
          );
        })() : (
          <p className="bg-white border border-neutral-300 p-2 text-[11px] text-neutral-500">
            {ac.message}
          </p>
        )
      )}
    </section>
  );
}
