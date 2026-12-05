/**
 * 交流（正弦稳态）分析引擎
 * ---------------------------------------------------------------
 * 教材依据（Sadiku, Fundamentals of Electric Circuits, 5e）：
 *   §9.2  正弦量 v(t) = Vm cos(ωt + φ)，ω = 2πf
 *   §9.3  相量 V = Vm∠φ（有效值/峰值按需换算）
 *   §9.5  阻抗 Z_R = R，Z_L = jωL，Z_C = 1/(jωC)；Y = 1/Z
 *   §9.6  频域 KCL/KVL 与直流同形 → 用复数节点法（MNA）直接解
 *   §11.4 有效值 V_rms = Vm/√2
 *   §11.5/11.6 视在功率 S = V_rms·I_rms，复功率 S = V_rms·I_rms* = P + jQ，功率因数 pf = cosθ
 *   §14.2/14.3 传递函数 H(jω) = Vo/Vi，增益 dB = 20log10|H|
 *   §14.7 一阶低通/高通 -3dB 截止频率
 *
 * 为什么这里要自己写复数节点法：CircuitJS1 是时域推进内核，做不了「扫频 + 相位」，
 * 而交流稳态本质是一次复数线性方程求解（没有非线性迭代），可以确定性复现。
 * 含二极管/三极管/受控源/运放的电路需要先做直流工作点线性化，本版明确报错而不是给错数。
 */

import type { CircuitFile, CircuitComponent } from "./types";
import { parseUnitValue } from "./units";

// ───────────────────────── 复数工具 ─────────────────────────

export interface Cx {
  re: number;
  im: number;
}

export const cx = (re: number, im = 0): Cx => ({ re, im });
const cAdd = (a: Cx, b: Cx): Cx => ({ re: a.re + b.re, im: a.im + b.im });
const cSub = (a: Cx, b: Cx): Cx => ({ re: a.re - b.re, im: a.im - b.im });
const cMul = (a: Cx, b: Cx): Cx => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
const cNeg = (a: Cx): Cx => ({ re: -a.re, im: -a.im });
const cConj = (a: Cx): Cx => ({ re: a.re, im: -a.im });
export const cAbs = (a: Cx): number => Math.hypot(a.re, a.im);
export const cArgDeg = (a: Cx): number => (Math.atan2(a.im, a.re) * 180) / Math.PI;

function cDiv(a: Cx, b: Cx): Cx {
  const d = b.re * b.re + b.im * b.im;
  if (d === 0) return { re: NaN, im: NaN };
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
}

/** 由幅值（峰值）与相位（度）构造相量 */
export function polar(mag: number, deg: number): Cx {
  const r = (deg * Math.PI) / 180;
  return { re: mag * Math.cos(r), im: mag * Math.sin(r) };
}

/** 相量 → "5 ∠ -53.1°" 这种人话 */
export function fmtPhasor(z: Cx, unit = ""): string {
  const m = cAbs(z);
  if (m < 1e-15) return `0${unit ? " " + unit : ""}`;
  const a = cArgDeg(z);
  return `${fmtNum(m)}${unit ? " " + unit : ""} ∠ ${fmtNum(a)}°`;
}

function fmtNum(v: number): string {
  const a = Math.abs(v);
  if (a === 0) return "0";
  if (a >= 1e6 || a < 1e-3) {
    const e = Math.round(Math.log10(a));
    return `${(v / Math.pow(10, e)).toFixed(2)}e${e}`;
  }
  const s = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
  return s.replace(/\.?0+$/, "");
}

// ───────────────────────── 源语法 ─────────────────────────
/**
 * 支持的写法（不破坏原有的直流写法）：
 *   "12V"              直流（原样保留）
 *   "AC 10V 60Hz 0°"   交流：峰值 10 V、60 Hz、初相 0°
 *   "AC 10 1k"         省略单位：10（V）、1 kHz、相位默认 0°
 *   "SIN 5 50 90"      与 AC 等价
 *   "AC 2A 400Hz -30"  电流源同理（单位为 A）
 */
