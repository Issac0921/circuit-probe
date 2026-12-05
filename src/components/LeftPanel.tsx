import { useMemo, useState } from "react";
import type { CircuitFile, ComponentType } from "../engine/types";
import { SAMPLES } from "../engine/samples";
import { classifyCircuit } from "../engine/classify";
import type { SolveOutcome } from "../engine/readings";
import { RecognizePanel } from "./RecognizePanel";
import type { ValidationIssue } from "../engine/validate";
import type { Selection } from "../App";

/**
 * 元件调色板：一行一个矩形按钮，样式完全一致。
 * 交流源就是「电压源/电流源 + 预先带好的参数」，所以和电阻电容长得一模一样，
 * 拖进画布 / 点一下都能加。
 */
type PaletteItem = {
  /** 按钮上第一行显示的符号（∿ 表示正弦交流） */
  key: string;
  /** 第二行的中文名 */
  label: string;
  type: ComponentType | "GND";
  /** 添加时自带的参数（交流源用） */
  value?: string;
  hint: string;
};

const PALETTE: PaletteItem[] = [
  { key: "R", label: "电阻", type: "R", hint: "拖到画布；点一下也能加" },
  { key: "C", label: "电容", type: "C", hint: "直流开路，交流有容抗" },
  { key: "L", label: "电感", type: "L", hint: "直流短路，交流有感抗" },
  { key: "V", label: "直流电压源", type: "V", hint: "pin1 为正" },
  { key: "V∿", label: "交流电压源", type: "V", value: "AC 10V 1kHz 0°", hint: "正弦交流电压源：AC 10V 1kHz 0°" },
  { key: "I", label: "直流电流源", type: "I", hint: "pin1 流出" },
  { key: "I∿", label: "交流电流源", type: "I", value: "AC 5mA 1kHz 0°", hint: "正弦交流电流源：AC 5mA 1kHz 0°" },
  { key: "D", label: "二极管", type: "D", hint: "pin1=阳极 A" },
  { key: "NPN", label: "NPN 管", type: "NPN", hint: "B / C / E" },
  { key: "PNP", label: "PNP 管", type: "PNP", hint: "B / C / E" },
  { key: "OA", label: "运放", type: "OPAMP", hint: "out / in+ / in−" },
  { key: "GND", label: "地", type: "GND", hint: "先把一根导线设为参考地" },
];

