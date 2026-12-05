// 读数层：由「节点电压 + 支路电流」算出元件读数、器件工作点、KCL 残差。
// 本文件不做任何求解——唯一的仿真内核是接入的 CircuitJS1（见 falstad.ts）。
// 自研 MNA 求解器已按要求移除。
import { parseUnitValue } from "./units";
import { isAcSource, parseAcSource } from "./ac";
import type { CircuitFile, CircuitComponent } from "./types";
import {
  bjtEval,
  bjtRegion,
  diodeEval,
  diodeRegion,
  isNonlinear,
  parseDeviceParams,
  type DeviceKind,
  type DeviceParams,
} from "./nonlinear";

export interface ElemReading {
  v: number; // v(pin1) - v(pin2)；三极管取 Vce
  i: number; // 电流，pin1→pin2 为正；三极管取 Ic（流入器件）
  p: number; // 吸收功率（负值 = 发出）；三极管为 Vce·Ic + Vbe·Ib
}
export interface KclRow {
  net: string;
  name: string;
  residual: number; // 该节点 ΣI（应 ≈ 0）
}
// 非线性器件工作点（右栏“器件工作点” + 探针卡用）
export interface DeviceReading {
  kind: DeviceKind;
  region: string;
  rows: Array<[string, string]>;
  nums: Record<string, number>;
  note?: string;
}
export interface DcOk {
  ok: true;
  nodeV: Map<string, number>;
  elem: Map<string, ElemReading>;
  devices: Map<string, DeviceReading>;
  kcl: KclRow[];
  iterations: number; // 牛顿迭代次数（线性电路为 0）
  timeMs: number;
  engine: "circuitjs"; // 实际出结果的内核（只保留接入的 CircuitJS1）
}
export interface SolveErr {
  ok: false;
  kind: "parse" | "singular" | "config" | "converge";
  message: string;
  targets: string[]; // 可点回的元件 id / 节点 id
}
export type SolveOutcome = DcOk | SolveErr;

export interface Parsed {
  comp: CircuitComponent;
  num: number;
  sense?: string;
  params?: DeviceParams;
}

// ---------- 数值解析 ----------
export function parseComponents(circuit: CircuitFile): Parsed[] | SolveErr {
  const out: Parsed[] = [];
  for (const c of circuit.components) {
    if (isNonlinear(c.type)) {
      const params = parseDeviceParams(c.type, c.value);
      if ("error" in params) {
        return { ok: false, kind: "parse", message: `${c.id}：${params.error}`, targets: [c.id] };
      }
      if (c.pins.length !== (c.type === "D" ? 2 : 3)) {
        return {
          ok: false, kind: "parse",
          message: `${c.id}（${c.type}）需要 ${c.type === "D" ? 2 : 3} 个引脚，当前有 ${c.pins.length} 个`,
          targets: [c.id],
        };
      }
      out.push({ comp: c, num: params.Is, params });
      continue;
    }
    let raw = c.value.trim();
    let sense: string | undefined;
    if (c.type === "H" || c.type === "F") {
      const sm = raw.match(/sense\s*=\s*([A-Za-z0-9_.]+)/i);
      if (sm) {
        sense = sm[1];
        raw = raw.replace(sm[0], "").replace(/\s{2,}/g, " ").trim();
      }
      if (!sense) {
        return {
          ok: false, kind: "parse",
          message: `${c.id}（流控源）需在数值中注明控制支路，例如 "gain=2 sense=V1"`,
          targets: [c.id],
        };
      }
    }
    // 交流源（AC 10V 1kHz 0°）：直流工作点里电压源短路、电流源开路，故取 0；
    // 真正的交流稳态由 ac.ts 的相量法负责（simulate() 会优先走那条路）
    const acParsed = (c.type === "V" || c.type === "I") && isAcSource(raw) ? parseAcSource(raw) : null;
    const num = acParsed ? 0 : parseUnitValue(raw);
    if (num === null || !Number.isFinite(num)) {
      return {
        ok: false, kind: "parse",
        message: `无法解析 ${c.id} 的数值 "${c.value}"（支持 10k / 4.7u / 1meg / 1m 等写法）`,
        targets: [c.id],
      };
    }
    if (c.type === "R" && num === 0) {
      return { ok: false, kind: "parse", message: `${c.id} 电阻不能为 0`, targets: [c.id] };
    }
    if ((c.type === "C" || c.type === "L") && num === 0) {
      return { ok: false, kind: "parse", message: `${c.id} 不能为 0`, targets: [c.id] };
    }
    out.push({ comp: c, num, sense });
  }
  return out;
}

