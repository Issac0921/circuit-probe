// 原图 + 识别叠加层：彩框 + 标号 + 数值 + 连接线
// 绿=已确认，黄虚线=待确认（confidence<0.8 或在 uncertain 列表），红=校验不通过，蓝=当前选中
import { useState } from "react";
import type { CircuitFile } from "../engine/types";
import type { ValidationIssue } from "../engine/validate";
import type { Selection } from "../App";

export function OverlayView(props: {
  image: string;
  circuit: CircuitFile;
  issues: ValidationIssue[];
  selection: Selection;
  onSelect: (s: Selection) => void;
}) {
  const { image, circuit, issues, selection, onSelect } = props;
  const [show, setShow] = useState(true);
  const [zoom, setZoom] = useState(1);

  const errTargets = new Set(issues.map((i) => i.target));
  const uncertainTargets = new Set([
    ...circuit.uncertain.map((u) => u.target),
    ...circuit.components.filter((c) => c.confidence < 0.8).map((c) => c.id),
  ]);

  // 每个 net 的引脚点（用 pins 里的 xy 画连接线）
  const netLines: Array<{ net: string; pts: Array<[number, number]> }> = [];
  {
    const m = new Map<string, Array<[number, number]>>();
    for (const c of circuit.components) {
      for (const p of c.pins) {
        if (p.xy[0] === 0 && p.xy[1] === 0) continue;
        if (!m.has(p.net)) m.set(p.net, []);
        m.get(p.net)!.push(p.xy);
      }
    }
    for (const [net, pts] of m) if (pts.length >= 2) netLines.push({ net, pts });
  }

  return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <button
          onClick={() => setShow(!show)}
          className={`text-[11px] px-2 py-0.5 border ${show ? "border-sky-600 text-sky-700 bg-sky-50" : "border-neutral-300 text-neutral-500 bg-white"}`}
        >
          叠加层 {show ? "开" : "关"}
        </button>
        <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} className="text-[11px] px-2 py-0.5 border border-neutral-300 bg-white">−</button>
        <span className="text-[11px] text-neutral-500">{Math.round(zoom * 100)}%</span>
        <button onClick={() => setZoom((z) => Math.min(3, z + 0.25))} className="text-[11px] px-2 py-0.5 border border-neutral-300 bg-white">＋</button>
      </div>
      <div className="border border-neutral-300 bg-white overflow-auto max-h-[380px]">
        <div style={{ width: `${zoom * 100}%` }} className="relative">
          <img src={image} alt="原图" className="w-full block" />
          {show && (
            <svg
              className="absolute inset-0 w-full h-full"
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
            >
              {/* 连接关系细线 */}
              {netLines.map((l) => (
                <polyline
                  key={l.net}
                  points={l.pts.map((p) => p.join(",")).join(" ")}
                  fill="none"
                  stroke={l.net === circuit.groundNet ? "#05966988" : "#0e749088"}
                  strokeWidth="0.004"
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray="none"
                />
              ))}
              {/* 元件框 + 标号数值 */}
              {circuit.components.map((c) => {
                const [x0, y0, x1, y1] = c.bbox;
                if (x1 - x0 <= 0 || y1 - y0 <= 0) return null;
                const isErr = errTargets.has(c.id);
                const isUnc = !isErr && uncertainTargets.has(c.id);
                const isSel = selection?.kind === "comp" && selection.id === c.id;
                const stroke = isErr ? "#dc2626" : isSel ? "#0284c7" : isUnc ? "#d97706" : "#059669";
                const pad = 0.006;
                return (
                  <g key={c.id} onClick={() => onSelect({ kind: "comp", id: c.id })} style={{ cursor: "pointer" }}>
                    <rect
                      x={x0 - pad} y={y0 - pad}
                      width={x1 - x0 + pad * 2} height={y1 - y0 + pad * 2}
                      fill={isErr ? "#dc262611" : isUnc ? "#d9770611" : "transparent"}
                      stroke={stroke}
                      strokeWidth={isSel ? 2.5 : 1.5}
                      strokeDasharray={isUnc ? "5 3" : "none"}
                      vectorEffect="non-scaling-stroke"
                    />
                    <text
                      x={x0} y={Math.max(0.03, y0 - 0.012)}
                      fontSize="0.028"
                      fill={stroke}
                      fontFamily="monospace"
                      fontWeight="600"
                    >
                      {c.id}={c.value}{isUnc ? " 待确认" : ""}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>
      <p className="mt-1 text-[10px] text-neutral-400 leading-relaxed">
        绿框=已确认 · 黄虚框=待确认 · 红框=校验不通过 · 细线=识别出的连接关系。点框可在中栏定位元件。
      </p>
    </div>
  );
}
