import { useMemo, useState } from "react";
import type { CircuitFile } from "../engine/types";
import type { SolveOutcome } from "../engine/readings";
import type { ValidationIssue } from "../engine/validate";
import { formatSI } from "../engine/units";
import { computeRelaxation } from "../engine/relaxation";
import { computeThevenin } from "../engine/thevenin";
import {
  cAbs,
  cArgDeg,
  hasAcSource,
  impedanceOf,
  solveAc,
  fmtPhasor,
  type AcOk,
} from "../engine/ac";
import { OscilloscopePanel } from "./OscilloscopePanel";
import { BodePanel } from "./BodePanel";
import { SweepPanel } from "./SweepPanel";
import type { Selection } from "../App";

const KCL_LIMIT = 1e-6;
const KCL_TIGHT = 1e-9;

export function RightPanel(props: {
  circuit: CircuitFile;
  result: SolveOutcome;
  acResult?: AcOk | null;
  issues: ValidationIssue[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  sampleAnswer: string | null;
  onExportSpice: () => void;
  onExportReport?: () => void;
}) {
  const { circuit, result, issues, selection, onSelect } = props;
  const hasAc = useMemo(() => hasAcSource(circuit), [circuit]);
  const ac = useMemo<AcOk | null>(() => {
    if (!hasAc || issues.length > 0) return null;
    if (props.acResult !== undefined) return props.acResult;
    const r = solveAc(circuit);
    return r.ok ? r : null;
  }, [circuit, hasAc, issues.length, props.acResult]);
  const [probeOpen, setProbeOpen] = useState(false);
  const [netA, setNetA] = useState("");
  const [netB, setNetB] = useState("");
  const activeA = circuit.nets.some((n) => n.id === netA)
    ? netA
    : (circuit.nets.find((n) => n.id !== circuit.groundNet)?.id ?? circuit.groundNet);
  const activeB = circuit.nets.some((n) => n.id === netB) ? netB : circuit.groundNet;

  const thevenin = useMemo(
    () => (probeOpen && issues.length === 0 && result.ok ? computeThevenin(circuit, activeA, activeB) : null),
    [probeOpen, issues.length, result.ok, circuit, activeA, activeB],
  );
  const relaxation = useMemo(
    () => (issues.length > 0 || !result.ok || hasAc ? { ok: false as const } : computeRelaxation(circuit)),
    [circuit, issues.length, result.ok, hasAc],
  );

  const selComp = selection?.kind === "comp"
    ? circuit.components.find((c) => c.id === selection.id)
    : null;
  const selReading = result.ok && selComp ? result.elem.get(selComp.id) : null;
  const selDev = result.ok && selComp ? result.devices.get(selComp.id) : undefined;
  const selNet = selection?.kind === "net" ? selection.id : null;
  const selNetV = result.ok && selNet ? result.nodeV.get(selNet) : null;

  const netLabel = (id: string, name?: string) => {
    if (id === circuit.groundNet) return "地";
    return name || id;
  };

  return (
    <aside className="overflow-y-auto p-3 space-y-4 bg-[#eceee9] h-full">
      {/* 仿真内核：直流/瞬态走 CircuitJS1，交流稳态走相量法（按电路自动选择） */}
      <section>
        <h2 className="text-xs font-semibold text-neutral-600 mb-2">仿真内核</h2>
        <div className="space-y-1">
          <div
            className={`px-2 py-1 text-[11px] border ${
              hasAc ? "border-neutral-300 bg-white text-neutral-500" : "border-sky-700 bg-white text-sky-800 font-semibold"
            }`}
          >
            CircuitJS1（Falstad）· 直流 / 瞬态{!hasAc && " · 当前"}
          </div>
          <div
            className={`px-2 py-1 text-[11px] border ${
              hasAc ? "border-sky-700 bg-white text-sky-800 font-semibold" : "border-neutral-300 bg-white text-neutral-500"
            }`}
          >
            相量法（复数节点）· 交流稳态{hasAc && " · 当前"}
          </div>
        </div>
      </section>

      {issues.length > 0 && (
        <section className="border-2 border-red-500 bg-red-50 p-2 space-y-1.5">
          <h2 className="text-xs font-semibold text-red-800">
            校验未通过（{issues.length} 处，已阻断求解）
          </h2>
          {issues.map((iss, idx) => {
            const isComp = circuit.components.some((c) => c.id === iss.target);
            return (
              <div key={`${iss.target}-${idx}`} className="text-xs text-red-800 leading-relaxed flex items-start justify-between gap-2">
                <span>{iss.message}</span>
                {iss.kind !== "ground" && (
                  <button
                    onClick={() => onSelect({ kind: isComp ? "comp" : "net", id: iss.target })}
                    className="text-[11px] underline text-red-700 shrink-0"
                  >
                    定位
                  </button>
                )}
              </div>
            );
          })}
        </section>
      )}

      {issues.length === 0 && !result.ok && (
        <section className="border-2 border-red-500 bg-red-50 p-2">
          <h2 className="text-xs font-semibold text-red-800 mb-1">无法求解</h2>
          <p className="text-xs text-red-800 leading-relaxed">{result.message}</p>
          {result.targets.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {result.targets.map((t) => {
                const isComp = circuit.components.some((c) => c.id === t);
                return (
                  <button
                    key={t}
                    onClick={() => onSelect({ kind: isComp ? "comp" : "net", id: t })}
                    className="text-[11px] underline text-red-700"
                  >
                    定位 {t}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {hasAc && issues.length === 0 && ac && (
        <section>
          <h2 className="text-xs font-semibold text-neutral-600 mb-2">
            交流分析（相量法 · 单一频率）
          </h2>
          <div className="border-2 border-sky-600 bg-white p-2 space-y-1">
            <div className="flex items-baseline justify-between text-xs font-semibold text-sky-800">
              <span>f = {formatSI(ac.freq, "Hz")}</span>
              <span className="font-mono">ω = {formatSI(ac.omega, "rad/s")}</span>
            </div>
            <div className="grid grid-cols-4 gap-1 text-[10px] text-neutral-500 border-b border-neutral-200 pb-0.5">
              <span>节点</span>
              <span className="text-right">峰值</span>
              <span className="text-right">有效值</span>
              <span className="text-right">相位</span>
            </div>
            {circuit.nets.map((n) => {
              const z = ac.nodeV.get(n.id);
              if (!z) return null;
              const m = cAbs(z);
              const active = selection?.kind === "net" && selection.id === n.id;
              return (
                <button
                  key={n.id}
                  onClick={() => onSelect({ kind: "net", id: n.id })}
                  className={`w-full grid grid-cols-4 gap-1 text-[11px] font-mono text-right hover:bg-sky-50 ${active ? "bg-sky-50 font-semibold" : ""}`}
                >
                  <span className="text-left font-sans text-neutral-700">
                    {netLabel(n.id, n.name)}
                  </span>
                  <span>{formatSI(m, "V")}</span>
                  <span className="text-neutral-500">{formatSI(m / Math.SQRT2, "V")}</span>
                  <span>{m < 1e-12 ? "—" : `${cArgDeg(z).toFixed(1)}°`}</span>
                </button>
              );
            })}

            {selComp && ac.elem.get(selComp.id) && (() => {
              const e = ac.elem.get(selComp.id)!;
              const z = impedanceOf(selComp, ac.freq);
              const dv = cArgDeg(e.v);
              const di = cArgDeg(e.i);
              return (
                <div className="pt-1 border-t border-neutral-200 space-y-0.5">
                  <div className="text-[11px] font-semibold text-sky-800">{selComp.id} · {selComp.value}</div>
                  {z && <Row k="Z" v={fmtPhasor(z, "Ω")} />}
                  <Row k="V（峰值相量）" v={fmtPhasor(e.v, "V")} />
                  <Row k="I（峰值相量）" v={fmtPhasor(e.i, "A")} />
                  <Row k="相位差 φ" v={`${(dv - di).toFixed(1)}°（电压超前电流）`} />
                  <Row k="P / Q" v={`${formatSI(e.p, "W")} / ${formatSI(e.q, "var")}`} />
                </div>
              );
            })()}

            <div className="pt-1 border-t border-neutral-200 space-y-0.5">
              <Row k="ΣP（有功合计）" v={formatSI(ac.totals.p, "W")} />
              <Row k="ΣQ（无功合计）" v={formatSI(ac.totals.q, "var")} />
            </div>
            <p className="text-[10px] text-neutral-500 leading-tight">
              电压/电流均为峰值相量，有效值 = 峰值/√2（§11.4）；S = P + jQ，pf = cos φ（§11.6）。
              扫频与幅频特性见下方「频响波特图（AC）」面板。
            </p>
            {ac.notes.map((n) => (
              <p key={n} className="text-[10px] text-amber-800 leading-tight">{n}</p>
            ))}
          </div>
        </section>
      )}

      {hasAc && issues.length === 0 && !ac && (
        <section className="border-2 border-amber-500 bg-amber-50 p-2">
          <h2 className="text-xs font-semibold text-amber-900 mb-1">交流相量法不适用</h2>
          <p className="text-[11px] text-amber-900 leading-relaxed">
            含二极管 / 三极管 / 受控源 / 运放的电路需要先定直流工作点再做小信号线性化。
            下方读数按直流口径给出，波形请看示波器（已按 3 个周期输出）。
          </p>
        </section>
      )}

      <section>
        <h2 className="text-xs font-semibold text-neutral-600 mb-2">探针读数</h2>
        {selComp && result.ok && selDev ? (
          <div className="border-2 border-sky-600 bg-white p-2 space-y-1">
            <div className="flex justify-between text-xs font-semibold text-sky-800">
              <span>{selComp.id} · {selDev.kind}</span>
              <span className={selDev.region.includes("过流") ? "text-red-700" : "text-emerald-700"}>
                {selDev.region}
              </span>
            </div>
            {selDev.rows.map(([k, v]) => (
              <Row key={k} k={k} v={v} />
            ))}
            {selDev.note && <p className="text-[10px] text-amber-800 leading-tight">{selDev.note}</p>}
            <p className="text-[10px] text-neutral-400">
              {selDev.kind === "D" ? "Vd/Id 以阳极→阴极为正" : "Ic/Ib 以流入器件为正；PNP 在放大区 Ic 为负"}
            </p>
          </div>
        ) : selComp && result.ok && selReading ? (
          <div className="border-2 border-sky-600 bg-white p-2 space-y-1">
            <div className="text-xs font-semibold text-sky-800">{selComp.id} · {selComp.value}</div>
            <Row k="U（pin1−pin2）" v={formatSI(selReading.v, "V")} />
            <Row k="I（pin1→pin2）" v={formatSI(selReading.i, "A")} />
            <Row k="P（吸收）" v={formatSI(selReading.p, "W")} />
            <p className="text-[10px] text-neutral-400">
              {hasAc ? "交流：U / I 为峰值，P 为有功功率" : "P 为负表示该元件在发出功率"}
            </p>
          </div>
        ) : selNet && result.ok && selNetV != null ? (
          <div className="border-2 border-sky-600 bg-white p-2 space-y-1">
            <div className="text-xs font-semibold text-sky-800">
              节点 {netLabel(selNet, circuit.nets.find((n) => n.id === selNet)?.name)}
            </div>
            <Row k="对地电压" v={formatSI(selNetV, "V")} />
          </div>
        ) : (
          <p className="text-[11px] text-neutral-500">
            在画布点一个元件看 U / I / P 或工作点，点一条导线看对地电压。
          </p>
        )}
      </section>

      {relaxation.ok && (
        <section>
          <h2 className="text-xs font-semibold text-neutral-600 mb-2">
            弛豫时间 τ（{relaxation.kind}）
          </h2>
          <div className="border-2 border-sky-600 bg-white p-2 space-y-1">
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] text-neutral-500">{relaxation.formula}</span>
              <span className="text-base font-semibold font-mono text-sky-800">
                τ = {formatSI(relaxation.tau, "s")}
              </span>
            </div>
            {relaxation.detail.map(([k, v]) => (
              <Row key={k} k={k} v={v} />
            ))}
            {relaxation.assumption && (
              <p className="pt-1 border-t border-neutral-200 text-[10px] text-neutral-500 leading-tight">
                {relaxation.assumption}
              </p>
            )}
            {relaxation.warn && (
              <p className="text-[10px] text-amber-800 leading-tight">{relaxation.warn}</p>
            )}
          </div>
        </section>
      )}

      {result.ok && result.devices.size > 0 && (
        <section>
          <h2 className="text-xs font-semibold text-neutral-600 mb-2">器件工作点（非线性）</h2>
          <div className="space-y-1.5">
            {[...result.devices].map(([id, d]) => {
              const bad = d.region.includes("过流");
              const active = selection?.kind === "comp" && selection.id === id;
              return (
                <div
                  key={id}
                  className={`bg-white border ${active ? "border-sky-600" : "border-neutral-300"}`}
                >
                  <button
                    onClick={() => onSelect({ kind: "comp", id })}
                    className="w-full flex justify-between px-2 py-1 text-xs hover:bg-sky-50"
                  >
                    <span className="font-semibold">{id} · {d.kind}</span>
                    <span className={bad ? "text-red-700 font-semibold" : "text-emerald-700 font-medium"}>
                      {d.region}
                    </span>
                  </button>
                  <div className="px-2 pb-1.5 space-y-0.5">
                    {d.rows.map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2 text-[11px] font-mono">
                        <span className="text-neutral-500">{k}</span>
                        <span>{v}</span>
                      </div>
                    ))}
                  </div>
                  {d.note && <p className="px-2 pb-1 text-[10px] text-amber-800 leading-tight">{d.note}</p>}
                </div>
              );
            })}
          </div>
          <p className="mt-1 text-[10px] text-neutral-400">
            {`CircuitJS1 牛顿迭代 ${result.iterations} 次 · Gummel-Poon / Shockley（Vt = 25.865 mV）`}
          </p>
        </section>
      )}

      {/* 含电容/电感时自动呈现瞬态示波器波形与波特图 */}
      <OscilloscopePanel
        circuit={circuit}
        selection={selection}
        blocked={issues.length > 0 || !result.ok}
      />

      <BodePanel
        circuit={circuit}
        selection={selection}
        blocked={issues.length > 0 || !result.ok}
      />

      <SweepPanel
        circuit={circuit}
        selection={selection}
        blocked={issues.length > 0 || !result.ok}
      />

      {/* 双探针 A/B 差分与戴维南等效 */}
      {result.ok && circuit.nets.length >= 2 && (
        <section>
          <div className="flex items-center justify-between mb-1.5">
            <h2 className="text-xs font-semibold text-neutral-600">双探针差分 · 戴维南等效</h2>
            <button
              onClick={() => setProbeOpen((v) => !v)}
              className="text-[11px] border border-neutral-400 bg-white px-2 py-0.5 hover:border-neutral-600"
            >
              {probeOpen ? "收起" : "测两点"}
            </button>
          </div>
          {probeOpen && (
            <div className="bg-white border border-neutral-300 p-2 space-y-2">
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <label className="flex flex-col gap-0.5 text-neutral-500">
                  探针 A (+)
                  <select
                    value={activeA}
                    onChange={(e) => setNetA(e.target.value)}
                    className="border border-neutral-300 px-1 py-0.5 text-neutral-800 bg-white"
                  >
                    {circuit.nets.map((n) => (
                      <option key={n.id} value={n.id}>{netLabel(n.id, n.name)}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-0.5 text-neutral-500">
                  探针 B (−)
                  <select
                    value={activeB}
                    onChange={(e) => setNetB(e.target.value)}
                    className="border border-neutral-300 px-1 py-0.5 text-neutral-800 bg-white"
                  >
                    {circuit.nets.map((n) => (
                      <option key={n.id} value={n.id}>{netLabel(n.id, n.name)}</option>
                    ))}
                  </select>
                </label>
              </div>
              {thevenin && thevenin.ok ? (
                <div className="space-y-1 border-t border-neutral-200 pt-1.5">
                  <Row k="U_AB (U_oc)" v={formatSI(thevenin.uoc, "V")} />
                  <Row k="R_eq (戴维南电阻)" v={formatSI(thevenin.req, "Ω")} />
                  {hasAc && (
                    <p className="text-[10px] text-amber-800 leading-tight pt-0.5">
                      交流提示：此处按直流稳态（电容开路、电感短路）计算；复阻抗请看上方「交流分析」。
                    </p>
                  )}
                </div>
              ) : thevenin ? (
                <p className="text-[11px] text-amber-800">{thevenin.message}</p>
              ) : null}
            </div>
          )}
        </section>
      )}

      {result.ok && (
        <section>
          <h2 className="text-xs font-semibold text-neutral-600 mb-2">节点电压（对地）</h2>
          <div className="bg-white border border-neutral-300 divide-y divide-neutral-200">
            {circuit.nets.map((n) => {
              const v = result.nodeV.get(n.id) ?? 0;
              const active = selection?.kind === "net" && selection.id === n.id;
              return (
                <button
                  key={n.id}
                  onClick={() => onSelect({ kind: "net", id: n.id })}
                  className={`w-full flex justify-between px-2 py-1 text-xs hover:bg-sky-50 ${active ? "bg-sky-50 font-semibold" : ""}`}
                >
                  <span>{netLabel(n.id, n.name)}</span>
                  <span className="text-sky-800 font-mono">{formatSI(v, "V")}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {props.sampleAnswer && (
        <section>
          <h2 className="text-xs font-semibold text-neutral-600 mb-2">与手算 / 教材对照</h2>
          <p className="bg-white border border-neutral-300 p-2 text-[11px] text-neutral-600 leading-relaxed">
            {props.sampleAnswer}
          </p>
        </section>
      )}

      <section>
        <h2 className="text-xs font-semibold text-neutral-600 mb-2">导出</h2>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={props.onExportSpice}
            className="border border-neutral-400 bg-white px-2 py-1 text-[11px] hover:border-neutral-600"
            title="导出 ngspice 兼容网表，可用 ngspice / eecircuit-engine 复核读数"
          >
            SPICE 网表 .cir
          </button>
          {props.onExportReport && (
            <button
              onClick={props.onExportReport}
              className="border border-sky-700 bg-sky-50 text-sky-900 px-2 py-1 text-[11px] hover:bg-sky-100"
              title="导出一页纸实验仿真报告（可打印/存 PDF）"
            >
              实验报告 HTML
            </button>
          )}
        </div>
      </section>

      {result.ok && (
        <section>
          <h2 className="text-xs font-semibold text-neutral-600 mb-2">KCL 校验（每节点 ΣI）</h2>
          <div className="bg-white border border-neutral-300 divide-y divide-neutral-200">
            {result.kcl.map((row) => {
              const isGroundWithOpamp =
                row.net === circuit.groundNet &&
                circuit.components.some((c) => c.type === "OPAMP");
              const absRes = Math.abs(row.residual);
              const bad = absRes >= KCL_LIMIT && !isGroundWithOpamp;
              const tight = absRes < KCL_TIGHT;
              return (
                <div key={row.net} className="flex justify-between px-2 py-1 text-xs">
                  <span>{netLabel(row.net, row.name)}</span>
                  <span className={`font-mono ${bad ? "text-red-700 font-semibold" : "text-emerald-700"}`}>
                    {tight ? "✔ " : ""}
                    {row.residual.toExponential(2)} A
                  </span>
                </div>
              );
            })}
          </div>
          <p className="mt-1 text-[10px] text-neutral-400">残差绝对值 &lt; 1e-9 A 标 ✔，≥ 1e-6 A 标红。</p>
          {circuit.components.some((c) => c.type === "OPAMP") && (
            <p className="mt-1 text-[10px] text-neutral-400">
              含理想运放：地行残差 ≈ 运放输出电流（供电回路未建模），属正常现象。
            </p>
          )}
        </section>
      )}
    </aside>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between text-xs">
      <span className="text-neutral-500">{k}</span>
      <span className="font-semibold font-mono">{v}</span>
    </div>
  );
}