export interface AcSource {
  amp: number;      // 峰值（Vm / Im），不是有效值
  freq: number;     // Hz
  phaseDeg: number; // 度
}

export const AC_PREFIX = /^(?:AC|SIN)\b/i;

export function isAcSource(raw: string): boolean {
  return AC_PREFIX.test(raw.trim());
}

function parseAngle(tok: string): number | null {
  const t = tok.trim().toLowerCase();
  if (t.endsWith("rad")) {
    const v = parseUnitValue(t.slice(0, -3));
    return v === null ? null : (v * 180) / Math.PI;
  }
  const cleaned = t.replace(/°|deg$/g, "").replace(/deg$/g, "");
  const v = parseUnitValue(cleaned);
  return v === null ? null : v;
}

/** 解析交流源写法；不是交流写法或解析失败返回 null（由调用方决定怎么报错） */
export function parseAcSource(raw: string): AcSource | null {
  const s = raw.trim();
  const m = s.match(AC_PREFIX);
  if (!m) return null;
  const rest = s.slice(m[0].length).trim();
  if (!rest) return null;
  const toks = rest.split(/[\s,;/]+/).filter(Boolean);
  const amp = parseUnitValue(toks[0] ?? "");
  if (amp === null) return null;
  let freq = 60;
  let phaseDeg = 0;
  if (toks[1]) {
    const f = parseUnitValue(toks[1]);
    if (f === null) return null;
    freq = f;
  }
  if (toks[2]) {
    const ph = parseAngle(toks[2]);
    if (ph === null) return null;
    phaseDeg = ph;
  }
  if (!(freq > 0)) return null;
  return { amp, freq, phaseDeg };
}

/** 反向格式化：让 UI 三个输入框能写回同一套语法（保留 6 位有效数字，不做 1000→1k 的压缩） */
export function formatAcSource(p: AcSource): string {
  const e = (v: number) => String(Number(v.toPrecision(6)));
  return `AC ${e(p.amp)} ${e(p.freq)}Hz ${e(p.phaseDeg)}°`;
}

/** 电路里第一个交流源的频率（没有就返回 null） */
export function acFrequencyOf(circuit: CircuitFile): number | null {
  for (const c of circuit.components) {
    if (c.type !== "V" && c.type !== "I") continue;
    const p = parseAcSource(c.value);
    if (p) return p.freq;
  }
  return null;
}

/** 电路里所有交流源频率（用于提示多频叠加不适用相量法单一频率） */
export function acFrequencies(circuit: CircuitFile): number[] {
  const out: number[] = [];
  for (const c of circuit.components) {
    if (c.type !== "V" && c.type !== "I") continue;
    const p = parseAcSource(c.value);
    if (p && !out.some((f) => Math.abs(f - p.freq) < 1e-9)) out.push(p.freq);
  }
  return out.sort((a, b) => a - b);
}

// ───────────────────────── 求解结果 ─────────────────────────

export interface AcElem {
  /** 元件两端电压相量（峰值，pin1 − pin2） */
  v: Cx;
  /** 元件电流相量（峰值，pin1 → pin2 为正） */
  i: Cx;
  /** 复阻抗 Z（电源没有；R/L/C 有） */
  z?: Cx;
  /** 吸收的复功率 S = ½·V·I* = P + jQ（W / var） */
  p: number;
  q: number;
  /** 元件类型，便于右栏按类型显示 */
  kind: string;
}

export interface AcOk {
  ok: true;
  freq: number;
  omega: number;
  nodeV: Map<string, Cx>;
  elem: Map<string, AcElem>;
  /** 全电路吸收的复功率合计（理想元件下应 ≈ 0） */
  totals: { p: number; q: number };
  /** 各节点 ΣI 的相量残差（模），用于右栏 KCL 校核 */
  kcl: Array<{ net: string; name: string; residual: number }>;
  timeMs: number;
  notes: string[];
}

