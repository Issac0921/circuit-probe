/**
 * 「给答案」板块的解题接口（OpenAI 兼容 /chat/completions）
 * ---------------------------------------------------------------
 * 支持配置主 / 备两个多模态模型，两者各自独立解题，再由前端做「双重验证」：
 *   1) 双模型互检：同一 key 的数值是否一致；
 *   2) 仿真校验：与实验台 CircuitJS1 的确定性结果比对。
 * 只有配置了接口才会联网；未配置时本板块不影响实验台 / 错题本的离线使用。
 */
import type { CircuitFile } from "../engine/types";

export interface AnswerModelConfig {
  endpoint: string; // 例如 https://api.example.com/v1
  apiKey: string;
  model: string;
}
export interface AnswerConfig {
  primary: AnswerModelConfig;
  secondary: AnswerModelConfig;
}

const LS_KEY = "probe.answer.config.v1";

const emptyModel = (): AnswerModelConfig => ({ endpoint: "", apiKey: "", model: "" });

export function loadAnswerConfig(): AnswerConfig {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const c = JSON.parse(raw) as AnswerConfig;
      if (c && c.primary) {
        return { primary: { ...emptyModel(), ...c.primary }, secondary: { ...emptyModel(), ...c.secondary } };
      }
    }
  } catch {
    /* 配置损坏时回退到空配置 */
  }
  return { primary: emptyModel(), secondary: emptyModel() };
}

export function saveAnswerConfig(cfg: AnswerConfig): void {
  localStorage.setItem(LS_KEY, JSON.stringify(cfg));
}

export function hasModel(m: AnswerModelConfig | undefined | null): boolean {
  return !!m && !!m.endpoint.trim() && !!m.apiKey.trim() && !!m.model.trim();
}

export interface KeyValue {
  key: string;
  value: number;
  unit?: string;
  label?: string;
}
export interface ModelAnswer {
  summary: string;
  steps: string[];
  keyValues: KeyValue[];
  confidence?: number;
}
export interface Fact {
  key: string;
  label: string;
  value: number;
  unit: string;
}
export interface AnswerRequest {
  imageDataUrl: string | null;
  questionText: string;
  circuit: CircuitFile;
  facts: Fact[];
}

// 发给模型的上下文：只给网表结构，绝不把仿真的标准答案发过去（否则校验无意义）
export function circuitSummary(circuit: CircuitFile): string {
  const lines: string[] = [];
  lines.push(`参考地：${circuit.groundNet}`);
  lines.push("节点：" + circuit.nets.map((n) => `${n.id}${n.name ? `(${n.name})` : ""}`).join("、"));
  lines.push("元件：");
  for (const c of circuit.components) {
    lines.push(`- ${c.id}: ${c.type} = ${c.value}; pins=[${c.pins.map((p) => p.net).join(", ")}]`);
  }
  return lines.join("\n");
}

const SYSTEM_PROMPT = [
  "你是一位严谨的电路分析老师。请先看清用户上传的电路图与题目，再逐步求解。",
  "只输出一个 JSON 对象，结构如下：",
  '{ "summary": "一句话结论", "steps": ["步骤1", "步骤2", "..."], "keyValues": [{"key": "...", "value": 0, "unit": "V", "label": "可选说明"}], "confidence": 0.0 }',
  "key 命名约定（必须严格遵守，否则无法自动校验）：",
  "1. 节点对地电压：node:<netId>；",
  "2. 元件电压（pin1−pin2）：elem:<id>:U；",
  "3. 元件电流（pin1→pin2）：elem:<id>:I；",
  "4. 时间常数：tau；若题目还要其它量，可用自定义 key 并在 label 里说明。",
  "value 一律用 SI 数值、不带单位（例如 10 mA 写 0.01，unit 写 \"A\"）。",
  "只写题目要求或解题必须的量，禁止为了凑数编造数值。看不清的元件/数值请在 steps 里说明，不要猜。",
  "不要输出 markdown 代码围栏。",
].join("\n");

function extractJson(text: string): any {
  let t = text.trim();
  t = t.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const s = t.indexOf("{");
  const e = t.lastIndexOf("}");
  if (s >= 0 && e > s) t = t.slice(s, e + 1);
  return JSON.parse(t);
}

function normalizeAnswer(obj: any): ModelAnswer {
  const steps = Array.isArray(obj?.steps) ? obj.steps.map((x: any) => String(x)) : [];
  const kvs: KeyValue[] = Array.isArray(obj?.keyValues)
    ? obj.keyValues
        .filter((k: any) => typeof k?.key === "string" && Number.isFinite(Number(k?.value)))
        .map((k: any) => ({
          key: String(k.key),
          value: Number(k.value),
          unit: k.unit ? String(k.unit) : undefined,
          label: k.label ? String(k.label) : undefined,
        }))
    : [];
  return {
    summary: String(obj?.summary ?? ""),
    steps,
    keyValues: kvs,
    confidence: Number.isFinite(Number(obj?.confidence)) ? Number(obj.confidence) : undefined,
  };
}

