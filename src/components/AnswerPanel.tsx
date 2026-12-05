// 「给答案」板块：主 / 备两个多模态模型解题 + 与实验台 CircuitJS1 仿真做双重验证。
// 与实验台共用同一张图片（image 由 App 统一持有），不额外复制一份。
import { useEffect, useMemo, useRef, useState } from "react";
import type { CircuitFile } from "../engine/types";
import type { SolveOutcome } from "../engine/readings";
import { computeRelaxation } from "../engine/relaxation";
import { formatSI } from "../engine/units";
import { loadVlmConfig } from "../recognition/vlm";
import { readDocument } from "../store/docImport";
import {
  askBoth,
  circuitSummary,
  hasModel,
  loadAnswerConfig,
  saveAnswerConfig,
  verify,
  type AnswerConfig,
  type AskResult,
  type Fact,
  type ModelAnswer,
  type Verdict,
} from "../answer/client";

export function AnswerPanel(props: {
  circuit: CircuitFile;
  result: SolveOutcome;
  image: string | null;
  setImage: (v: string | null) => void;
  questionText: string;
  setQuestionText: (v: string) => void;
  sampleAnswer: string | null;
  onRecord: (markWrong: boolean) => void;
  onBack: () => void;
}) {
  const { circuit, result, image, setImage, questionText, setQuestionText } = props;
  const [cfg, setCfg] = useState<AnswerConfig>(loadAnswerConfig);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<AskResult | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => saveAnswerConfig(cfg), [cfg]);

  const relax = useMemo(
    () => (result.ok ? computeRelaxation(circuit) : { ok: false as const }),
    [circuit, result.ok],
  );

  // 仅供前端校验用的“标准答案”：全部来自实验台的 CircuitJS1 结果，绝不发给模型
  const facts = useMemo<Fact[]>(() => {
    const out: Fact[] = [];
    if (result.ok) {
      for (const n of circuit.nets) {
        const name = n.id === circuit.groundNet ? "地" : n.name || n.id;
        out.push({ key: `node:${n.id}`, label: `节点 ${name} 对地电压`, value: result.nodeV.get(n.id) ?? 0, unit: "V" });
      }
      for (const c of circuit.components) {
        const r = result.elem.get(c.id);
        if (!r) continue;
        out.push({ key: `elem:${c.id}:U`, label: `${c.id} 电压`, value: r.v, unit: "V" });
        out.push({ key: `elem:${c.id}:I`, label: `${c.id} 电流`, value: r.i, unit: "A" });
      }
    }
    if (relax.ok) out.push({ key: "tau", label: `弛豫时间 τ（${relax.kind}）`, value: relax.tau, unit: "s" });
    return out;
  }, [circuit, result, relax]);

  const verification = useMemo(
    () => verify(facts, asked?.primary, asked?.secondary),
    [facts, asked],
  );
  const shownRows = verification.rows.filter(
    (r) => r.primary !== undefined || r.secondary !== undefined,
  );

  const configured = hasModel(cfg.primary) || hasModel(cfg.secondary);

  const run = async () => {
    setBusy(true);
    setFatal(null);
    setAsked(null);
    try {
      const res = await askBoth(cfg, {
        imageDataUrl: image,
        questionText,
        circuit,
        facts,
      });
      if (!res.primary && !res.secondary) {
        setFatal(
          `两个模型都没有返回结果${res.primaryError ? `：主模型 ${res.primaryError}` : ""}${
            res.secondaryError ? `；备模型 ${res.secondaryError}` : ""
          }`,
        );
      }
      setAsked(res);
    } catch (e: any) {
      setFatal(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setFatal(null);
    try {
      const doc = await readDocument(f);
      if (doc.image) setImage(doc.image);
      if (doc.text.trim()) setQuestionText(doc.text.trim());
    } catch (e: any) {
      setFatal(`读取文件失败：${String(e?.message ?? e)}`);
    }
  };

  const importVlmCfg = () => {
    const vlm = loadVlmConfig();
    if (!vlm) {
      setFatal("实验台尚未保存「识别接口配置」，请先填写至少一个模型接口。");
      return;
    }
    setFatal(null);
    setCfg((c) => ({ ...c, primary: { endpoint: vlm.endpoint, apiKey: vlm.apiKey, model: vlm.model } }));
  };

  // 离线演示双重验证：不联网，基于当前实验台仿真结果模拟「主模型算对、备模型出现典型计算失误 → 被仿真精准抓出」
  const runOfflineDemo = () => {
    if (facts.length === 0) {
      setFatal("当前电路暂无有效仿真结果，请先在实验台载入一个可求解的电路。");
      return;
    }
    setFatal(null);
    const pick = facts.filter((f) => f.key !== `node:${circuit.groundNet}`).slice(0, 4);
    const primaryKvs = pick.map((f) => ({ key: f.key, value: f.value, unit: f.unit, label: f.label }));
    const secondaryKvs = pick.map((f, idx) => ({
      key: f.key,
      value: idx === pick.length - 1 && Math.abs(f.value) > 1e-12 ? f.value * 1.18 : f.value,
      unit: f.unit,
      label: f.label,
    }));
    setAsked({
      primary: {
        summary: "离线演示（主模型）：按基尔霍夫定律列写节点方程求得各节点电位与支路电流。",
        steps: [
          "1. 确定参考地 0 V，标出各独立节点与支路参考方向。",
          "2. 列写节点 KCL 方程并代入元件参数求解。",
          "3. 核对功率守恒与各节点电流残差，数值与仿真一致。",
        ],
        keyValues: primaryKvs,
        confidence: 0.94,
      },
      secondary: {
        summary: "离线演示（备模型）：独立求解对照（故意在最后一项引入 18% 偏差以演示自动纠错）。",
        steps: [
          "1. 采用等效化简法估算关键节点电压。",
          "2. 最后一项计算存在近似偏差，前端双重验证表会自动标红拦截。",
        ],
        keyValues: secondaryKvs,
        confidence: 0.78,
      },
    });
  };

  const update = (which: "primary" | "secondary", field: "endpoint" | "apiKey" | "model", v: string) => {
    setCfg((c) => ({ ...c, [which]: { ...c[which], [field]: v } }));
  };

  return (
    <div className="mx-auto max-w-6xl p-3 sm:p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-neutral-800">给答案 · 双模型解题 + 仿真双重验证</h1>
          <p className="text-[11px] text-neutral-500 mt-0.5">
            图片与实验台共用；模型答案会同时和「另一个模型」以及「实验台 CircuitJS1」比对。
          </p>
        </div>
        <button
          onClick={props.onBack}
          className="shrink-0 border border-neutral-400 bg-white px-2 py-1 text-[11px] hover:border-neutral-600"
        >
          回实验台
        </button>
      </div>

      <div className="grid gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* 左：图片 + 题目 */}
        <div className="space-y-3">
          <section className="border border-neutral-300 bg-white p-2">
            <div className="flex items-center justify-between mb-1.5">
              <h2 className="text-xs font-semibold text-neutral-600">题目图片（与实验台共用）</h2>
              <button
                onClick={() => fileRef.current?.click()}
                className="text-[11px] underline text-sky-700"
              >
                {image ? "换一张" : "上传"}
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*,.pdf,.docx,.txt,.md"
              className="hidden"
              onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }}
            />
            {image ? (
              <img src={image} alt="题目" className="w-full border border-neutral-200 object-contain max-h-64" />
            ) : (
              <button
                onClick={() => fileRef.current?.click()}
                className="w-full h-32 border-2 border-dashed border-neutral-300 text-[11px] text-neutral-500 hover:border-neutral-500"
              >
                点这里上传题目图片或 PDF / Word 文档
                <br />
                （图与题干会自动同步到实验台）
              </button>
            )}
          </section>

          <section className="border border-neutral-300 bg-white p-2">
            <h2 className="text-xs font-semibold text-neutral-600 mb-1.5">题目文字（可选）</h2>
            <textarea
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              rows={3}
              placeholder="例如：求开关闭合后电容两端电压随时间的变化，并求时间常数 τ"
              className="w-full border border-neutral-300 p-1.5 text-[11px] resize-y"
            />
            <p className="mt-1 text-[10px] text-neutral-400">
              这段文字同样与实验台共用。
            </p>
          </section>

          <section className="border border-neutral-300 bg-white p-2">
            <h2 className="text-xs font-semibold text-neutral-600 mb-1.5">当前电路（发给模型的网表）</h2>
            <pre className="text-[10px] leading-snug text-neutral-600 whitespace-pre-wrap max-h-40 overflow-y-auto">
              {circuitSummary(circuit)}
            </pre>
          </section>

          <div className="flex gap-2">
            <button
              onClick={run}
              disabled={busy || !configured || circuit.components.length === 0}
              className="flex-1 bg-[#232a26] text-white text-xs py-2 disabled:opacity-40"
            >
              {busy ? "正在求解并验证…" : "开始求解并双重验证"}
            </button>
            <button
              onClick={runOfflineDemo}
              disabled={busy || facts.length === 0}
              title="断网或未配置 Key 时，一键演示双模型互检 + 仿真纠错效果"
              className="px-2.5 py-2 border border-sky-700 text-sky-800 bg-sky-50 hover:bg-sky-100 text-xs disabled:opacity-40 shrink-0"
            >
              离线演示
            </button>
          </div>
          {!configured && (
            <p className="text-[11px] text-amber-800">
              先在右侧填写至少一个模型的接口（OpenAI 兼容），才能联网解题。
            </p>
          )}
          {circuit.components.length === 0 && (
            <p className="text-[11px] text-neutral-500">当前没有电路：请先到实验台识别或搭一张图。</p>
          )}
        </div>

        {/* 右：接口配置 + 结果 */}
        <div className="space-y-3">
          <section className="border border-neutral-300 bg-white p-2 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-neutral-600">模型接口（OpenAI 兼容 /chat/completions）</h2>
              <button
                onClick={importVlmCfg}
                className="text-[11px] underline text-sky-700 hover:text-sky-900 shrink-0"
                title="一键复用实验台已保存的识别接口配置"
              >
                复用识别接口配置
              </button>
            </div>
            <ModelCard
              title="主模型"
              tag="primary"
              cfg={cfg.primary}
              onChange={(f, v) => update("primary", f, v)}
            />
            <ModelCard
              title="备模型（用于互检）"
              tag="secondary"
              cfg={cfg.secondary}
              onChange={(f, v) => update("secondary", f, v)}
            />
            <p className="text-[10px] text-neutral-400">
              两个模型互不可见；只在浏览器本地保存配置，除解题外不发任何请求。
            </p>
          </section>

          {fatal && (
            <div className="border-2 border-red-500 bg-red-50 p-2 text-xs text-red-800">{fatal}</div>
          )}

          {asked && (
            <>
              <VerdictBanner verdict={verification.overall} rows={shownRows.length} />

              {shownRows.length > 0 && (
                <section className="border border-neutral-300 bg-white p-2">
                  <h2 className="text-xs font-semibold text-neutral-600 mb-1.5">双重验证表</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px] border-collapse">
                      <thead>
                        <tr className="text-neutral-500 border-b border-neutral-200">
                          <th className="text-left py-1 pr-2 font-medium">量</th>
                          <th className="text-right py-1 px-1 font-medium">主模型</th>
                          <th className="text-right py-1 px-1 font-medium">备模型</th>
                          <th className="text-right py-1 px-1 font-medium">仿真</th>
                          <th className="text-left py-1 pl-2 font-medium">结论</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shownRows.map((r) => (
                          <tr key={r.key} className="border-b border-neutral-100">
                            <td className="py-1 pr-2">
                              <div className="text-neutral-700">{r.label}</div>
                              <div className="text-[9px] text-neutral-400 font-mono">{r.key}</div>
                            </td>
                            <td className="py-1 px-1 text-right font-mono">{fmtVal(r.primary, r.unit)}</td>
                            <td className="py-1 px-1 text-right font-mono">{fmtVal(r.secondary, r.unit)}</td>
                            <td className="py-1 px-1 text-right font-mono text-neutral-500">{fmtVal(r.fact, r.unit)}</td>
                            <td className="py-1 pl-2 text-[10px]">
                              <VerdictTag label="互检" v={r.modelAgree} />
                              <VerdictTag label="仿真" v={r.simAgree} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-1.5 text-[10px] text-neutral-400">
                    判定口径：两值相对误差 ≤ 2% 视为一致；「仿真」列来自实验台 CircuitJS1 的确定性结果。
                  </p>
                </section>
              )}

              <div className="grid gap-3 md:grid-cols-2">
                <AnswerCard title="主模型答案" ans={asked.primary} error={asked.primaryError} />
                <AnswerCard title="备模型答案" ans={asked.secondary} error={asked.secondaryError} />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => props.onRecord(false)}
                  className="border border-neutral-400 bg-white px-2 py-1 text-[11px] hover:border-neutral-600"
                >
                  记入错题本
                </button>
                <button
                  onClick={() => props.onRecord(true)}
                  className="border border-red-400 bg-red-50 text-red-800 px-2 py-1 text-[11px] hover:border-red-600"
                >
                  标记为错题
                </button>
              </div>
            </>
          )}

          {props.sampleAnswer && (
            <section className="border border-neutral-300 bg-[#f7f8f5] p-2">
              <h2 className="text-xs font-semibold text-neutral-600 mb-1">教材参考答案（本地，不外发）</h2>
              <p className="text-[11px] text-neutral-600 leading-relaxed">{props.sampleAnswer}</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function ModelCard(props: {
  title: string;
  tag: string;
  cfg: { endpoint: string; apiKey: string; model: string };
  onChange: (field: "endpoint" | "apiKey" | "model", v: string) => void;
}) {
  const { cfg, onChange } = props;
  return (
    <div className="border border-neutral-200 p-2 space-y-1.5 bg-[#fafbf8]">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-neutral-700">{props.title}</span>
        <span
          className={`text-[10px] px-1.5 py-0.5 border ${
            hasModel(cfg)
              ? "border-emerald-500 text-emerald-700 bg-emerald-50"
              : "border-neutral-300 text-neutral-400"
          }`}
        >
          {hasModel(cfg) ? "已配置" : "未配置"}
        </span>
      </div>
      <Field label="接口地址" placeholder="https://api.example.com/v1" value={cfg.endpoint} onChange={(v) => onChange("endpoint", v)} />
      <Field label="API Key" placeholder="sk-..." value={cfg.apiKey} onChange={(v) => onChange("apiKey", v)} password />
      <Field label="模型名" placeholder="gpt-4o / qwen-vl-max 等" value={cfg.model} onChange={(v) => onChange("model", v)} />
    </div>
  );
}

function Field(props: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  password?: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-[11px]">
      <span className="w-16 shrink-0 text-neutral-500">{props.label}</span>
      <input
        type={props.password ? "password" : "text"}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
        className="flex-1 border border-neutral-300 px-1.5 py-1 font-mono text-[11px]"
      />
    </label>
  );
}

function fmtVal(v: number | undefined, unit: string): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  return formatSI(v, unit, 3);
}

const VERDICT_STYLE: Record<Verdict, string> = {
  pass: "text-emerald-700",
  warn: "text-amber-700",
  fail: "text-red-700",
  na: "text-neutral-400",
};

function VerdictTag({ label, v }: { label: string; v: Verdict }) {
  const text = v === "pass" ? "一致" : v === "fail" ? "不一致" : v === "warn" ? "存疑" : "—";
  return <span className={`mr-2 ${VERDICT_STYLE[v]}`}>{label}:{text}</span>;
}

function VerdictBanner({ verdict, rows }: { verdict: Verdict; rows: number }) {
  const map: Record<Verdict, { cls: string; text: string }> = {
    pass: {
      cls: "border-emerald-500 bg-emerald-50 text-emerald-800",
      text: "双重验证通过：双模型答案一致，且与 CircuitJS1 仿真吻合。",
    },
    fail: {
      cls: "border-red-500 bg-red-50 text-red-800",
      text: "验证未通过：存在与另一模型或仿真不一致的数值，请参考标红项人工复核。",
    },
    warn: {
      cls: "border-amber-500 bg-amber-50 text-amber-800",
      text: rows === 0 ? "模型没有给出可校验的数值（可能在步骤里只写了公式）。" : "验证信息不足：部分数值缺少比对对象。",
    },
    na: {
      cls: "border-neutral-300 bg-neutral-50 text-neutral-600",
      text: "暂无可验证的数值。",
    },
  };
  const m = map[verdict];
  return <div className={`border-2 p-2 text-xs ${m.cls}`}>{m.text}</div>;
}

function AnswerCard({ title, ans, error }: { title: string; ans?: ModelAnswer; error?: string }) {
  return (
    <section className="border border-neutral-300 bg-white p-2 space-y-1.5">
      <h2 className="text-xs font-semibold text-neutral-700">{title}</h2>
      {error && <p className="text-[11px] text-red-700">调用失败：{error}</p>}
      {!ans && !error && <p className="text-[11px] text-neutral-400">未配置或未返回。</p>}
      {ans && (
        <>
          {ans.summary && <p className="text-[11px] text-neutral-800 font-medium">{ans.summary}</p>}
          {ans.steps.length > 0 && (
            <ol className="list-decimal ml-4 space-y-0.5 text-[11px] text-neutral-700 leading-relaxed">
              {ans.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          )}
          {ans.keyValues.length > 0 && (
            <div className="border-t border-neutral-200 pt-1 space-y-0.5">
              {ans.keyValues.map((kv) => (
                <div key={kv.key} className="flex justify-between gap-2 text-[10px] font-mono">
                  <span className="text-neutral-500 truncate">{kv.label || kv.key}</span>
                  <span>{formatSI(kv.value, kv.unit || "", 4)}</span>
                </div>
              ))}
            </div>
          )}
          {ans.confidence !== undefined && (
            <p className="text-[10px] text-neutral-400">自评置信度：{ans.confidence}</p>
          )}
        </>
      )}
    </section>
  );
}