export function collectNets(circuit: CircuitFile): string[] {
  const set = new Set<string>();
  for (const n of circuit.nets) set.add(n.id);
  for (const c of circuit.components) for (const p of c.pins) set.add(p.net);
  if (circuit.groundNet) set.add(circuit.groundNet);
  return [...set];
}

/**
 * 由「节点电压 + 支路电流」算出元件读数、器件工作点、KCL 残差。
 * 与 CircuitJS1 适配层共用这一份，保证读数口径一致：
 * R/C/I/D/Q 的电流按器件模型从电压重算，V/L/运放这类「电压由约束决定」的元件
 * 用求解器给出的支路电流（branchX）。
 */
export function readingsFromNodeV(
  circuit: CircuitFile,
  nodeV: Map<string, number>,
  branchX: Map<string, number> = new Map(),
): { elem: Map<string, ElemReading>; devices: Map<string, DeviceReading>; kcl: KclRow[] } | SolveErr {
  const parsed = parseComponents(circuit);
  if (!Array.isArray(parsed)) return parsed;
  const { elem, devices } = readingsFrom(circuit, parsed, nodeV, branchX);
  const sum = nodeCurrents(parsed, elem, nodeV);
  const netName = (id: string) => circuit.nets.find((n) => n.id === id)?.name ?? id;
  const kcl: KclRow[] = collectNets(circuit).map((id) => ({
    net: id,
    name: netName(id),
    residual: sum.get(id) ?? 0,
  }));
  return { elem, devices, kcl };
}

function readingsFrom(
  _circuit: CircuitFile,
  parsed: Parsed[],
  nodeV: Map<string, number>,
  branchX: Map<string, number>,
): { elem: Map<string, ElemReading>; devices: Map<string, DeviceReading> } {
  const vOf = (net: string) => nodeV.get(net) ?? 0;
  const elem = new Map<string, ElemReading>();
  const devices = new Map<string, DeviceReading>();
  for (const p of parsed) {
    const c = p.comp;
    const num = p.num;
    const v1 = vOf(c.pins[0].net);
    const v2 = vOf(c.pins[1]?.net ?? c.pins[0].net);
    let v = v1 - v2;
    let i = 0;
    let pw: number | undefined;
    switch (c.type) {
      case "R": i = v / num; break;
      case "C": i = 0; break;
      case "L":
        // 直流稳态下电感短路，电流由约束（支路电流）决定
        i = branchX.get(c.id) ?? 0;
        break;
      case "V":
      case "E":
      case "H":
        i = branchX.get(c.id) ?? 0;
        break;
      case "I":
        i = -num; // 源向 pin1 注入 → 经元件 pin1→pin2 为负
        break;
      case "G": {
        const vc = vOf(c.pins[2].net) - vOf(c.pins[3].net);
        i = -num * vc;
        break;
      }
      case "F":
        i = -num * (branchX.get(p.sense!) ?? 0);
        break;
      case "OPAMP":
        i = branchX.get(c.id) ?? 0;
        v = v1; // 输出对地
        break;
      case "D": {
        const dp = p.params!;
        const vd = v1 - v2;
        const { i: id, g } = diodeEval(dp, vd);
        v = vd;
        i = id;
        const region = diodeRegion(dp, vd);
        devices.set(c.id, {
          kind: "D",
          region,
          rows: [
            ["Vd（A→K）", fmtEng(vd, "V")],
            ["Id（A→K）", fmtEng(id, "A")],
            ["gd = dI/dV", fmtEng(g, "S")],
          ],
          nums: { vd, id, g },
          note: region === "过流（检查限流）" ? "电流超过 1 A，实际器件会烧毁：请给二极管串限流电阻。" : undefined,
        });
        break;
      }
      case "NPN":
      case "PNP": {
        const dp = p.params!;
        const s: 1 | -1 = c.type === "PNP" ? -1 : 1;
        const vb = vOf(c.pins[0].net);
        const vc = vOf(c.pins[1].net);
        const ve = vOf(c.pins[2].net);
        const ev = bjtEval(dp, s, vb - ve, vb - vc);
        const vbe = s * (vb - ve);
        const vce = vc - ve;
        const region = bjtRegion(dp, c.type, vb - ve, vb - vc);
        v = vce;
        i = ev.ic;
        pw = vce * ev.ic + vbe * ev.ib;
        const betaDc = ev.ib !== 0 ? ev.ic / ev.ib : 0;
        devices.set(c.id, {
          kind: c.type,
          region,
          rows: [
            ["Vbe", fmtEng(vbe, "V")],
            ["Vce", fmtEng(vce, "V")],
            ["Ic", fmtEng(ev.ic, "A")],
            ["Ib", fmtEng(ev.ib, "A")],
            ["Ie", fmtEng(ev.ie, "A")],
            ["β = Ic/Ib", Number.isFinite(betaDc) ? betaDc.toPrecision(4) : "—"],
            ["gm", fmtEng(ev.gm, "S")],
          ],
          nums: { vbe, vce, ic: ev.ic, ib: ev.ib, ie: ev.ie, beta: betaDc, gm: ev.gm },
          note: region === "过流（检查负载）" ? "集电极电流超过 1 A，实际器件会烧毁：请检查负载电阻。" : undefined,
        });
        break;
      }
    }
    elem.set(c.id, { v, i, p: pw ?? v * i });
  }
  return { elem, devices };
}

