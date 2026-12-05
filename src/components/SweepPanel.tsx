// DC 参数扫描曲线面板（纯 SVG 仪器风）：扫描指定元件（0.2× ~ 3×）并绘出目标节点电压曲线
import { useMemo, useState } from "react";
import type { CircuitFile } from "../engine/types";
import { solveDcSweep } from "../engine/sweep";
import { formatSI, parseComponentValue } from "../engine/units";
import { isNonlinear } from "../engine/nonlinear";
import type { Selection } from "../App";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

export function SweepPanel(props: {
  circuit: CircuitFile;
  selection: Selection;
  blocked: boolean;
}) {
  const { circuit, selection, blocked } = props;
  const [open, setOpen] = useState(false);

  const sweepableComps = useMemo(
    () =>
      circuit.components.filter(
        (c) =>
          !isNonlinear(c.type) &&
          c.type !== "OPAMP" &&
          c.type !== "C" &&
          c.type !== "L" &&
          parseComponentValue(c.type, c.value).ok,
      ),
    [circuit.components],
  );
  const nonGndNets = useMemo(
    () => circuit.nets.filter((n) => n.id !== circuit.groundNet),
    [circuit.nets, circuit.groundNet],
  );

  const [compId, setCompId] = useState("");
  const [probeNet, setProbeNet] = useState("");

  const activeComp =
    sweepableComps.find((c) => c.id === compId) ??
    (selection?.kind === "comp" ? sweepableComps.find((c) => c.id === selection.id) : undefined) ??
    sweepableComps[0];
  const activeNet =
    nonGndNets.find((n) => n.id === probeNet)?.id ??
    (selection?.kind === "net" && selection.id !== circuit.groundNet ? selection.id : undefined) ??
    nonGndNets[nonGndNets.length - 1]?.id ??
    "";

  const sweep = useMemo(() => {
    if (!open || blocked || !activeComp || !activeNet) return null;
    const p = parseComponentValue(activeComp.type, activeComp.value);
    if (!p.ok || p.num === 0) return null;
    const base = p.num;
    return solveDcSweep(circuit, {
      compId: activeComp.id,
      from: base * 0.2,
      to: base * 3,
      steps: 32,
      probeNet: activeNet,
    });
  }, [open, blocked, activeComp, activeNet, circuit]);

  if (blocked || sweepableComps.length === 0 || nonGndNets.length === 0) return null;

  return (
    <section>
      <div className="flex items-center justify-between mb-1.5">
        <h2 className="text-xs font-semibold text-neutral-600">DC 参数扫描曲线</h2>
        <button
          onClick={() => setOpen((v) => !v)}
          className="text-[11px] border border-neutral-400 bg-white px-2 py-0.5 hover:border-neutral-600"
        >
          {open ? "收起" : "展开扫参"}
        </button>
      </div>

      {open && (
        <div className="bg-white border border-neutral-300 p-2 space-y-2">
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <label className="flex flex-col gap-0.5 text-neutral-500">
              扫描元件
              <select
                value={activeComp?.id ?? ""}
                onChange={(e) => setCompId(e.target.value)}
                className="border border-neutral-300 px-1 py-0.5 text-neutral-800 bg-white"
              >
                {sweepableComps.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id} ({c.value})
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-neutral-500">
              观测节点
              <select
                value={activeNet}
                onChange={(e) => setProbeNet(e.target.value)}
                className="border border-neutral-300 px-1 py-0.5 text-neutral-800 bg-white"
              >
                {nonGndNets.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name || n.id}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {sweep && sweep.ok ? (() => {
            const pts = sweep.points;
            const xMin = pts[0].x;
            const xMax = pts[pts.length - 1].x;
            let yMin = Math.min(...pts.map((p) => p.y));
            let yMax = Math.max(...pts.map((p) => p.y));
            if (Math.abs(yMax - yMin) < 1e-9) {
              yMin -= 0.5;
              yMax += 0.5;
            } else {
              const pad = (yMax - yMin) * 0.08;
              yMin -= pad;
              yMax += pad;
            }

            const W = 280;
            const H = 108;
            const ML = 8;
            const MR = 8;
            const MT = 8;
            const MB = 18;
            const pw = W - ML - MR;
            const ph = H - MT - MB;

            const sx = (x: number) => ML + ((x - xMin) / Math.max(1e-12, xMax - xMin)) * pw;
            const sy = (y: number) => MT + ph - ((y - yMin) / Math.max(1e-12, yMax - yMin)) * ph;
            const pathD = pts
              .map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`)
              .join(" ");

            return (
              <>
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block">
                  {[0.25, 0.5, 0.75].map((f) => (
                    <line
                      key={f}
                      x1={ML} y1={MT + ph * f} x2={ML + pw} y2={MT + ph * f}
                      stroke="#e5e7eb" strokeWidth={0.8}
                    />
                  ))}
                  <rect x={ML} y={MT} width={pw} height={ph} fill="none" stroke="#d4d4d4" strokeWidth={0.9} />
                  <path d={pathD} fill="none" stroke="#0f766e" strokeWidth={1.8} strokeLinejoin="round" />
                  <text x={ML + 2} y={H - 4} fontSize={8.5} fontFamily={MONO} fill="#737373">
                    {formatSI(xMin, sweep.xUnit, 2)}
                  </text>
                  <text x={ML + pw - 2} y={H - 4} textAnchor="end" fontSize={8.5} fontFamily={MONO} fill="#737373">
                    {formatSI(xMax, sweep.xUnit, 2)}
                  </text>
                </svg>
                <div className="flex justify-between text-[11px] font-mono text-neutral-600 border-t border-neutral-200 pt-1">
                  <span>起: {formatSI(pts[0].y, sweep.yUnit, 3)}</span>
                  <span className="text-teal-800 font-semibold">
                    止: {formatSI(pts[pts.length - 1].y, sweep.yUnit, 3)}
                  </span>
                </div>
              </>
            );
          })() : sweep ? (
            <p className="text-[11px] text-neutral-500">{sweep.message}</p>
          ) : null}
        </div>
      )}
    </section>
  );
}