export interface AcErr {
  ok: false;
  message: string;
  targets: string[];
}

export type AcResult = AcOk | AcErr;

const NONLINEAR = new Set(["D", "NPN", "PNP"]);
const UNSUPPORTED = new Set(["E", "G", "H", "F", "OPAMP"]);

function numOf(raw: string, type: CircuitComponent["type"]): number {
  const v = parseUnitValue(raw);
  if (v !== null) return v;
  // 交流写法：取峰值
  const ac = parseAcSource(raw);
  if (ac && (type === "V" || type === "I")) return ac.amp;
  return NaN;
}

/** 复线性方程组：列主元高斯消元 */
function solveComplex(A: Cx[][], b: Cx[]): Cx[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (cAbs(M[r][col]) > cAbs(M[piv][col])) piv = r;
    }
    if (cAbs(M[piv][col]) < 1e-18) return null;
    if (piv !== col) {
      const t = M[piv];
      M[piv] = M[col];
      M[col] = t;
    }
    const d = M[col][col];
    for (let c2 = col; c2 <= n; c2++) M[col][c2] = cDiv(M[col][c2], d);
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (cAbs(f) < 1e-30) continue;
      for (let c2 = col; c2 <= n; c2++) {
        M[r][c2] = cSub(M[r][c2], cMul(f, M[col][c2]));
      }
    }
  }
  return M.map((row) => row[n]);
}

/**
 * 正弦稳态求解（单一频率）。
 * @param freq 覆盖频率；省略时取电路中第一个交流源的频率，没有交流源则 60 Hz
 */