// 每个元件对各节点的“流出节点电流”贡献（KCL 残差用）
function nodeCurrents(
  parsed: Parsed[],
  elem: Map<string, ElemReading>,
  nodeV: Map<string, number>,
): Map<string, number> {
  const sum = new Map<string, number>();
  const add = (net: string, i: number) => sum.set(net, (sum.get(net) ?? 0) + i);
  for (const p of parsed) {
    const c = p.comp;
    const rd = elem.get(c.id);
    if (!rd) continue;
    if (c.type === "D") {
      add(c.pins[0].net, rd.i);
      add(c.pins[1].net, -rd.i);
      continue;
    }
    if (c.type === "NPN" || c.type === "PNP") {
      const dp = p.params!;
      const s: 1 | -1 = c.type === "PNP" ? -1 : 1;
      const vb = nodeV.get(c.pins[0].net) ?? 0;
      const vc = nodeV.get(c.pins[1].net) ?? 0;
      const ve = nodeV.get(c.pins[2].net) ?? 0;
      const ev = bjtEval(dp, s, vb - ve, vb - vc);
      add(c.pins[1].net, ev.ic);
      add(c.pins[0].net, ev.ib);
      add(c.pins[2].net, ev.ie);
      continue;
    }
    if (c.type === "OPAMP") {
      add(c.pins[0].net, rd.i); // 输入脚理想不取电流
      continue;
    }
    add(c.pins[0].net, rd.i);
    if (c.pins[1]) add(c.pins[1].net, -rd.i);
  }
  return sum;
}

export function fmt(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(4);
  return Number(v.toPrecision(6)).toString();
}

// 工程记数法（与画布 fmtUnit 同一套前缀，供器件工作点用）
const ENG: Array<[number, string]> = [
  [1e9, "G"], [1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"], [1e-12, "p"],
];
export function fmtEng(v: number, unit: string): string {
  if (!Number.isFinite(v)) return `${v}`;
  const a = Math.abs(v);
  if (a === 0) return `0 ${unit}`;
  if (a < 1e-15 || a >= 1e12) return `${v.toExponential(3)} ${unit}`;
  const s = ENG.find(([f]) => a / f >= 1) ?? ENG[ENG.length - 1];
  return `${Number((v / s[0]).toPrecision(4))} ${s[1]}${unit}`;
}