async function askOne(model: AnswerModelConfig, req: AnswerRequest): Promise<ModelAnswer> {
  const userText = [
    req.questionText.trim() ? `题目：${req.questionText.trim()}` : "题目：请分析这张电路图，求出各节点电压、各元件电压/电流，以及（若为 RC/RL/RLC）弛豫时间 τ。",
    "",
    "电路网表（由识别/建图得到，可据此确定 key 里的 id）：",
    circuitSummary(req.circuit),
    "",
    "请按系统要求只输出 JSON。",
  ].join("\n");

  const content: any[] = [{ type: "text", text: userText }];
  if (req.imageDataUrl) content.push({ type: "image_url", image_url: { url: req.imageDataUrl } });

  const res = await fetch(`${model.endpoint.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${model.apiKey}` },
    body: JSON.stringify({
      model: model.model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content },
      ],
      temperature: 0,
    }),
  });
  if (!res.ok) throw new Error(`接口返回 ${res.status}${res.status === 401 ? "（Key 无效）" : ""}`);
  const data = await res.json();
  const text: string = data?.choices?.[0]?.message?.content ?? "";
  if (!text) throw new Error("接口没有返回内容");
  return normalizeAnswer(extractJson(text));
}

export interface AskResult {
  primary?: ModelAnswer;
  secondary?: ModelAnswer;
  primaryError?: string;
  secondaryError?: string;
}

/** 主 / 备模型并行求解；任一失败不影响另一个。 */
export async function askBoth(cfg: AnswerConfig, req: AnswerRequest): Promise<AskResult> {
  const jobs: Array<Promise<void>> = [];
  const out: AskResult = {};
  if (hasModel(cfg.primary)) {
    jobs.push(
      askOne(cfg.primary, req)
        .then((a) => {
          out.primary = a;
        })
        .catch((e: any) => {
          out.primaryError = String(e?.message ?? e);
        }),
    );
  }
  if (hasModel(cfg.secondary)) {
    jobs.push(
      askOne(cfg.secondary, req)
        .then((a) => {
          out.secondary = a;
        })
        .catch((e: any) => {
          out.secondaryError = String(e?.message ?? e);
        }),
    );
  }
  await Promise.all(jobs);
  return out;
}

// ---------- 双重验证 ----------
export type Verdict = "pass" | "warn" | "fail" | "na";
export interface VerifyRow {
  key: string;
  label: string;
  unit: string;
  primary?: number;
  secondary?: number;
  fact?: number;
  modelAgree: Verdict;
  simAgree: Verdict;
}

function relDiff(a: number, b: number): number {
  const d = Math.abs(a - b);
  const scale = Math.max(Math.abs(a), Math.abs(b), 1e-12);
  return d / scale;
}

function judge(a: number | undefined, b: number | undefined): Verdict {
  if (a === undefined || b === undefined) return "na";
  if (Math.abs(a - b) < 1e-9) return "pass";
  return relDiff(a, b) <= 0.02 ? "pass" : "fail";
}

export function verify(
  facts: Fact[],
  primary: ModelAnswer | undefined,
  secondary: ModelAnswer | undefined,
): { rows: VerifyRow[]; overall: Verdict } {
  const keys = new Map<string, VerifyRow>();
  const ensure = (key: string, label: string, unit: string) => {
    if (!keys.has(key)) keys.set(key, { key, label, unit, modelAgree: "na", simAgree: "na" });
    return keys.get(key)!;
  };

  for (const f of facts) {
    const row = ensure(f.key, f.label, f.unit);
    row.fact = f.value;
  }
  const fill = (ans: ModelAnswer | undefined, which: "primary" | "secondary") => {
    if (!ans) return;
    for (const kv of ans.keyValues) {
      const row = ensure(kv.key, kv.label || kv.key, kv.unit || "");
      row[which] = kv.value;
    }
  };
  fill(primary, "primary");
  fill(secondary, "secondary");

  let anyFail = false;
  let anyPass = false;
  for (const row of keys.values()) {
    row.modelAgree = judge(row.primary, row.secondary);
    const factCheck = (v: number | undefined) => (row.fact === undefined || v === undefined ? "na" : judge(v, row.fact));
    const pCheck = factCheck(row.primary);
    const sCheck = factCheck(row.secondary);
    row.simAgree =
      row.fact === undefined
        ? "na"
        : pCheck === "fail" || sCheck === "fail"
          ? "fail"
          : pCheck === "pass" || sCheck === "pass"
            ? "pass"
            : "na";
    if (row.modelAgree === "fail" || row.simAgree === "fail") anyFail = true;
    if (row.modelAgree === "pass" || row.simAgree === "pass") anyPass = true;
  }

  const overall: Verdict = anyFail ? "fail" : anyPass ? "pass" : "warn";
  return { rows: [...keys.values()], overall };
}
