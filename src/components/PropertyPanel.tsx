import { useEffect, useState } from "react";
import type { CircuitComponent, CircuitFile, ComponentType } from "../engine/types";
import { defaultDeviceValue, pinCountOf, TYPE_LABEL } from "../engine/types";
import { isNonlinear, parseDeviceParams } from "../engine/nonlinear";
import { formatEditableValue, formatSI, parseComponentValue, UNIT_OF_TYPE } from "../engine/units";
import { formatAcSource, isAcSource, parseAcSource } from "../engine/ac";

const ALL_TYPES: ComponentType[] = [
  "R", "C", "L", "V", "I", "E", "G", "H", "F", "OPAMP", "D", "NPN", "PNP",
];

const SLIDABLE_TYPES = new Set<ComponentType>(["R", "C", "L", "V", "I", "E", "G"]);

const VALUE_HINT: Partial<Record<ComponentType, string>> = {
  R: "10k / 4.7k",
  C: "4.7u / 100n",
  L: "1m / 10u",
  V: "12V",
  I: "10m",
  E: "gain=2",
  G: "gm=1m",
  H: "gain=2 sense=V1",
  F: "gain=2 sense=V1",
  OPAMP: "1",
  D: "Is=1e-14 n=1（LED 用 Is=1e-20 n=2）",
  NPN: "Is=1e-14 beta=100",
  PNP: "Is=1e-14 beta=100",
};

const PIN_HINT: Partial<Record<ComponentType, string>> = {
  D: "pin1 阳极 A → pin2 阴极 K（电流 A→K 为正）",
  NPN: "pin1 基极 B / pin2 集电极 C / pin3 发射极 E",
  PNP: "pin1 基极 B / pin2 集电极 C / pin3 发射极 E",
  OPAMP: "pin1 输出 out / pin2 同相 in+ / pin3 反相 in−",
  E: "pin1 out+ / pin2 out− / pin3 ctrl+ / pin4 ctrl−",
  G: "pin1 out+ / pin2 out− / pin3 ctrl+ / pin4 ctrl−",
  H: "pin1 out+ / pin2 out−（控制支路写在数值里）",
  F: "pin1 out+ / pin2 out−（控制支路写在数值里）",
};

