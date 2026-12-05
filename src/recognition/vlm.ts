// VLM 识别接口：只产出"候选"CircuitFile，裁判是 validate.ts
// 除本模块外，应用不发任何网络请求；未配置接口时整个应用仍可手动建网表完整演示
import type { CircuitFile } from "../engine/types";

export interface VlmConfig {
  endpoint: string; // OpenAI 兼容接口，如 https://api.example.com/v1
  apiKey: string;
  model: string;
}

const LS_KEY = "probe.vlm.config";

export function loadVlmConfig(): VlmConfig | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const cfg = JSON.parse(raw) as VlmConfig;
    if (cfg && cfg.endpoint && cfg.apiKey && cfg.model) return cfg;
    return null;
  } catch {
    return null;
  }
}

export function saveVlmConfig(cfg: VlmConfig): void {
  localStorage.setItem(LS_KEY, JSON.stringify(cfg));
}

// system prompt 硬规则（写死，不许放松）
export const VLM_SYSTEM_PROMPT = [
  "你是电路图识别器。把用户上传的电路图识别成一个 JSON，严格符合以下 TypeScript 结构：",
  "{ version: 1, components: [{ id, type, value, pins: [{net, xy}], bbox, confidence, source }],",
  "  nets: [{ id, name?, junctions }], groundNet, uncertain: [{ target, reason }], notes? }",
  "硬规则：",
  "1. 每个元件必须给出 pins 与 net id，不许只给元件清单；pins 里的 net 必须能在 nets 里找到。",
  "2. 数值必须照抄图中文字：'10k' 不许写成 10000，'4.7uF' 不许丢掉单位。",
  "3. type 只能是 R/C/L/V/I/E/G/H/F/OPAMP/D/NPN/PNP；pin1 为正端。",
  "3b. 二极管 D：pins=[阳极A, 阴极K]，value 写 'Is=1e-14 n=1'（LED 用 'Is=1e-20 n=2'），极性看不清就放 uncertain；",
  "3c. 三极管 NPN/PNP：pins=[基极B, 集电极C, 发射极E]，value 写 'Is=1e-14 beta=100'，三个引脚必须是三个不同 net。",
  "4. 无法确定的连接或数值放进 uncertain 并写清原因，禁止为了'看起来完整'而猜测。",
  "5. 每个节点的连线点写进 nets[].junctions；groundNet 恰好一个。",
  "6. confidence 取 0..1，看不清就低于 0.8。",
  "7. bbox 与 xy 用原图归一化坐标 0..1。",
  "8. 只输出 JSON，不要解释，不要 markdown 代码围栏。",
].join("\n");

// 宽松但确定性的 schema 检查：不合格直接报错，不做任何修补
export function checkSchema(json: unknown): CircuitFile | string {
  const o = json as CircuitFile;
  if (!o || typeof o !== "object") return "返回不是 JSON 对象";
  if (o.version !== 1) return "version 必须为 1";
  if (!Array.isArray(o.components)) return "缺少 components 数组";
  if (!Array.isArray(o.nets)) return "缺少 nets 数组";
  if (typeof o.groundNet !== "string" || !o.groundNet) return "缺少 groundNet";
  if (!Array.isArray(o.uncertain)) return "缺少 uncertain 数组";
  const netIds = new Set(o.nets.map((n) => n?.id));
  for (const comp of o.components) {
    if (!comp || typeof comp.id !== "string" || typeof comp.type !== "string") {
      return `存在缺 id/type 的元件`;
    }
    if (!Array.isArray(comp.pins) || comp.pins.length < 2) {
      return `${comp.id} 缺少 pins（每个元件必须给 pins 与 net id）`;
    }
    if (typeof comp.value !== "string") return `${comp.id} 缺少 value 字符串`;
    for (const p of comp.pins) {
      if (!p || typeof p.net !== "string") return `${comp.id} 的 pin 缺少 net`;
      if (!netIds.has(p.net)) return `${comp.id} 的 pin 接到 nets 中不存在的节点 ${p.net}`;
      if (!Array.isArray(p.xy)) p.xy = [0, 0];
    }
    if (!Array.isArray(comp.bbox)) comp.bbox = [0, 0, 0, 0];
    if (typeof comp.confidence !== "number") comp.confidence = 0.5;
    comp.source = "vlm";
  }
  return o;
}

function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  return JSON.parse(t);
}

export async function recognizeWithVLM(imageDataUrl: string, cfg: VlmConfig): Promise<CircuitFile> {
  const res = await fetch(`${cfg.endpoint.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        { role: "system", content: VLM_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: "识别这张电路图，只输出符合结构的 JSON。" },
            { type: "image_url", image_url: { url: imageDataUrl } },
          ],
        },
      ],
      temperature: 0,
    }),
  });
  if (!res.ok) throw new Error(`识别接口返回 ${res.status}`);
  const data = await res.json();
  const text: string = data?.choices?.[0]?.message?.content ?? "";
  const checked = checkSchema(extractJson(text));
  if (typeof checked === "string") throw new Error(`识别结果不合规：${checked}`);
  return checked;
}