export function solveAc(circuit: CircuitFile, freq?: number): AcResult {
  const t0 = Date.now();
  const notes: string[] = [];
  const targets: string[] = [];

  for (const c of circuit.components) {
    if (NONLINEAR.has(c.type)) {
      targets.push(c.id);
      return {
        ok: false,
        message: `交流稳态分析不含非线性器件：${c.id}（${c.type}）需要先定直流工作点再做小信号线性化，本版不支持；请改用示波器看瞬态波形`,
        targets,
      };
    }
    if (UNSUPPORTED.has(c.type)) {
      targets.push(c.id);
      return {
        ok: false,
        message: `交流稳态分析暂不支持受控源/运放：${c.id}（${c.type}）`,
        targets,
      };
    }
  }

  const freqs = acFrequencies(circuit);
  const f = freq ?? freqs[0] ?? 60;
  if (!(f > 0)) return { ok: false, message: `频率必须大于 0（当前 ${f}）`, targets: [] };
  if (freq === undefined && freqs.length > 1) {
    notes.push(`电路里有 ${freqs.length} 个不同频率的交流源（${freqs.map((x) => fmtNum(x) + "Hz").join(" / ")}），相量法只对单一频率成立，这里按 ${fmtNum(f)} Hz 计算`);
  }

  const w = 2 * Math.PI * f;
  const ground = circuit.groundNet;
  const nets = circuit.nets.map((n) => n.id).filter((id) => id !== ground);
  const idx = new Map<string, number>();
  nets.forEach((id, i) => idx.set(id, i));

  // 电压源支路电流未知数
  const vSources = circuit.components.filter((c) => c.type === "V");
  const branchIdx = new Map<string, number>();
  vSources.forEach((c, i) => branchIdx.set(c.id, nets.length + i));

  const n = nets.length + vSources.length;
  const A: Cx[][] = Array.from({ length: n }, () => Array.from({ length: n }, () => cx(0)));
  const b: Cx[] = Array.from({ length: n }, () => cx(0));

  const addY = (a: string, bb: string, y: Cx) => {
    const ia = idx.get(a);
    const ib = idx.get(bb);
    if (ia !== undefined) A[ia][ia] = cAdd(A[ia][ia], y);
    if (ib !== undefined) A[ib][ib] = cAdd(A[ib][ib], y);
    if (ia !== undefined && ib !== undefined) {
      A[ia][ib] = cSub(A[ia][ib], y);
      A[ib][ia] = cSub(A[ib][ia], y);
    }
  };
  /** 电流注入：把 i 从 b 抽走、注入 a（即元件内部电流由 b 流向 a） */
  const addI = (a: string, bb: string, i: Cx) => {
    const ia = idx.get(a);
    const ib = idx.get(bb);
    if (ia !== undefined) b[ia] = cAdd(b[ia], i);
    if (ib !== undefined) b[ib] = cSub(b[ib], i);
  };

  const elemModel = new Map<string, { kind: "R" | "C" | "L" | "V" | "I"; z?: Cx; src?: Cx }>();

  for (const c of circuit.components) {
    const p1 = c.pins[0]?.net;
    const p2 = c.pins[1]?.net;
    if (!p1 || !p2) return { ok: false, message: `${c.id} 引脚不全`, targets: [c.id] };

    if (c.type === "R") {
      const r = numOf(c.value, c.type);
      if (!Number.isFinite(r) || r <= 0) return { ok: false, message: `${c.id} 的电阻值无效（${c.value}）`, targets: [c.id] };
      const z = cx(r);
      addY(p1, p2, cDiv(cx(1), z));
      elemModel.set(c.id, { kind: "R", z });
    } else if (c.type === "C") {
      const cap = numOf(c.value, c.type);
      if (!Number.isFinite(cap) || cap < 0) return { ok: false, message: `${c.id} 的电容值无效（${c.value}）`, targets: [c.id] };
      const z = cDiv(cx(1), cx(0, w * cap)); // 1/(jωC) = -j/(ωC)
      addY(p1, p2, cDiv(cx(1), z));
      elemModel.set(c.id, { kind: "C", z });
    } else if (c.type === "L") {
      const l = numOf(c.value, c.type);
      if (!Number.isFinite(l) || l < 0) return { ok: false, message: `${c.id} 的电感值无效（${c.value}）`, targets: [c.id] };
      const z = cx(0, w * l);
      if (cAbs(z) < 1e-15) {
        return { ok: false, message: `${c.id} 在该频率下阻抗为 0（ωL≈0），交流分析无法处理理想短路电感`, targets: [c.id] };
      }
      addY(p1, p2, cDiv(cx(1), z));
      elemModel.set(c.id, { kind: "L", z });
    } else if (c.type === "V") {
      const ac = parseAcSource(c.value);
      const vs = ac ? polar(ac.amp, ac.phaseDeg) : cx(0); // 直流电压源在交流分析里是短路（0 V）
      const k = branchIdx.get(c.id)!;
      const i1 = idx.get(p1);
      const i2 = idx.get(p2);
      if (i1 !== undefined) {
        A[i1][k] = cAdd(A[i1][k], cx(1));
        A[k][i1] = cAdd(A[k][i1], cx(1));
      }
      if (i2 !== undefined) {
        A[i2][k] = cSub(A[i2][k], cx(1));
        A[k][i2] = cSub(A[k][i2], cx(1));
      }
      b[k] = vs;
      elemModel.set(c.id, { kind: "V", src: vs });
    } else if (c.type === "I") {
      const ac = parseAcSource(c.value);
      // 我们约定「pin1 → pin2 为正」，电流源把电流从 pin2 抽出、注入 pin1
      const is = ac ? polar(ac.amp, ac.phaseDeg) : cx(0); // 直流电流源在交流分析里是开路
      addI(p1, p2, is);
      elemModel.set(c.id, { kind: "I", src: is });
    } else {
      return { ok: false, message: `交流分析不认识元件类型 ${c.type}（${c.id}）`, targets: [c.id] };
    }
  }

  const x = solveComplex(A, b);
  if (!x) {
    return {
      ok: false,
      message: "交流方程奇异：常见原因是存在悬空节点、理想电压源并联或纯电容/电感构成的孤立回路，请检查连线",
      targets: [],
    };
  }

  const nodeV = new Map<string, Cx>();
  nodeV.set(ground, cx(0));
  nets.forEach((id, i) => nodeV.set(id, x[i]));

  const elemOut = new Map<string, AcElem>();
  let totP = 0;
  let totQ = 0;
  for (const c of circuit.components) {
    const m = elemModel.get(c.id)!;
    const v1 = nodeV.get(c.pins[0].net) ?? cx(0);
    const v2 = nodeV.get(c.pins[1].net) ?? cx(0);
    const v = cSub(v1, v2);
    let i: Cx;
    if (m.kind === "V") i = x[branchIdx.get(c.id)!];
    else if (m.kind === "I") i = cNeg(m.src ?? cx(0)); // 元件内部电流 pin2→pin1，则 pin1→pin2 为负
    else i = cDiv(v, m.z ?? cx(1));
    // 吸收功率 S = ½ V I*（峰值相量）
    const s = cMul(cMul(cx(0.5), v), cConj(i));
    totP += s.re;
    totQ += s.im;
    elemOut.set(c.id, { v, i, z: m.z, p: s.re, q: s.im, kind: m.kind });
  }

  // 节点 KCL：把每个元件 pin1→pin2 的电流按「离开节点」计入
  const resid = new Map<string, Cx>();
  for (const id of nets) resid.set(id, cx(0));
  resid.set(ground, cx(0));
  for (const c of circuit.components) {
    const e = elemOut.get(c.id);
    if (!e) continue;
    const p1 = c.pins[0].net;
    const p2 = c.pins[1].net;
    if (p1 !== p2) {
      resid.set(p1, cAdd(resid.get(p1) ?? cx(0), e.i));
      resid.set(p2, cSub(resid.get(p2) ?? cx(0), e.i));
    }
  }
  const kcl = circuit.nets.map((n) => ({
    net: n.id,
    name: n.name ?? n.id,
    residual: cAbs(resid.get(n.id) ?? cx(0)),
  }));

  return {
    ok: true,
    freq: f,
    omega: w,
    nodeV,
    elem: elemOut,
    totals: { p: totP, q: totQ },
    kcl,
    timeMs: Date.now() - t0,
    notes,
  };
}