export function PropertyPanel(props: {
  circuit: CircuitFile;
  compId: string;
  setCircuit: (c: CircuitFile) => void;
  onRename: (oldId: string, newId: string) => void;
  onClose: () => void;
}) {
  const { circuit, compId, setCircuit } = props;
  const comp = circuit.components.find((c) => c.id === compId);

  const [anchor, setAnchor] = useState<{ id: string; base: number } | null>(null);
  const [acFreqAnchor, setAcFreqAnchor] = useState<{ id: string; base: number } | null>(null);
  const [draftId, setDraftId] = useState(compId);

  useEffect(() => {
    setDraftId(compId);
    if (!comp) return;
    if ((comp.type === "V" || comp.type === "I") && isAcSource(comp.value)) {
      const p = parseAcSource(comp.value);
      setAcFreqAnchor(p && p.freq > 0 ? { id: comp.id, base: p.freq } : null);
      setAnchor(null);
    } else if (!isNonlinear(comp.type)) {
      const p = parseComponentValue(comp.type, comp.value);
      setAnchor(p.ok && p.num !== 0 ? { id: comp.id, base: p.num } : null);
      setAcFreqAnchor(null);
    } else {
      setAnchor(null);
      setAcFreqAnchor(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compId]);

  if (!comp) return null;

  const update = (mut: (c: CircuitComponent) => void) => {
    setCircuit({
      ...circuit,
      components: circuit.components.map((c) => {
        if (c.id !== compId) return c;
        const copy = structuredClone(c);
        mut(copy);
        return copy;
      }),
    });
  };

  const commitRename = () => {
    const nextId = draftId.trim();
    if (!nextId || nextId === compId) {
      setDraftId(compId);
      return;
    }
    props.onRename(compId, nextId);
  };

  const remove = () => {
    setCircuit({
      ...circuit,
      components: circuit.components.filter((c) => c.id !== compId),
      uncertain: circuit.uncertain.filter((u) => u.target !== compId),
    });
    props.onClose();
  };

  const needConfirm = comp.confidence < 0.8 || circuit.uncertain.some((u) => u.target === comp.id);
  const confirm = () => {
    setCircuit({
      ...circuit,
      uncertain: circuit.uncertain.filter((u) => u.target !== comp.id),
      components: circuit.components.map((c) => (c.id === compId ? { ...c, confidence: 1 } : c)),
    });
  };

  const changeType = (t: ComponentType) => {
    update((c) => {
      c.type = t;
      const n = pinCountOf(t);
      while (c.pins.length < n) {
        c.pins.push({ net: c.pins.length === n - 1 ? circuit.groundNet : `n${c.pins.length + 1}`, xy: [0, 0] });
      }
      c.pins = c.pins.slice(0, n);
      const valid = isNonlinear(t)
        ? !("error" in parseDeviceParams(t, c.value))
        : parseComponentValue(t, c.value).ok;
      if (!valid) {
        c.value = defaultDeviceValue(t) || (t === "R" ? "1k" : t === "V" ? "5V" : t === "H" || t === "F" ? "gain=2 sense=V1" : "1");
      }
    });
  };

  const devParams = isNonlinear(comp.type) ? parseDeviceParams(comp.type, comp.value) : null;
  const nonlinear = devParams !== null;
  const isAc = (comp.type === "V" || comp.type === "I") && isAcSource(comp.value);
  const acParams = isAc ? parseAcSource(comp.value) : null;
  const parsed = !nonlinear && !isAc ? parseComponentValue(comp.type, comp.value) : null;

  const canSlide = !nonlinear && !isAc && SLIDABLE_TYPES.has(comp.type) && parsed?.ok && parsed.num !== 0;
  const baseNum = anchor && anchor.id === comp.id
    ? anchor.base
    : (parsed?.ok && parsed.num !== 0 ? parsed.num : 1);
  const ratio = parsed?.ok && baseNum !== 0 ? parsed.num / baseNum : 1;
  const sliderVal = Math.max(-1, Math.min(0.7, Math.log10(Math.max(0.1, Math.abs(ratio)))));

  const onSlide = (logV: number) => {
    const nextNum = baseNum * Math.pow(10, logV);
    const formatted = formatEditableValue(nextNum, comp.type);
    update((c) => { c.value = formatted; });
  };

  const resetSlide = () => {
    if (!anchor || anchor.id !== comp.id) return;
    const formatted = formatEditableValue(anchor.base, comp.type);
    update((c) => { c.value = formatted; });
  };

  // 三极管 β 实时滑块（20 ~ 300）
  const canSlideBeta =
    (comp.type === "NPN" || comp.type === "PNP") &&
    devParams !== null &&
    !("error" in devParams);

  const onSlideBeta = (beta: number) => {
    if (!devParams || "error" in devParams) return;
    const isStr = devParams.Is === 1e-14 ? "Is=1e-14" : `Is=${devParams.Is.toExponential(0)}`;
    const brStr = devParams.br !== 1 ? ` br=${devParams.br}` : "";
    update((c) => { c.value = `${isStr} beta=${Math.round(beta)}${brStr}`; });
  };

  const valInvalid =
    (devParams && "error" in devParams) ||
    (isAc && !acParams) ||
    (parsed && !parsed.ok);

  return (
    <div className="border-t border-neutral-300 bg-[#f7f8f5] px-3 py-2 space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="flex items-center gap-1">
          标号
          <input
            value={draftId}
            onChange={(e) => setDraftId(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => { if (e.key === "Enter") commitRename(); }}
            className="border border-neutral-300 bg-white px-1.5 py-0.5 w-16 font-semibold"
          />
        </label>
        <label className="flex items-center gap-1">
          类型
          <select
            value={comp.type}
            onChange={(e) => changeType(e.target.value as ComponentType)}
            className="border border-neutral-300 bg-white px-1 py-0.5"
          >
            {ALL_TYPES.map((t) => (
              <option key={t} value={t}>{t} · {TYPE_LABEL[t]}</option>
            ))}
          </select>
        </label>
        {needConfirm && (
          <button onClick={confirm} className="border border-amber-500 text-amber-800 bg-amber-50 px-2 py-0.5 font-medium">
            待确认 → 确认无误
          </button>
        )}
        <label className="flex items-center gap-1">
          数值
          <input
            value={comp.value}
            onChange={(e) => {
              const v = e.target.value;
              update((c) => { c.value = v; });
              if (!nonlinear) {
                const p = parseComponentValue(comp.type, v);
                if (p.ok && p.num !== 0) setAnchor({ id: comp.id, base: p.num });
              }
            }}
            placeholder={VALUE_HINT[comp.type]}
            className={`border px-1.5 py-0.5 ${nonlinear || isAc ? "w-44" : "w-28"} bg-white ${valInvalid ? "border-red-500 text-red-700" : "border-neutral-300"}`}
          />
        </label>
        {(comp.type === "V" || comp.type === "I") && (
          <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
            {isAc ? (
              <>
                <span className="text-sky-800 font-medium">交流</span>
                {(
                  [
                    ["峰值", "amp", comp.type === "V" ? "V" : "A"],
                    ["频率", "freq", "Hz"],
                    ["相位", "phaseDeg", "°"],
                  ] as const
                ).map(([label, key, unit]) => {
                  const p = acParams ?? { amp: 10, freq: 1000, phaseDeg: 0 };
                  return (
                    <label key={key} className="flex items-center gap-0.5 text-neutral-600">
                      {label}
                      <input
                        value={String(p[key])}
                        onChange={(e) => {
                          const n = parseFloat(e.target.value);
                          if (!Number.isFinite(n)) return;
                          const next = { ...p, [key]: key === "freq" ? Math.max(1e-6, n) : n };
                          update((c) => { c.value = formatAcSource(next); });
                        }}
                        className="border border-neutral-300 bg-white px-1 py-0.5 w-16 text-right font-mono"
                      />
                      <span className="text-neutral-400">{unit}</span>
                    </label>
                  );
                })}
                <button
                  onClick={() => {
                    const p = acParams ?? { amp: 10, freq: 60, phaseDeg: 0 };
                    update((c) => { c.value = `${p.amp}${comp.type === "V" ? "V" : "A"}`; });
                  }}
                  className="border border-neutral-300 bg-white px-1 py-0.5 text-neutral-600 hover:border-neutral-600"
                  title="改回直流源（原来的交流参数会丢失）"
                >
                  改回直流
                </button>
              </>
            ) : (
              <button
                onClick={() => update((c) => { c.value = formatAcSource({ amp: 10, freq: 1000, phaseDeg: 0 }); })}
                className="border border-sky-500 bg-sky-50 text-sky-800 px-1.5 py-0.5 hover:bg-sky-100"
                title="把该源改成正弦交流源：AC 10V 1kHz 0°"
              >
                设为交流源
              </button>
            )}
          </div>
        )}
        {devParams && "error" in devParams && (
          <span className="text-[11px] text-red-700">{devParams.error}</span>
        )}
        {parsed && !parsed.ok && parsed.suggestion && (
          <button
            onClick={() => {
              const sug = parsed.suggestion!;
              update((c) => { c.value = sug; });
              const p = parseComponentValue(comp.type, sug);
              if (p.ok && p.num !== 0) setAnchor({ id: comp.id, base: p.num });
            }}
            className="text-[11px] border border-red-300 bg-red-50 text-red-700 px-1.5 py-0.5 hover:bg-red-100"
          >
            可能是 {parsed.suggestion}?
          </button>
        )}
        {comp.pins.map((p, i) => (
          <label key={i} className="flex items-center gap-1">
            {comp.type === "NPN" || comp.type === "PNP"
              ? (["B", "C", "E"][i] ?? `pin${i + 1}`)
              : comp.type === "D"
                ? (["A", "K"][i] ?? `pin${i + 1}`)
                : `pin${i + 1}`}
            <input
              value={p.net}
              onChange={(e) => update((c) => { c.pins[i].net = e.target.value; })}
              className="border border-neutral-300 bg-white px-1.5 py-0.5 w-14"
            />
          </label>
        ))}
        <button onClick={remove} className="text-red-700 border border-red-300 bg-white px-2 py-0.5 hover:bg-red-50">
          删除
        </button>
        <button onClick={props.onClose} className="text-neutral-500 px-1.5 py-0.5 hover:text-neutral-800">
          收起
        </button>
      </div>

      {PIN_HINT[comp.type] && (
        <div className="text-[10px] text-neutral-500">{PIN_HINT[comp.type]}</div>
      )}

      {/* 交流源频率实时滑块（0.1× ~ 10× 对数调频） */}
      {isAc && acParams && acParams.freq > 0 && (() => {
        const baseFreq = acFreqAnchor && acFreqAnchor.id === comp.id ? acFreqAnchor.base : acParams.freq;
        const fRatio = acParams.freq / Math.max(1e-6, baseFreq);
        const fLog = Math.max(-1, Math.min(1, Math.log10(Math.max(0.1, fRatio))));
        return (
          <div className="flex items-center gap-2.5 pt-1 border-t border-neutral-200/80">
            <span className="text-[11px] text-neutral-500 shrink-0">频率调参</span>
            <span className="text-[10px] font-mono text-neutral-400 shrink-0">0.1×</span>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.01}
              value={fLog}
              onChange={(e) => {
                const nextFreq = Number((baseFreq * Math.pow(10, parseFloat(e.target.value))).toPrecision(3));
                update((c) => {
                  c.value = formatAcSource({ ...acParams, freq: Math.max(1e-3, nextFreq) });
                });
              }}
              className="flex-1 max-w-[260px] accent-sky-700 h-1.5 cursor-pointer"
              aria-label="交流源频率实时调参滑块"
            />
            <span className="text-[10px] font-mono text-neutral-400 shrink-0">10×</span>
            <span className="text-[11px] font-mono font-semibold text-sky-800 min-w-[72px]">
              {formatSI(acParams.freq, "Hz", 3)}
            </span>
            {Math.abs(fRatio - 1) > 0.015 && (
              <button
                onClick={() => update((c) => { c.value = formatAcSource({ ...acParams, freq: baseFreq }); })}
                className="text-[11px] border border-neutral-300 bg-white px-1.5 py-0.5 text-neutral-600 hover:border-neutral-500"
              >
                复位 ({formatSI(baseFreq, "Hz", 3)})
              </button>
            )}
            <span className="hidden sm:inline text-[10px] text-neutral-400 ml-auto">
              拖动实时观察相量相位差与波形周期变化
            </span>
          </div>
        );
      })()}

      {/* 标量元件实时调参滑块（0.1× ~ 5×） */}
      {canSlide && (
        <div className="flex items-center gap-2.5 pt-1 border-t border-neutral-200/80">
          <span className="text-[11px] text-neutral-500 shrink-0">实时调参</span>
          <span className="text-[10px] font-mono text-neutral-400 shrink-0">0.1×</span>
          <input
            type="range"
            min={-1}
            max={0.7}
            step={0.01}
            value={sliderVal}
            onChange={(e) => onSlide(parseFloat(e.target.value))}
            className="flex-1 max-w-[260px] accent-sky-700 h-1.5 cursor-pointer"
            aria-label="实时调参滑块"
          />
          <span className="text-[10px] font-mono text-neutral-400 shrink-0">5×</span>
          <span className="text-[11px] font-mono font-semibold text-sky-800 min-w-[72px]">
            {parsed?.ok ? formatSI(parsed.num, UNIT_OF_TYPE[comp.type] ?? "") : comp.value}
          </span>
          {Math.abs(ratio - 1) > 0.015 && (
            <button
              onClick={resetSlide}
              className="text-[11px] border border-neutral-300 bg-white px-1.5 py-0.5 text-neutral-600 hover:border-neutral-500"
            >
              复位 ({formatSI(baseNum, UNIT_OF_TYPE[comp.type] ?? "", 3)})
            </button>
          )}
          <span className="hidden sm:inline text-[10px] text-neutral-400 ml-auto">
            快捷键 ←/→ 微调 · Tab 切元件
          </span>
        </div>
      )}

      {/* 三极管 β 实时调参滑块 */}
      {canSlideBeta && devParams && !("error" in devParams) && (
        <div className="flex items-center gap-2.5 pt-1 border-t border-neutral-200/80">
          <span className="text-[11px] text-neutral-500 shrink-0">调节 β</span>
          <span className="text-[10px] font-mono text-neutral-400 shrink-0">20</span>
          <input
            type="range"
            min={20}
            max={300}
            step={1}
            value={Math.max(20, Math.min(300, devParams.beta))}
            onChange={(e) => onSlideBeta(parseFloat(e.target.value))}
            className="flex-1 max-w-[240px] accent-sky-700 h-1.5 cursor-pointer"
            aria-label="调节三极管电流放大倍数"
          />
          <span className="text-[10px] font-mono text-neutral-400 shrink-0">300</span>
          <span className="text-[11px] font-mono font-semibold text-sky-800 min-w-[60px]">
            β = {Math.round(devParams.beta)}
          </span>
          <span className="hidden sm:inline text-[10px] text-neutral-400 ml-auto">
            拖 Rb 或 β 观察放大区 ↔ 饱和区切换
          </span>
        </div>
      )}
    </div>
  );
}
