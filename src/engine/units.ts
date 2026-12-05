// 工程记数法解析与统一 SI 格式化
// 区分 m(毫) 与 M/meg(兆)；解析失败返回 null（不许猜）。
import type { ComponentType } from "./types";

const MULT: Record<string, number> = {
  T: 1e12, G: 1e9, M: 1e6, k: 1e3, K: 1e3,
  m: 1e-3, u: 1e-6, "µ": 1e-6, "μ": 1e-6, n: 1e-9, p: 1e-12, f: 1e-15,
};

const KNOWN_UNITS = new Set([
  "", "v", "a", "f", "h", "s", "hz", "r", "ohm", "ohms", "ω",
]);

export function parseUnitValue(raw: string): number | null {
  let s = raw.trim();
  if (s === "") return null;
  // 允许 "gain=2" 这类键值写法，只取等号右侧
  const kv = s.match(/^[A-Za-z]+\s*=\s*(\S+)$/);
  if (kv) s = kv[1];
  const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/);
  if (!m) return null;
  const num = parseFloat(m[1]);
  let rest = m[2].trim();
  if (rest === "") return num;

  let factor = 1;
  if (/^meg/i.test(rest)) {
    factor = 1e6;
    rest = rest.slice(3);
  } else {
    const ch = rest[0];
    if (Object.prototype.hasOwnProperty.call(MULT, ch)) {
      factor = MULT[ch];
      rest = rest.slice(1);
    } else if (/^[a-zA-ZΩµμ]/.test(ch)) {
      factor = 1; // 纯单位（如 "12V"），不消耗
    } else {
      return null;
    }
  }
  const unit = rest.trim().toLowerCase();
  if (!KNOWN_UNITS.has(unit)) return null;
  return num * factor;
}

// 尝试为无法解析的输入生成建议写法（仅作提示，绝不自动替用户修改）
export function suggestUnitValue(raw: string, type?: ComponentType): string | null {
  const s = raw.trim();
  if (!s) return type === "R" ? "10k" : type === "V" ? "5V" : type === "C" ? "1u" : "1k";
  // 常见中文单位或全角字符替换尝试
  const normalized = s
    .replace(/，/g, ".")
    .replace(/千欧|千Ω/g, "k")
    .replace(/兆欧|兆Ω/g, "meg")
    .replace(/毫欧/g, "m")
    .replace(/欧姆|欧/g, "")
    .replace(/微法/g, "uF")
    .replace(/纳法/g, "nF")
    .replace(/皮法/g, "pF")
    .replace(/毫亨/g, "mH")
    .replace(/微亨/g, "uH")
    .replace(/毫安/g, "mA")
    .replace(/微安/g, "uA")
    .replace(/安培|安/g, "A")
    .replace(/伏特|伏/g, "V")
    .replace(/\s+/g, "");
  if (normalized !== s && parseUnitValue(normalized) !== null) {
    return normalized;
  }
  const numMatch = s.match(/([+-]?(?:\d+\.?\d*|\.\d+))/);
  if (numMatch) {
    const base = numMatch[1];
    if (type === "R") return `${base}k`;
    if (type === "C") return `${base}u`;
    if (type === "L") return `${base}m`;
    if (type === "V") return `${base}V`;
    if (type === "I") return `${base}m`;
    return base;
  }
  return null;
}

export type ParsedCompValue =
  | { ok: true; num: number; sense?: string }
  | { ok: false; message: string; suggestion?: string };

// 统一解析元件 value（engine / validate / canvas 共用，避免多处各写一套）
export function parseComponentValue(type: ComponentType, rawInput: string): ParsedCompValue {
  if (type === "D" || type === "NPN" || type === "PNP") {
    // 非线性器件参数格式由 nonlinear.ts 进一步解析，此处做基本非空检查
    const trimmed = rawInput.trim();
    return { ok: true, num: trimmed ? 1 : 1 };
  }
  let raw = rawInput.trim();
  let sense: string | undefined;
  if (type === "H" || type === "F") {
    const sm = raw.match(/sense\s*=\s*([A-Za-z0-9_.]+)/i);
    if (sm) {
      sense = sm[1];
      raw = raw.replace(sm[0], "").replace(/\s{2,}/g, " ").trim();
    }
    if (!sense) {
      return {
        ok: false,
        message: `流控源需在数值中注明控制支路，例如 "gain=2 sense=V1"`,
        suggestion: `${raw || "gain=2"} sense=V1`,
      };
    }
  }
  const num = parseUnitValue(raw);
  if (num === null || !Number.isFinite(num)) {
    const sug = suggestUnitValue(rawInput, type);
    return {
      ok: false,
      message: `无法解析数值 "${rawInput}"（支持 10k / 4.7u / 1meg / 1m 等写法）`,
      suggestion: sug ?? undefined,
    };
  }
  return { ok: true, num, sense };
}

// ---------- 统一 SI 格式化 ----------
const SI_PREFIX: Array<[number, string]> = [
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
  [1, ""],
  [1e-3, "m"],
  [1e-6, "µ"],
  [1e-9, "n"],
  [1e-12, "p"],
];

export function formatSI(v: number, unit: string, precision = 4): string {
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a === 0) return unit ? `0 ${unit}` : "0";
  if (a < 1e-12) return `${v.toExponential(2)}${unit ? ` ${unit}` : ""}`;
  const s = SI_PREFIX.find(([f]) => a / f >= 0.9999999) ?? SI_PREFIX[SI_PREFIX.length - 1];
  const scaled = Number((v / s[0]).toPrecision(precision));
  return `${scaled}${unit || s[1] ? ` ${s[1]}${unit}` : ""}`;
}

export const UNIT_OF_TYPE: Partial<Record<ComponentType, string>> = {
  R: "Ω",
  C: "F",
  L: "H",
  V: "V",
  I: "A",
};

// 将数值格式化为可编辑的紧凑工程字符串（用于滑块调参写回 value）
export function formatEditableValue(v: number, type: ComponentType): string {
  if (!Number.isFinite(v)) return "1";
  const a = Math.abs(v);
  const unitSuffix = type === "V" ? "V" : type === "I" ? "A" : "";
  if (a === 0) return `0${unitSuffix}`;
  if (type === "E" || type === "G" || type === "H" || type === "F") {
    return `${Number(v.toPrecision(3))}`;
  }
  const editPrefix: Array<[number, string]> = [
    [1e9, "G"],
    [1e6, "meg"],
    [1e3, "k"],
    [1, ""],
    [1e-3, "m"],
    [1e-6, "u"],
    [1e-9, "n"],
    [1e-12, "p"],
  ];
  const s = editPrefix.find(([f]) => a / f >= 0.9999999) ?? editPrefix[editPrefix.length - 1];
  const scaled = Number((v / s[0]).toPrecision(3));
  return `${scaled}${s[1]}${unitSuffix}`;
}
