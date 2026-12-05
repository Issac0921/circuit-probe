// 非线性器件模型（二极管 / NPN / PNP）——纯函数，无网络、无随机、无静默 NaN
// 用法：solver 在每次牛顿迭代里用本模块给出的工作点电流与小信号电导盖章。
//
// 器件约定（写死，UI 与网表共用）：
//   D          pins = [A, K]        pin1 阳极、pin2 阴极；I 以 A→K 为正
//   NPN / PNP  pins = [B, C, E]     基极、集电极、发射极；电流以“流入器件”为正
//
// 模型：
//   二极管     I = Is·(exp(v/(n·Vt)) − 1)，Vt = kT/q ≈ 25.852 mV（300 K）
//   三极管     Ebers-Moll（传输形式）：
//              Icc = Is·(exp(vbe/Vt) − exp(vbc/Vt))
//              Ic  = Icc − Is/br·(exp(vbc/Vt) − 1)
//              Ib  = Is/βf·(exp(vbe/Vt) − 1) + Is/br·(exp(vbc/Vt) − 1)
//              Ie  = −(Ic + Ib)
//              PNP 用 veb / vcb 代入同一组方程，三端电流取反（镜像对称）
//   已知限制  不含基区宽度调制（Early）、结电容、击穿；直流工作点与开关/放大区判定足够
import { parseUnitValue } from "./units";

export const VT = 0.025865; // 热电压 kT/q @300.15K（SPICE TNOM=27 ℃，与 ngspice / CircuitJS1 同值）

export interface DeviceParams {
  Is: number;
  n: number;   // 发射系数（二极管 n，三极管 nF=nR=n）
  beta: number; // βf（三极管，二极管不用）
  br: number;   // βr（三极管，默认 1）
  defaults: boolean; // 是否用了默认参数（校验提示用）
}

export type DeviceKind = "D" | "NPN" | "PNP";

export function isNonlinear(t: string): t is DeviceKind {
  return t === "D" || t === "NPN" || t === "PNP";
}

const KEYS = new Set(["is", "i0", "n", "nf", "nr", "beta", "bf", "hfe", "br"]);

// "Is=1e-14 n=1" / "beta=100" / 空 → 默认参数；其他写法一律报错，不猜
export function parseDeviceParams(
  kind: DeviceKind,
  value: string,
): DeviceParams | { error: string } {
  const p: DeviceParams = {
    Is: 1e-14,
    n: 1,
    beta: 100,
    br: 1,
    defaults: true,
  };
  const s = value.trim();
  if (s === "") return p;

  const tokens = s.split(/[\s,;]+/).filter(Boolean);
  let seen = 0;
  for (const tok of tokens) {
    const m = tok.match(/^([A-Za-z]+)\s*=\s*(\S+)$/);
    if (!m) {
      return {
        error: `${kind} 参数 "${tok}" 写法不对：用 key=value，如 Is=1e-14 n=1${kind === "D" ? "" : " beta=100"}`,
      };
    }
    const key = m[1].toLowerCase();
    if (!KEYS.has(key)) {
      return { error: `${kind} 不认识参数 "${m[1]}"（支持 Is / n / beta / br）` };
    }
    const num = parseUnitValue(m[2]);
    if (num === null || !Number.isFinite(num)) {
      return { error: `${kind} 参数 ${m[1]} 的值 "${m[2]}" 无法解析` };
    }
    switch (key) {
      case "is":
      case "i0":
        if (num <= 1e-30 || num > 1e-2) return { error: `${kind} 的 Is=${m[2]} 超出合理范围（1e-30 … 1e-2）` };
        p.Is = num;
        break;
      case "n":
      case "nf":
      case "nr":
        if (num < 0.5 || num > 4) return { error: `${kind} 的 n=${m[2]} 超出合理范围（0.5 … 4）` };
        p.n = num;
        break;
      case "beta":
      case "bf":
      case "hfe":
        if (kind === "D") return { error: "二极管没有 beta 参数" };
        if (num < 1 || num > 1e5) return { error: `${kind} 的 beta=${m[2]} 超出合理范围（1 … 1e5）` };
        p.beta = num;
        break;
      case "br":
        if (kind === "D") return { error: "二极管没有 br 参数" };
        if (num < 0.1 || num > 100) return { error: `${kind} 的 br=${m[2]} 超出合理范围（0.1 … 100）` };
        p.br = num;
        break;
    }
    seen++;
  }
  if (seen === 0) return { error: `${kind} 的参数 "${s}" 没有可识别的 key=value` };
  p.defaults = false;
  return p;
}

