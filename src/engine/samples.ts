// 内置样本电路：保证断网、无 API key 也能完整演示
// 每个样本附教材答案，用于"与手算/教材对照"
import type { CircuitFile, CircuitComponent, ComponentType } from "./types";

function comp(
  id: string,
  type: ComponentType,
  value: string,
  nets: string[],
  coords: Array<[number, number]> = [],
): CircuitComponent {
  return {
    id, type, value,
    pins: nets.map((net, i) => ({ net, xy: coords[i] ?? [0, 0] as [number, number] })),
    bbox: [0, 0, 0, 0],
    confidence: 1,
    source: "user",
  };
}

function netsOf(ids: string[], names: Record<string, string> = {}) {
  return ids.map((id) => ({ id, name: names[id], junctions: [] as Array<[number, number]> }));
}

export interface Sample {
  name: string;
  answer: string; // 教材对照（一行）
  circuit: CircuitFile;
}

const G = "0";

export const SAMPLES: Sample[] = [
  {
    name: "样本1 · 电阻分压（12V→6V）",
    answer: "教材对照：U_R2 = 12 × 10k/(10k+10k) = 6.0 V，I = 0.6 mA",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "12V", ["n1", G]),
        comp("R1", "R", "10k", ["n1", "n2"]),
        comp("R2", "R", "10k", ["n2", G]),
      ],
      nets: netsOf([G, "n1", "n2"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
      notes: "基础分压",
    },
  },
  {
    name: "样本2 · 串并联混联",
    answer: "教材对照：R2∥R3 = 1.2k，U_n2 = 12 × 1.2/(1+1.2) ≈ 6.545 V",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "12V", ["n1", G]),
        comp("R1", "R", "1k", ["n1", "n2"]),
        comp("R2", "R", "2k", ["n2", G]),
        comp("R3", "R", "3k", ["n2", G]),
      ],
      nets: netsOf([G, "n1", "n2"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本3 · 不平衡电桥",
    answer: "教材对照：U_a ≈ 6.726 V，U_b ≈ 6.814 V，桥臂不平衡",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "10V", ["nt", G]),
        comp("R1", "R", "1k", ["nt", "na"]),
        comp("R2", "R", "2k", ["na", G]),
        comp("R3", "R", "1k", ["nt", "nb"]),
        comp("R4", "R", "2.2k", ["nb", G]),
        comp("R5", "R", "1k", ["na", "nb"]),
      ],
      nets: netsOf([G, "nt", "na", "nb"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本4 · 反相比例放大器（gain=−2）",
    answer: "教材对照：U_o = −(R2/R1)·U_i = −(20k/10k)×1 = −2.0 V",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "1V", ["ns", G]),
        comp("R1", "R", "10k", ["ns", "nin"]),
        comp("R2", "R", "20k", ["nout", "nin"]),
        comp("U1", "OPAMP", "1", ["nout", G, "nin"]),
      ],
      nets: netsOf([G, "ns", "nin", "nout"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本5 · RC 充电（τ=1ms）",
    answer: "教材对照：u_C(τ) = 1×(1−e⁻¹) ≈ 0.632 V，τ = R·C = 1 ms",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "1V", ["n1", G]),
        comp("R1", "R", "1k", ["n1", "n2"]),
        comp("C1", "C", "1u", ["n2", G]),
      ],
      nets: netsOf([G, "n1", "n2"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本6 · 电流源并联分流",
    answer: "教材对照：U_n1 = 10m × (1k∥2k) ≈ 6.667 V，I_R1 ≈ 6.667 mA，I_R2 ≈ 3.333 mA",
    circuit: {
      version: 1,
      components: [
        comp("I1", "I", "10m", ["n1", G]),
        comp("R1", "R", "1k", ["n1", G]),
        comp("R2", "R", "2k", ["n1", G]),
      ],
      nets: netsOf([G, "n1"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本7 · 二极管整流（半波·直流输入）",
    answer:
      "教材对照：D 导通时 U_D ≈ 0.70 V（Is=1e-14, n=1），U_R = 6 − 0.70 ≈ 5.30 V，I ≈ 5.30 mA；" +
      "把 D 反接则只剩 −Is 级反向电流（不导通）。",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "6V", ["n1", G]),
        comp("D1", "D", "Is=1e-14 n=1", ["n1", "n2"]),
        comp("R1", "R", "1k", ["n2", G]),
      ],
      nets: netsOf([G, "n1", "n2"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本8 · LED 限流（n=2）",
    answer:
      "教材对照：LED 压降 U_D ≈ 2.16 V（Is=1e-20, n=2），I = (5 − 2.16)/220 ≈ 12.9 mA，" +
      "限流电阻上耗散 P ≈ 0.037 W。",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "5V", ["n1", G]),
        comp("R1", "R", "220", ["n1", "n2"]),
        comp("D1", "D", "Is=1e-20 n=2", ["n2", G]),
      ],
      nets: netsOf([G, "n1", "n2"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本9 · NPN 共射放大（静态工作点）",
    answer:
      "教材对照：I_B = (12 − 0.68)/470k ≈ 24 µA，I_C = β·I_B ≈ 2.41 mA，U_CE = 12 − I_C·3.9k ≈ 2.60 V → 放大区。",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "12V", ["ncc", G]),
        comp("Rb", "R", "470k", ["ncc", "nb"]),
        comp("Rc", "R", "3.9k", ["ncc", "nc"]),
        comp("Q1", "NPN", "Is=1e-14 beta=100", ["nb", "nc", G]),
      ],
      nets: netsOf([G, "ncc", "nb", "nc"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本10 · NPN 开关（深度饱和）",
    answer:
      "教材对照：I_B ≈ (5 − 0.70)/10k = 0.43 mA，I_C(sat) ≈ 5/1k = 5 mA（实测 4.93 mA），" +
      "U_CE ≈ 0.07 V → 饱和区，相当于开关闭合。",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "5V", ["ncc", G]),
        comp("Rb", "R", "10k", ["ncc", "nb"]),
        comp("Rc", "R", "1k", ["ncc", "nc"]),
        comp("Q1", "NPN", "Is=1e-14 beta=100", ["nb", "nc", G]),
      ],
      nets: netsOf([G, "ncc", "nb", "nc"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本11 · 二极管双向限幅",
    answer:
      "教材对照：输入 5 V 经 1k 送入，D1 导通把 U_o 钳在 3 V + 0.66 V ≈ 3.66 V（电流 1.34 mA），" +
      "D2 反偏截止；输入变负时改由 D2 钳在约 −0.66 V。",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "5V", ["n1", G]),
        comp("V2", "V", "3V", ["n3", G]),
        comp("R1", "R", "1k", ["n1", "n2"]),
        comp("D1", "D", "Is=1e-14 n=1", ["n2", "n3"]),
        comp("D2", "D", "Is=1e-14 n=1", [G, "n2"]),
      ],
      nets: netsOf([G, "n1", "n2", "n3"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本12 · RL 一阶（τ=L/R）",
    answer: "教材对照：i_L(∞) = 5/1k = 5 mA，τ = L/R = 10m/1k = 10 µs，i_L(t) = 5mA×(1−e^(−t/τ))",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "5V", ["n1", G]),
        comp("R1", "R", "1k", ["n1", "n2"]),
        comp("L1", "L", "10m", ["n2", G]),
      ],
      nets: netsOf([G, "n1", "n2"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本13 · RLC 串联（欠阻尼，τ=2L/R）",
    answer:
      "教材对照：ω₀ = 1/√(LC) = 10 krad/s，ζ = (R/2)·√(C/L) = 0.5（欠阻尼），τ = 2L/R = 0.2 ms",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "10V", ["n1", G]),
        comp("R1", "R", "100", ["n1", "n2"]),
        comp("L1", "L", "10m", ["n2", "n3"]),
        comp("C1", "C", "1u", ["n3", G]),
      ],
      nets: netsOf([G, "n1", "n2", "n3"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本14 · RLC 并联（τ=2RC）",
    answer:
      "教材对照：ω₀ = 1/√(LC) ≈ 10 krad/s，ζ = (1/2R)·√(L/C) = 0.5（欠阻尼），τ = 2·R_eq·C = 0.4 ms",
    circuit: {
      version: 1,
      components: [
        comp("I1", "I", "10m", ["n1", G]),
        comp("R1", "R", "200", ["n1", G]),
        comp("L1", "L", "10m", ["n1", G]),
        comp("C1", "C", "1u", ["n1", G]),
      ],
      nets: netsOf([G, "n1"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本15 · 交流 RC 低通（fc≈1.59 kHz）",
    answer:
      "教材对照（§14.7 一阶低通）：fc = 1/(2πRC) = 1.59 kHz；1 kHz 时 |Vo| = 10/√(1+(ωRC)²) = 8.47 V，φ = −32.1°",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "AC 10V 1kHz 0°", ["in", G]),
        comp("R1", "R", "1k", ["in", "out"]),
        comp("C1", "C", "100n", ["out", G]),
      ],
      nets: netsOf([G, "in", "out"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本16 · 交流 RC 高通（fc≈1.59 kHz）",
    answer:
      "教材对照（§14.7 一阶高通）：fc = 1/(2πRC) = 1.59 kHz；1 kHz 时 |Vo| = 5.32 V，φ = +57.9°（输出超前输入）",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "AC 10V 1kHz 0°", ["in", G]),
        comp("C1", "C", "100n", ["in", "out"]),
        comp("R1", "R", "1k", ["out", G]),
      ],
      nets: netsOf([G, "in", "out"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本17 · 交流 RL 阻抗（|Z|=5 Ω）",
    answer:
      "教材对照（§9.5）：XL = ωL = 4 Ω，|Z| = 5 Ω，I = 10/5 = 2 A，φ = −53.1°（电流滞后电压）",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "AC 10V 1kHz 0°", ["in", G]),
        comp("R1", "R", "3", ["in", "n1"]),
        comp("L1", "L", "636.62u", ["n1", G]),
      ],
      nets: netsOf([G, "in", "n1"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本18 · RLC 串联谐振（f₀≈1.59 kHz, Q=10）",
    answer:
      "教材对照（§14.5）：f₀ = 1/(2π√(LC)) = 1.59 kHz，Q = ω₀L/R = 10，谐振时 Z = R，I = 1 A 且与源同相",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "AC 10V 1591.55Hz 0°", ["in", G]),
        comp("R1", "R", "10", ["in", "n1"]),
        comp("L1", "L", "10m", ["n1", "n2"]),
        comp("C1", "C", "1u", ["n2", G]),
      ],
      nets: netsOf([G, "in", "n1", "n2"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
  {
    name: "样本19 · 交流功率与功率因数（pf=0.6）",
    answer:
      "教材对照（§11.6）：XL = 8 Ω，|Z| = 10 Ω，I = 1 A（峰值）；P = 3 W、Q = 4 var、S = 5 VA、pf = cos53.1° = 0.6（滞后）",
    circuit: {
      version: 1,
      components: [
        comp("V1", "V", "AC 10V 1kHz 0°", ["in", G]),
        comp("R1", "R", "6", ["in", "n1"]),
        comp("L1", "L", "1.2732m", ["n1", G]),
      ],
      nets: netsOf([G, "in", "n1"], { [G]: "地" }),
      groundNet: G,
      uncertain: [],
    },
  },
];
