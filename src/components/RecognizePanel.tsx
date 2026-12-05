// 识别面板：拍/传图 →（可选）读 PDF・Word・txt 题干 → VLM 候选 → 校验器裁判 → 编辑器
// 识别只是「候选」，裁判是确定性校验器；断网/无 key 时样本图与手动搭电路也能完整演示
import { useRef, useState } from "react";
import type { CircuitFile } from "../engine/types";
import { SAMPLE_IMAGES } from "../recognition/sampleImages";
import { preprocessImage } from "../recognition/preprocess";
import { loadVlmConfig, recognizeWithVLM, saveVlmConfig } from "../recognition/vlm";
import { docKind, readDocument } from "../store/docImport";
import { OverlayView } from "./OverlayView";
import type { ValidationIssue } from "../engine/validate";
import type { Selection } from "../App";

export function RecognizePanel(props: {
  image: string | null;
  setImage: (s: string | null) => void;
  circuit: CircuitFile;
  setCircuit: (c: CircuitFile) => void;
  issues: ValidationIssue[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  setSampleAnswer: (a: string | null) => void;
  questionText: string;
  setQuestionText: (s: string) => void;
  /** 识别/样本图/文档载入后通知 App 记一次“被问”（错题本统计） */
  onRecognized?: (c: CircuitFile, title?: string) => void;
}) {
  const { image, setImage, circuit, setCircuit } = props;
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [showCfg, setShowCfg] = useState(false);
  const [cfg, setCfg] = useState(() => loadVlmConfig() ?? { endpoint: "", apiKey: "", model: "" });
  const [uploaded, setUploaded] = useState(false);
  const [docName, setDocName] = useState<string | null>(null);

  const loadSampleImage = (i: number) => {
    const s = SAMPLE_IMAGES[i];
    setImage(s.image);
    setUploaded(false);
    setDocName(null);
    setCircuit(structuredClone(s.circuit));
    props.setSampleAnswer(s.answer);
    props.onRecognized?.(s.circuit, s.name);
    setMsg(`已载入识别候选：${s.circuit.components.length} 个元件、${s.circuit.nets.length} 个节点，待确认 ${s.circuit.uncertain.length} 处。`);
  };

  const onPick = async (f: File) => {
    setBusy(true);
    setMsg(null);
    try {
      const kind = docKind(f);
      if (kind && kind !== "image") {
        const doc = await readDocument(f);
        setDocName(`${doc.name}${doc.kind === "pdf" ? `（${doc.pages} 页）` : ""}`);
        if (doc.text) props.setQuestionText(doc.text);
        if (doc.image) {
          setImage(doc.image);
          setUploaded(true);
          props.setSampleAnswer(null);
        }
        const bits = [
          `已读入 ${doc.name}`,
          doc.kind === "pdf" ? `PDF ${doc.pages} 页` : "",
          doc.text ? `题干 ${doc.text.length} 字` : "没读到文字",
          doc.image ? "电路图已就绪，可点开始识别" : "没有可用图片",
          doc.warn ?? "",
        ].filter(Boolean);
        setMsg(bits.join(" · "));
      } else {
        const processed = await preprocessImage(f);
        setImage(processed);
        setUploaded(true);
        setDocName(f.name);
        props.setSampleAnswer(null);
        setMsg("已完成灰度/对比度归一化。请点开始识别（透视矫正需正对拍摄）。");
      }
    } catch (e) {
      setMsg(`${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const runRecognize = async () => {
    if (!image) return;
    const conf = loadVlmConfig();
    if (!conf) {
      setMsg("未配置识别接口：识别不可用时可改用下方样本图，或用左栏「拖入元件」自己搭（断网可演）。");
      setShowCfg(true);
      return;
    }
    setBusy(true);
    setMsg("识别中……");
    try {
      const result = await recognizeWithVLM(image, conf);
      setCircuit(result);
      props.setSampleAnswer(null);
      props.onRecognized?.(result, docName ?? "识别结果");
      setMsg(`识别完成（候选）：${result.components.length} 个元件，待确认 ${result.uncertain.length} 处。请逐项核对后再采信。`);
    } catch (e) {
      setMsg(`识别失败：${(e as Error).message}。可改用样本图或手动搭电路。`);
    } finally {
      setBusy(false);
    }
  };

  const confirmItem = (target: string) => {
    setCircuit({
      ...circuit,
      uncertain: circuit.uncertain.filter((u) => u.target !== target),
      components: circuit.components.map((c) => (c.id === target ? { ...c, confidence: 1 } : c)),
    });
  };

  const uncertainList = [
    ...circuit.uncertain.map((u) => ({ target: u.target, reason: u.reason })),
    ...circuit.components
      .filter((c) => c.confidence < 0.8 && !circuit.uncertain.some((u) => u.target === c.id))
      .map((c) => ({ target: c.id, reason: `置信度 ${c.confidence.toFixed(2)}，低于 0.8` })),
  ];

  return (
    <section className="space-y-3">
      <h2 className="text-xs font-semibold text-neutral-600">第一拍 · 拍 / 读题</h2>

      <div className="bg-white border border-neutral-300 p-2">
        <div className="text-[11px] font-semibold text-neutral-600 mb-1">拍摄要求</div>
        <ol className="text-[11px] text-neutral-500 list-decimal list-inside space-y-0.5">
          <li>正对图纸，不要斜拍</li>
          <li>光线均匀，避免阴影压住符号</li>
          <li>元件符号与数值（R1=10k）要清晰可辨</li>
        </ol>
        <p className="mt-1 text-[10px] text-neutral-400">
          也可以直接传 PDF / Word / txt：会自动读出题干文字，并把 PDF 第一页（或 Word 里最大的图）当作电路图。
        </p>
      </div>

      <div className="flex gap-2">
        <button
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="flex-1 bg-[#232a26] text-white text-xs py-1.5 hover:bg-neutral-700 disabled:opacity-50"
        >
          {busy ? "处理中…" : "上传图片 / 文档"}
        </button>
        {uploaded && image && (
          <button
            onClick={runRecognize}
            disabled={busy}
            className="flex-1 bg-sky-700 text-white text-xs py-1.5 hover:bg-sky-800 disabled:opacity-50"
          >
            {busy ? "处理中…" : "开始识别"}
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*,.pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onPick(f);
            e.target.value = "";
          }}
        />
      </div>

      <div>
        <button onClick={() => setShowCfg(!showCfg)} className="text-[11px] text-neutral-500 underline">
          识别接口配置（可选，仅识别时联网）
        </button>
        {showCfg && (
          <div className="mt-1 bg-white border border-neutral-300 p-2 space-y-1">
            {(["endpoint", "apiKey", "model"] as const).map((k) => (
              <input
                key={k}
                value={cfg[k]}
                onChange={(e) => setCfg({ ...cfg, [k]: e.target.value })}
                placeholder={k === "endpoint" ? "接口地址（OpenAI 兼容 /v1）" : k === "apiKey" ? "API Key" : "模型名（需支持图像）"}
                type={k === "apiKey" ? "password" : "text"}
                className="w-full border border-neutral-300 px-1.5 py-1 text-[11px]"
              />
            ))}
            <button
              onClick={() => { saveVlmConfig(cfg); setMsg("识别接口已保存到本机 localStorage。"); }}
              className="w-full bg-neutral-700 text-white text-[11px] py-1"
            >
              保存配置
            </button>
          </div>
        )}
      </div>

      {/* 题干：文档读出来的文字、或手输 */}
      <div>
        <div className="flex items-baseline justify-between">
          <div className="text-[11px] font-semibold text-neutral-600">题目原文（可编辑）</div>
          {docName && <span className="text-[10px] text-neutral-400 truncate max-w-[150px]">{docName}</span>}
        </div>
        <textarea
          value={props.questionText}
          onChange={(e) => props.setQuestionText(e.target.value)}
          rows={3}
          placeholder="从 PDF/Word 读出的题干会出现在这里；也可以手动粘贴。记入错题本时一起保存。"
          className="mt-1 w-full border border-neutral-300 px-2 py-1 text-[11px] leading-relaxed"
        />
      </div>

      <div>
        <div className="text-[11px] font-semibold text-neutral-600 mb-1">样本图（点一下就用，断网可演）</div>
        <div className="grid grid-cols-2 gap-1">
          {SAMPLE_IMAGES.map((s, i) => (
            <button
              key={s.name}
              onClick={() => loadSampleImage(i)}
              className="text-left px-1.5 py-1 bg-white border border-neutral-300 hover:border-neutral-500 text-[11px] leading-tight"
            >
              {s.name.replace("样本图", "图")}
            </button>
          ))}
        </div>
      </div>

      {msg && <p className="text-[11px] text-neutral-600 bg-white border border-neutral-300 p-2 leading-relaxed">{msg}</p>}

      {image && (
        <OverlayView
          image={image}
          circuit={circuit}
          issues={props.issues}
          selection={props.selection}
          onSelect={props.onSelect}
        />
      )}

      {uncertainList.length > 0 && (
        <div className="border border-amber-400 bg-amber-50">
          <div className="px-2 py-1 text-[11px] font-semibold text-amber-900 border-b border-amber-300">
            待确认 {uncertainList.length} 处
          </div>
          {uncertainList.map((u) => (
            <div key={u.target} className="flex items-center gap-2 px-2 py-1 text-[11px] text-amber-900">
              <button onClick={() => props.onSelect({ kind: "comp", id: u.target })} className="underline shrink-0">
                {u.target}
              </button>
              <span className="flex-1 leading-tight">{u.reason}</span>
              <button onClick={() => confirmItem(u.target)} className="shrink-0 border border-amber-600 px-1.5 py-0.5 hover:bg-amber-100">
                确认无误
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