// 指数函数防溢出：x > 80 后改用切线（一阶连续、单调），保证 NR 不会出 Infinity/NaN
const XMAX = 80;
function expClamped(x: number): { e: number; linear: number } {
  if (x > XMAX) {
    const e = Math.exp(XMAX);
    return { e, linear: e * (1 + (x - XMAX)) };
  }
  return { e: Math.exp(x), linear: Math.exp(x) };
}

export interface DiodeEval {
  i: number; // A→K
  g: number; // dI/dv
}

export function diodeEval(p: DeviceParams, vd: number): DiodeEval {
  const vt = p.n * VT;
  const x = vd / vt;
  const { e, linear } = expClamped(x);
  const g = (p.Is * e) / vt;
  if (x > XMAX) return { i: p.Is * (linear - 1), g };
  return { i: p.Is * (e - 1), g };
}

export interface BjtEval {
  ic: number;
  ib: number;
  ie: number;
  // 线性化后的 3×3 电导矩阵，行 = [C,B,E]，列 = [Vc,Vb,Ve]（单位 S）
  G: number[];
  gm: number;   // 跨导 dIc/dVbe
  gpi: number;  // 输入电导 dIb/dVbe
  vbe: number;  // 已带符号：NPN 为 Vb−Ve，PNP 为 Ve−Vb
  vbc: number;  // 已带符号
}

export function bjtEval(p: DeviceParams, s: 1 | -1, vbeRaw: number, vbcRaw: number): BjtEval {
  const vt = p.n * VT;
  const vbe = s * vbeRaw;
  const vbc = s * vbcRaw;
  const ef = expClamped(vbe / vt).linear;
  const er = expClamped(vbc / vt).linear;

  const icn = p.Is * (ef - er) - (p.Is / p.br) * (er - 1);
  const ibn = (p.Is / p.beta) * (ef - 1) + (p.Is / p.br) * (er - 1);

  // 小信号电导（对结电压求导）
  const gmf = (p.Is * ef) / vt;                    // dIc/dvbe
  const gmr = (p.Is * er) / vt * (1 + 1 / p.br);   // −dIc/dvbc
  const gpi = (p.Is * ef) / (p.beta * vt);         // dIb/dvbe
  const gmu = (p.Is * er) / (p.br * vt);           // dIb/dvbc

  const ic = s * icn;
  const ib = s * ibn;
  const ie = -(ic + ib);

  // 行 C: Vc +gmr, Vb gmf−gmr, Ve −gmf
  // 行 B: Vc −gmu, Vb gpi+gmu, Ve −gpi
  // 行 E: 行 C、B 取反
  const G = [
    gmr, gmf - gmr, -gmf,
    -gmu, gpi + gmu, -gpi,
    -(gmr - gmu), -(gmf - gmr + gpi + gmu), gmf + gpi,
  ];

  return { ic, ib, ie, G, gm: gmf, gpi, vbe, vbc };
}

// 结电压限幅（SPICE pnjlim 的简化版）：一步最多让结电压走 2Vt 的对数量，
// 防止指数在 NR 第一步就爆掉；返回用于下一次盖章的结电压。
export function limitJunction(vNew: number, vOld: number, vt = VT): number {
  const vcrit = vt * Math.log(vt / (Math.SQRT2 * 1e-14));
  if (vNew > vcrit && Math.abs(vNew - vOld) > 2 * vt) {
    if (vOld > 0) {
      const arg = 1 + (vNew - vOld) / vt;
      return arg > 0 ? vOld + vt * Math.log(arg) : vcrit;
    }
    return vt * Math.log(vNew / vt);
  }
  return vNew;
}

export type DiodeRegion = "正向导通" | "截止（反偏）" | "过流（检查限流）";
export function diodeRegion(p: DeviceParams, vd: number): DiodeRegion {
  const { i } = diodeEval(p, vd);
  if (i > 1) return "过流（检查限流）";
  return i > 1e-9 ? "正向导通" : "截止（反偏）";
}

export type BjtRegion = "放大区" | "饱和区" | "截止区" | "反向工作区" | "过流（检查负载）";
export function bjtRegion(p: DeviceParams, kind: DeviceKind, vbeRaw: number, vbcRaw: number): BjtRegion {
  const s = kind === "PNP" ? -1 : 1;
  const vbe = s * vbeRaw;
  const vbc = s * vbcRaw;
  const { ic } = bjtEval(p, s as 1 | -1, vbeRaw, vbcRaw);
  if (Math.abs(ic) > 1) return "过流（检查负载）";
  if (vbe < 0.45) return "截止区";
  if (vbc > 0.3) return "饱和区";
  if (vbc < -0.2) return "放大区";
  return "反向工作区";
}
