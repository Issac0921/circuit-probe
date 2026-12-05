// 数据模型 —— 字段名严格按规格定义，不允许修改
// 非线性器件（2026-11 追加，A 组）：D / NPN / PNP，追加字段不改正已有字段
export type ComponentType =
  | "R" | "C" | "L" | "V" | "I" | "E" | "G" | "H" | "F" | "OPAMP"
  | "D" | "NPN" | "PNP";

export interface CircuitComponent {
  id: string;            // 元件标号，如 "R1"
  type: ComponentType;
  value: string;         // 原样字符串，如 "10k" / "4.7uF" / "12V" / "gain=2" / "Is=1e-14 n=1"
  pins: Array<{ net: string; xy: [number, number] }>; // pin1 为"正"端
  bbox: [number, number, number, number];             // 原图归一化坐标 0..1
  confidence: number;    // 0..1
  source: "vlm" | "user";
}

export interface CircuitNet {
  id: string;
  name?: string;
  junctions: Array<[number, number]>;
}

export interface UncertainItem {
  target: string;
  reason: string;
}

// 手动排版（拖拽搭电路）时每个元件的落点；不影响求解，只影响画法
export interface ComponentPlacement {
  x: number;
  y: number;
  rot?: 0 | 90 | 180 | 270;
}

// ---------- 手绘接线（v6 追加，不改正已有字段） ----------
// 用户在画布上「按住端口 → 拖出一笔」时，把鼠标轨迹整条存下来，
// 手绘模式下按原样重画（所以看起来会歪、会丑）；点「优化图形」后
// 由标准电路图模块重排，这些轨迹只作为「连线存在过」的证据保留。
export interface PinRef {
  id: string;
  idx: number;
}

export interface HandWire {
  id: string;
  /** 起点端口 */
  a: PinRef;
  /** 终点端口；null 表示这一笔落在另一根导线上（T 形接入） */
  b: PinRef | null;
  /** 世界坐标折线，pts[0] / pts[last] 是画线当时的两个锚点 */
  pts: Array<{ x: number; y: number }>;
}

export interface CircuitFile {
  version: 1;
  components: CircuitComponent[];
  nets: CircuitNet[];
  groundNet: string;     // 恰好一个
  uncertain: UncertainItem[];
  notes?: string;
  layout?: Record<string, ComponentPlacement>; // 追加字段：手动排版位置
  sketchWires?: HandWire[];                    // 追加字段：手绘导线轨迹
}

// 受控源引脚约定（写死）：
//  E / G（压控）：pins = [out+, out-, ctrl+, ctrl-]
//  H / F（流控）：pins = [out+, out-]，控制电流在 value 中注明，如 "gain=2 sense=V1"
//  OPAMP（理想运放，nullor）：pins = [out, in+, in-]
//  D（二极管）：pins = [A, K]，pin1 阳极、pin2 阴极，电流 A→K 为正
//  NPN / PNP（三极管）：pins = [B, C, E]，电流以流入器件为正
export const TYPE_LABEL: Record<ComponentType, string> = {
  R: "电阻",
  C: "电容",
  L: "电感",
  V: "电压源",
  I: "电流源",
  E: "VCVS",
  G: "VCCS",
  H: "CCVS",
  F: "CCCS",
  OPAMP: "理想运放",
  D: "二极管",
  NPN: "NPN 三极管",
  PNP: "PNP 三极管",
};

// 按类型固定引脚数（UI/校验/建表三处共用，避免各写一份）
export function pinCountOf(type: ComponentType): number {
  if (type === "E" || type === "G") return 4;
  if (type === "OPAMP") return 3;
  if (type === "NPN" || type === "PNP") return 3;
  return 2;
}

// 器件默认参数（写入 value 时用；用户可改）
export function defaultDeviceValue(type: ComponentType): string {
  if (type === "D") return "Is=1e-14 n=1";
  if (type === "NPN" || type === "PNP") return "Is=1e-14 beta=100";
  return "";
}

export function emptyComponent(id: string, type: ComponentType): CircuitComponent {
  const pinCount = pinCountOf(type);
  return {
    id,
    type,
    value: type === "R" ? "1k" : type === "V" ? "5V" : type === "I" ? "1m"
      : type === "C" ? "1u" : type === "L" ? "1m"
      : type === "D" || type === "NPN" || type === "PNP" ? defaultDeviceValue(type)
      : "1",
    pins: Array.from({ length: pinCount }, () => ({ net: "0", xy: [0, 0] as [number, number] })),
    bbox: [0, 0, 0, 0],
    confidence: 1,
    source: "user",
  };
}