export function LeftPanel(props: {
  circuit: CircuitFile;
  result: SolveOutcome;
  setCircuit: (c: CircuitFile) => void;
  onLoadSample: (i: number) => void;
  image: string | null;
  setImage: (s: string | null) => void;
  questionText: string;
  setQuestionText: (s: string) => void;
  issues: ValidationIssue[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  setSampleAnswer: (a: string | null) => void;
  onAddComponent: (type: ComponentType | "GND", value?: string) => void;
  onOpenSketch: () => void;
  /** 切到「创建电路」画布（拖元件摆位 + 按住端口拖导线） */
  onEnterFreeDraw?: () => void;
  onRecordProblem: (markWrong: boolean) => void;
  onRecognized: (c: CircuitFile, title?: string) => void;
  onNewBlank: () => void;
  savedFlash: string | null;
}) {
  const { circuit, result } = props;
  const [group, setGroup] = useState<"load" | "build">("load");
  const ct = useMemo(() => classifyCircuit(circuit, result), [circuit, result]);

  /** 进「我建电路」= 进「创建电路」画布：拖元件摆位 + 手绘接线都在这个模式里 */
  const enterBuild = () => {
    setGroup("build");
    props.onEnterFreeDraw?.();
  };

  return (
    <aside className="overflow-y-auto p-3 space-y-3 bg-[#eef0ea] h-full">
      {/* 折叠分组切换：载入题目 / 我建电路 */}
      <div className="grid grid-cols-2 border border-neutral-400 bg-white text-xs">
        <button
          onClick={() => setGroup("load")}
          className={`py-1.5 font-medium ${group === "load" ? "bg-[#232a26] text-white" : "text-neutral-700 hover:bg-neutral-50"}`}
        >
          载入题目
        </button>
        <button
          onClick={enterBuild}
          className={`py-1.5 font-medium border-l border-neutral-400 ${group === "build" ? "bg-[#232a26] text-white" : "text-neutral-700 hover:bg-neutral-50"}`}
        >
          我建电路
        </button>
      </div>

      {/* 题型自动判定与错题本快捷记录 */}
      <section className="bg-white border border-neutral-300 p-2 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-neutral-500">题型</span>
          <span className="text-xs font-semibold text-neutral-800 truncate">{ct.label}</span>
        </div>
        {ct.reasons[0] && (
          <p className="text-[10px] text-neutral-500 leading-tight">依据：{ct.reasons[0]}</p>
        )}
        <div className="flex gap-1 pt-1">
          <button
            onClick={() => props.onRecordProblem(false)}
            className="flex-1 border border-neutral-400 px-1 py-1 text-[11px] hover:border-neutral-600"
          >
            记入错题本
          </button>
          <button
            onClick={() => props.onRecordProblem(true)}
            className="flex-1 bg-[#232a26] text-white px-1 py-1 text-[11px] hover:bg-neutral-700"
          >
            标记做错
          </button>
        </div>
        {props.savedFlash && (
          <p className="text-[10px] text-emerald-700 leading-tight">{props.savedFlash}</p>
        )}
      </section>

      {group === "load" ? (
        <div className="space-y-4">
          <RecognizePanel
            image={props.image}
            setImage={props.setImage}
            circuit={circuit}
            setCircuit={props.setCircuit}
            issues={props.issues}
            selection={props.selection}
            onSelect={props.onSelect}
            setSampleAnswer={props.setSampleAnswer}
            questionText={props.questionText}
            setQuestionText={props.setQuestionText}
            onRecognized={props.onRecognized}
          />

          <section>
            <h2 className="text-xs font-semibold text-neutral-600 mb-2">
              样本电路（直流 · 交流 · 非线性）
            </h2>
            <div className="space-y-1">
              {SAMPLES.map((s, i) => (
                <button
                  key={s.name}
                  onClick={() => props.onLoadSample(i)}
                  className="w-full text-left px-2 py-1.5 bg-white border border-neutral-300 hover:border-neutral-500 text-xs"
                >
                  {s.name}
                </button>
              ))}
            </div>
          </section>

          <section>
            <h2 className="text-xs font-semibold text-neutral-600 mb-2">手绘草图识别</h2>
            <button
              onClick={props.onOpenSketch}
              className="w-full px-2 py-2 bg-white border border-neutral-400 hover:border-neutral-600 text-xs font-medium text-neutral-800"
            >
              打开手绘画板 → 识别生成标准电路
            </button>
          </section>
        </div>
      ) : (
        <div className="space-y-4">
          {/* 唯一的搭图模式：创建电路（拖元件摆位 + 手绘接线，二合一） */}
          <section className="bg-white border border-emerald-500 p-2">
            <h2 className="text-xs font-semibold text-emerald-800 mb-1">创建电路</h2>
            <p className="text-[10px] text-neutral-600 leading-tight mb-1.5">
              一个模式里做两件事：<b>拖元件任意摆位置</b>、<b>按住端口拖出导线</b>（导线跟着你的鼠标轨迹走，可以先画得丑）。
              接完点画布上方绿色的 <b>「优化图形」</b>，立刻变成教材规范图。
            </p>
            <button
              onClick={() => props.onEnterFreeDraw?.()}
              className="w-full px-2 py-1.5 bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
            >
              进入创建电路
            </button>
          </section>

          {/* 元件调色板：所有元件（含交流源）同一个样式，拖入或点击添加 */}
          <section>
            <h2 className="text-xs font-semibold text-neutral-600 mb-2">拖入元件</h2>
            <div className="bg-white border border-neutral-300 p-2">
              <div className="grid grid-cols-3 gap-1">
                {PALETTE.map((p) => (
                  <button
                    key={p.key}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-probe-component", p.type);
                      if (p.value) e.dataTransfer.setData("application/x-probe-value", p.value);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    onClick={() => props.onAddComponent(p.type, p.value)}
                    title={p.hint}
                    data-probe-palette={`${p.type}${p.value ? ":ac" : ""}`}
                    className="px-1 py-1.5 border border-neutral-300 text-[11px] leading-tight text-center cursor-grab active:cursor-grabbing hover:border-neutral-600 hover:bg-neutral-50"
                  >
                    <div className="font-semibold">{p.key}</div>
                    <div className="text-[10px] text-neutral-500">{p.label}</div>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] text-neutral-500 leading-tight">
                添加后<b>按住它一端的端口圆点拖出一笔</b>：松手落在另一个端口/已有导线上就接通；
                <span className="font-mono">Ctrl+Z</span> 撤回上一笔。
              </p>
              <p className="mt-1 text-[10px] text-neutral-500 leading-tight">
                交流源格式：<span className="font-mono">AC 幅值 频率 相位</span>（如 <span className="font-mono">AC 10V 1kHz 0°</span>），
                添加后在右侧属性面板里改。
              </p>
              <div className="mt-1.5 flex gap-1">
                <button
                  onClick={props.onNewBlank}
                  className="flex-1 border border-neutral-400 px-1 py-1 text-[11px] hover:border-neutral-600"
                >
                  新建空白电路
                </button>
                <button
                  onClick={() => props.onAddComponent("GND")}
                  className="flex-1 border border-emerald-500 text-emerald-800 px-1 py-1 text-[11px] hover:bg-emerald-50"
                  title="把当前选中的导线设为参考地"
                >
                  选中导线设为地
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </aside>
  );
}