/**
 * 把相量结果折算成界面通用的读数结构（与 SolveOutcome 同形）：
 * 电压/电流取峰值模，功率取有功 P。这样画布标号、探针卡、错题本都不用改。
 */
export function acToOutcome(ac: AcOk): {
  ok: true;
  nodeV: Map<string, number>;
  elem: Map<string, { v: number; i: number; p: number }>;
  devices: Map<string, never>;
  kcl: Array<{ net: string; name: string; residual: number }>;
  iterations: number;
  timeMs: number;
  engine: "circuitjs";
} {
  const nodeV = new Map<string, number>();
  for (const [k, v] of ac.nodeV) nodeV.set(k, cAbs(v));
  const elem = new Map<string, { v: number; i: number; p: number }>();
  for (const [id, e] of ac.elem) elem.set(id, { v: cAbs(e.v), i: cAbs(e.i), p: e.p });
  return {
    ok: true,
    nodeV,
    elem,
    devices: new Map<string, never>(),
    kcl: ac.kcl,
    iterations: 0,
    timeMs: ac.timeMs,
    engine: "circuitjs",
  };
}

/** 电路里是否含交流源（决定 simulate() 走相量法还是直流法） */
export function hasAcSource(circuit: CircuitFile): boolean {
  return circuit.components.some(
    (c) => (c.type === "V" || c.type === "I") && isAcSource(c.value),
  );
}

/** 元件阻抗（Ω），供右栏显示；不是 R/L/C 返回 null */
export function impedanceOf(c: CircuitComponent, freq: number): Cx | null {
  const w = 2 * Math.PI * freq;
  const v = numOf(c.value, c.type);
  if (!Number.isFinite(v)) return null;
  if (c.type === "R") return cx(v);
  if (c.type === "C") return v === 0 ? null : cDiv(cx(0, -1), cx(w * v));
  if (c.type === "L") return cx(0, w * v);
  return null;
}

// ───────────────────────── 扫频（波特图数据） ─────────────────────────

export interface AcPoint {
  freq: number;
  gainDb: number;
  phaseDeg: number;
}

export interface AcSweepOpts {
  inputId: string;
  outputNet: string;
  fStart?: number;
  fStop?: number;
  points?: number;
}

export type AcSweepResult =
  | { ok: true; points: AcPoint[]; fc?: number; fcHigh?: number; message?: string }
  | { ok: false; message: string };

/**
 * 对数扫频：算 H(jω) = Vout / Vin，输出幅频（dB）与相频（度），并找 −3 dB 截止频率。
 * 与教材 §14.2–14.4 一致：增益 dB = 20log10|H|，相位取 H 的辐角。
 */
export function solveAcSweep(circuit: CircuitFile, opts: AcSweepOpts): AcSweepResult {
  const src = circuit.components.find((c) => c.id === opts.inputId);
  if (!src) return { ok: false, message: `找不到输入源 ${opts.inputId}` };
  if (src.type !== "V" && src.type !== "I") {
    return { ok: false, message: `扫频的输入必须是电压源或电流源（${src.id} 是 ${src.type}）` };
  }
  if (!circuit.nets.some((n) => n.id === opts.outputNet)) {
    return { ok: false, message: `输出节点 ${opts.outputNet} 不在电路里` };
  }
  const ac = parseAcSource(src.value);
  const srcAmp = ac ? ac.amp : numOf(src.value, src.type);
  if (!Number.isFinite(srcAmp) || srcAmp === 0) {
    return { ok: false, message: `${src.id} 的幅值为 0，无法作为扫频激励（请写成 AC 10V 1kHz）` };
  }
  const srcPhase = ac ? ac.phaseDeg : 0;

  const fStart = opts.fStart ?? 10;
  const fStop = opts.fStop ?? 1e6;
  const points = Math.max(8, Math.min(600, opts.points ?? 80));
  if (!(fStart > 0) || !(fStop > fStart)) {
    return { ok: false, message: `扫频区间无效：${fStart} → ${fStop} Hz` };
  }

  const out: AcPoint[] = [];
  const messages: string[] = [];
  for (let k = 0; k < points; k++) {
    const f = fStart * Math.pow(fStop / fStart, k / (points - 1));
    const r = solveAc(circuit, f);
    if (!r.ok) return { ok: false, message: r.message };
    const vout = r.nodeV.get(opts.outputNet) ?? cx(0);
    const vin = polar(srcAmp, srcPhase);
    const h = cDiv(vout, vin);
    out.push({
      freq: f,
      gainDb: 20 * Math.log10(Math.max(1e-12, cAbs(h))),
      phaseDeg: cArgDeg(h),
    });
  }

  // −3 dB 截止频率：以通带峰值为基准，找第一次跌破 peak/√2 的位置（对数插值）
  const peak = Math.max(...out.map((p) => p.gainDb));
  const targetDb = peak - 20 * Math.log10(Math.SQRT2);
  const crossings: number[] = [];
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1];
    const b2 = out[i];
    if ((a.gainDb - targetDb) * (b2.gainDb - targetDb) <= 0 && a.gainDb !== b2.gainDb) {
      const t = (targetDb - a.gainDb) / (b2.gainDb - a.gainDb);
      crossings.push(a.freq * Math.pow(b2.freq / a.freq, Math.max(0, Math.min(1, t))));
    }
  }
  const res: { ok: true; points: AcPoint[]; fc?: number; fcHigh?: number; message?: string } = {
    ok: true,
    points: out,
  };
  if (crossings.length > 0) res.fc = crossings[0];
  if (crossings.length > 1) res.fcHigh = crossings[crossings.length - 1];
  if (crossings.length === 0) {
    messages.push("扫频区间内没有 −3 dB 交点（可能是不含储能元件的纯电阻电路，或区间没覆盖到转折频率）");
  }
  if (messages.length > 0) res.message = messages.join("；");
  return res;
}
