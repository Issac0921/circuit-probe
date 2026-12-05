/**
 * CircuitJS1（Falstad）求解器适配层 —— 本应用唯一的仿真内核。
 * ---------------------------------------------------------------
 * 把我们的 CircuitFile 翻译成 CircuitJS1（pfalstad/circuitjs1，GPL-2.0）的元件图，
 * 交给它的 SimulationManager 求直流工作点（以及瞬态），再把结果翻译回本应用的结构。
 *
 * 为什么这样做：CircuitJS1 的连接是靠「几何位置 + 导线 + 标签」判定的。我们不做布线，
 * 而是给每个引脚贴一个同名 LabeledNodeElm（它就是一条带标签的导线），同名标签在
 * CircuitJS1 内部自动合并成同一个节点 —— 网表连接不需要任何坐标计算。
 *
 * 直流工作点：电容开路（不建元件）、电感短路（建成导线），其余元件交给 CircuitJS1
 * 的牛顿迭代。这里不走它的「一帧一帧推进时间」，而是直接把它的牛顿内循环抽出来，
 * 反复「线性化 → 解一次矩阵」到收敛，得到纯直流工作点（更快也更准）。
 *
 * 器件参数：CircuitJS1 的默认模型（二极管 Is=1.7e-7/n=2、三极管 Is=1e-13）和我们
 * 书本上的参数不是一套，所以每遇到 D / NPN / PNP 都用我们自己的 Is、n 现造一个
 * 模型（DiodeModel / TransistorModel），保证读数与网表里的 .model 卡一致。
 *
 * 自研 MNA 引擎已按要求删除：本文件不再有任何回退路径。
 */
import { CircuitElm } from "../vendor/cjs/CircuitElm";
import { SimulationManager } from "../vendor/cjs/SimulationManager";
import { ResistorElm } from "../vendor/cjs/ResistorElm";
import { WireElm } from "../vendor/cjs/WireElm";
import { GroundElm } from "../vendor/cjs/GroundElm";
import { LabeledNodeElm } from "../vendor/cjs/LabeledNodeElm";
import { DCVoltageElm } from "../vendor/cjs/DCVoltageElm";
import { CurrentElm } from "../vendor/cjs/CurrentElm";
import { CapacitorElm } from "../vendor/cjs/CapacitorElm";
import { InductorElm } from "../vendor/cjs/InductorElm";
import { DiodeElm } from "../vendor/cjs/DiodeElm";
import { parseAcSource } from "./ac";
import { DiodeModel } from "../vendor/cjs/DiodeModel";
import { NTransistorElm, PTransistorElm } from "../vendor/cjs/TransistorElm";
import { TransistorModel } from "../vendor/cjs/TransistorModel";
import { OpAmpElm } from "../vendor/cjs/OpAmpElm";
import type { CircuitFile, CircuitComponent } from "./types";
import type { DcOk, SolveErr, SolveOutcome } from "./readings";
import { readingsFromNodeV } from "./readings";
import { isNonlinear, parseDeviceParams } from "./nonlinear";
import { parseUnitValue } from "./units";

const off = { getState: () => false };

function makeApp(elmList: any[]): any {
  return {
    elmList,
    postDrawList: [],
    badConnectionList: [],
    railsWithoutGround: false,
    showResistanceInVoltageSources: true,
    dumpMatrix: false,
    dcAnalysisFlag: false,
    simRunning: true,
    minFrameRate: 10,
    adjustTimeStep: false,
    setStopElm: () => {},
    setSimRunning: () => {},
    setIterCount: () => {},
    setCircuit: () => {},
    needAnalyze: () => {},
    getIterCount: () => 1,
    isPrintable: () => false,
    onTimeStep: () => {},
    stop: (s: string) => {
      throw new Error("CircuitJS1 停止：" + s);
    },
    halt: (s: string) => {
      throw new Error("CircuitJS1 中断：" + s);
    },
    menus: {
      showValuesCheckItem: off, powerCheckItem: off, euroResistorCheckItem: off,
      showOhmCheckItem: off, smallGridCheckItem: off, showCurrentCheckItem: off,
      showPowerCheckItem: off,
    },
    ui: { elmList, steps: 0, lastFrameTime: 0 },
    scopeManager: { canDelayWireProcessing: () => false },
    getCircuitAsSubcircuit: () => null,
  };
}

const SP = 300; // 元件间距：保证互不干扰

function setUp(cls: any, x: number, y: number, x2: number, y2: number): any {
  const e: any = new cls(x, y);
  e.x = x; e.y = y; e.x2 = x2; e.y2 = y2;
  e.setPoints();
  return e;
}

function num(x: any, d = 0): number {
  const n = typeof x === "number" ? x : parseUnitValue(String(x ?? ""));
  return n !== null && Number.isFinite(n) ? n : d;
}

// 现造模型：名字带上参数，同一个参数只会注册一次
function diodeModel(Is: number, n: number): DiodeModel {
  const m = new DiodeModel(Is, 0, n, 0, null);
  m.name = `probe-d:${Is}:${n}`;
  return m;
}

function bjtModel(Is: number, n: number): TransistorModel {
  const m = new TransistorModel();
  m.satCur = Is;
  m.emissionCoeffF = n;
  m.emissionCoeffR = n;
  m.betaR = 1;
  m.name = `probe-q:${Is}:${n}`;
  return m;
}

function pinCount(t: string): number {
  switch (t) {
    case "NPN":
    case "PNP":
    case "OPAMP":
      return 3;
    case "E":
    case "G":
      return 4;
    default:
      return 2;
  }
}

// 我们的引脚顺序 → CircuitJS 的 post 顺序
function postMap(type: string): number[] {
  if (type === "OPAMP") return [2, 1, 0]; // 我们 [out, in+, in-] → CircuitJS [in1(-), in2(+), out]
  if (type === "NPN" || type === "PNP") return [0, 1, 2]; // 两边都是 [B, C, E]
  return [0, 1];
}

export interface FalstadBuild {
  elms: any[];
  built: Map<string, { e: any; labels: any[] }>;
  sim: any;
  app: any;
  groundNet: string;
  /** 交流电流源（CircuitJS 的 CurrentElm 没有波形，只能逐帧改写 currentValue） */
  acCurrents: Map<string, { amp: number; freq: number; phaseRad: number; elm: any }>;
}

export interface BuildOptions {
  /** true：把 C / L 建成真正的储能元件（瞬态用）；false：C 开路、L 短路（直流工作点用） */
  includeReactive: boolean;
}

/**
 * 把 CircuitFile 建成 CircuitJS1 元件图（不求解）。
 * 失败时返回 SolveErr（kind="config" 表示适配层不认识该元件）。
 */
export function buildFalstad(circuit: CircuitFile, opts: BuildOptions): FalstadBuild | SolveErr {
  const groundNet = circuit.groundNet ?? circuit.nets[0]?.id;
  if (!groundNet) return { ok: false, kind: "config", message: "电路没有节点", targets: [] };

  // 先建 sim，再建元件：Diode/Transistor 在构造时就把 CircuitElm.sim 存进实例，
  // 顺序反了会把非线性器件的收敛标志写到别的 sim 上（表现为电流发散）。
  const elms: any[] = [];
  const app = makeApp(elms);
  (CircuitElm as any).app = app;
  const sim: any = new SimulationManager(app);
  (CircuitElm as any).sim = sim;

  const built = new Map<string, { e: any; labels: any[] }>();
  const acSources = new Map<string, { amp: number; freq: number; phaseRad: number; elm: any }>();

  // 地：一个 GroundElm + 一个同名标签（标签名 = 地网名）
  const gx = -SP;
  elms.push(setUp(GroundElm, gx, 0, gx, 0));

  for (let k = 0; k < circuit.components.length; k++) {
    const c = circuit.components[k];
    const x = k * SP;
    const w = c.type;
    const posts = pinCount(w);
    const xs = Array.from({ length: posts }, (_, i) => x + i * 40);

    if (w === "C" && !opts.includeReactive) continue; // 直流开路
    if (w === "E" || w === "G" || w === "H" || w === "F") {
      return {
        ok: false,
        kind: "config",
        message: `CircuitJS1 适配层暂未接受控源（${w}）：该支路需改用等效网络或直接给出数值。`,
        targets: [c.id],
      };
    }

    let e: any = null;
    if (w === "R") {
      e = setUp(ResistorElm, xs[0], 0, xs[1], 0);
      e.setResistance(Math.max(1e-6, num(c.value, 1000)));
    } else if (w === "L") {
      if (opts.includeReactive) {
        e = setUp(InductorElm, xs[0], 0, xs[1], 0);
        e.seriesResistance = 0; // 理想电感：不要内部节点（单参构造默认是 1Ω，会让 getIndNode2 指向不存在的节点）
        e.setInductance(Math.max(1e-15, num(c.value, 1e-3)));
        e.current = 0;
      } else {
        e = setUp(WireElm, xs[0], 0, xs[1], 0); // 直流短路
      }
    } else if (w === "C") {
      e = setUp(CapacitorElm, xs[0], 0, xs[1], 0);
      e.setCapacitance(Math.max(1e-15, num(c.value, 1e-6)));
      e.voltdiff = 0;
    } else if (w === "V") {
      e = setUp(DCVoltageElm, xs[0], 0, xs[1], 0);
      e.bias = 0;
      const acSrc = parseAcSource(c.value);
      if (acSrc) {
        // 交流源：CircuitJS 的 WF_AC 是 sin(ωt+ψ)，我们对外用 cos(ωt+φ)，故 ψ = φ + 90°
        e.waveform = 1; // VoltageElm.WF_AC
        e.frequency = acSrc.freq;
        e.maxVoltage = -acSrc.amp; // 极性翻转：post0 是「−」端
        e.phaseShift = ((acSrc.phaseDeg + 90) * Math.PI) / 180;
      } else {
        // CircuitJS 的 post0 是「−」端，V(post1) − V(post0) = maxVoltage；我们的 pin1 是「+」
        e.maxVoltage = -num(c.value, 0);
        e.waveform = 0; // WF_DC
      }
    } else if (w === "I") {
      e = setUp(CurrentElm, xs[0], 0, xs[1], 0);
      // CircuitJS 的 CurrentElm 从 post1 流向 post0；我们约定 pin1→pin2 为正
      const acI = parseAcSource(c.value);
      e.currentValue = acI ? -acI.amp * Math.cos((acI.phaseDeg * Math.PI) / 180) : -num(c.value, 0);
      e.current = e.currentValue;
      if (acI) acSources.set(c.id, { elm: e, amp: acI.amp, freq: acI.freq, phaseRad: (acI.phaseDeg * Math.PI) / 180 });
    } else if (isNonlinear(w)) {
      const p = parseDeviceParams(w as any, c.value);
      if ("error" in p) {
        return { ok: false, kind: "parse", message: `${c.id}：${p.error}`, targets: [c.id] };
      }
      if (w === "D") {
        e = setUp(DiodeElm, xs[0], 0, xs[1], 0);
        e.model = diodeModel(p.Is, p.n);
        e.modelName = e.model.name;
        e.setup();
      } else {
        const cls = w === "NPN" ? NTransistorElm : PTransistorElm;
        e = setUp(cls, xs[0], 0, xs[2], 0);
        e.beta = p.beta;
        e.model = bjtModel(p.Is, p.n);
        e.modelName = e.model.name;
        e.setup();
      }
    } else if (w === "OPAMP") {
      e = setUp(OpAmpElm, xs[0], 0, xs[2], 0);
    } else {
      return {
        ok: false,
        kind: "config",
        message: `CircuitJS1 适配层不认识元件类型 ${w}`,
        targets: [c.id],
      };
    }

    elms.push(e);

    // 每个引脚贴一个同名标签节点：同名标签在 CircuitJS1 内部合并成一个节点
    const map = postMap(w);
    const labels: any[] = [];
    for (let p = 0; p < posts && p < c.pins.length; p++) {
      const pt = e.getPost(map[p]) ?? { x: xs[p], y: 0 };
      const lb: any = new LabeledNodeElm(pt.x, pt.y);
      lb.x2 = pt.x; lb.y2 = pt.y;
      lb.setPoints();
      lb.text = "N" + c.pins[p].net;
      labels.push(lb);
      elms.push(lb);
    }
    built.set(c.id, { e, labels });
  }

  // 地标签
  {
    const lb: any = new LabeledNodeElm(gx, 0);
    lb.x2 = gx; lb.y2 = 0;
    lb.setPoints();
    lb.text = "N" + groundNet;
    elms.push(lb);
  }

  return { elms, built, sim, app, groundNet, acCurrents: acSources };
}

export interface FalstadOptions {
  maxIter?: number;
}

function isErr(x: FalstadBuild | SolveErr): x is SolveErr {
  return (x as SolveErr).ok === false;
}

/** 用 CircuitJS1 求直流工作点。 */
export function solveFalstad(circuit: CircuitFile, opts: FalstadOptions = {}): SolveOutcome {
  const t0 = performance.now();
  const b = buildFalstad(circuit, { includeReactive: false });
  if (isErr(b)) return b;
  const { elms, built, sim, groundNet } = b;

  const log: string[] = [];
  (SimulationManager as any).console = (t: string) => log.push(t);

  let iterations = 0;
  let converged = false;
  try {
    sim.analyzeCircuit();
    sim.preStampAndStampCircuit();
    if (!sim.matrices || sim.matrices.length === 0) {
      return { ok: false, kind: "singular", message: "CircuitJS1 没有生成矩阵（电路为空或全部元件都被跳过）", targets: [] };
    }
    // 迭代到「节点电压几乎不再变化」为止。CircuitJS 自己的收敛判据只看结电压变化
    // < 10 mV，停在那儿会让 KCL 残差停在几十 µA 量级；牛顿法在后面几步是平方收敛的，
    // 多迭代几步就能把残差压到 1e-9 以下，读数才和 ngspice 对得上。
    const maxIter = opts.maxIter ?? 500;
    const labels = elms.filter((e2) => e2 instanceof LabeledNodeElm);
    const voltsOf = () => labels.map((e2: any) => (typeof e2.nodes?.[0]?.v === "number" ? e2.nodes[0].v : 0));
    let prev: number[] | null = null;
    for (let it = 0; it < maxIter; it++) {
      iterations = it + 1;
      // 恢复线性部分（上一步的 lu_factor 会就地改写矩阵）
      for (const m of sim.matrices) {
        for (let i = 0; i < m.size; i++) m.rightSide[i] = m.origRightSide[i];
        if (m.nonLinear) {
          for (let i = 0; i < m.size; i++) {
            const row = m.origMatrix[i];
            for (let j = 0; j < m.size; j++) m.matrix[i][j] = row[j];
          }
        }
      }
      sim.converged = true;
      sim.subIterations = it;
      for (const el of sim.elmArr) el.doStep();
      for (const m of sim.matrices) {
        if (m.nonLinear) {
          if (!(SimulationManager as any).lu_factor(m.matrix, m.size, m.permute, m)) {
            return { ok: false, kind: "singular", message: "CircuitJS1 矩阵奇异（检查浮空节点 / 电压源回路）", targets: [] };
          }
        }
        (SimulationManager as any).lu_solve(m.matrix, m.size, m.permute, m.rightSide, m);
        sim.applySolvedRightSide(m);
      }
      const cur = voltsOf();
      let delta = Infinity;
      if (prev !== null && prev.length === cur.length) {
        delta = 0;
        for (let k = 0; k < cur.length; k++) delta = Math.max(delta, Math.abs(cur[k] - prev![k]));
      }
      prev = cur;
      if (sim.converged && delta < 1e-10) {
        converged = true;
        break;
      }
    }
    if (converged) {
      try {
        sim.calcWireCurrents();
      } catch {
        /* 导线（电感）电流拿不到就按 0 处理，不影响节点电压 */
      }
      for (const m of sim.matrices) sim.setNodeVoltages(m, m.nodeVoltages);
    }
  } catch (err: any) {
    return {
      ok: false,
      kind: "converge",
      message: String(err?.message ?? err) + (log.length ? "（" + log.slice(-4).join(" ; ") + "）" : ""),
      targets: [],
    };
  }

  if (!converged) {
    return {
      ok: false,
      kind: "converge",
      message: `CircuitJS1 迭代 ${iterations} 次仍未收敛（常见原因：强正反馈、理想电压源回路、器件参数极端）`,
      targets: [],
    };
  }

  // ---- 把电压/电流翻译回我们的结构 ----
  const nodeV = new Map<string, number>();
  for (const n of circuit.nets) nodeV.set(n.id, 0);
  nodeV.set(groundNet, 0);
  const byLabel = new Map<string, number>();
  for (const e of elms) {
    if (e instanceof LabeledNodeElm) {
      const v = e.nodes?.[0]?.v;
      if (typeof v === "number" && Number.isFinite(v)) byLabel.set(e.text as string, v);
    }
  }
  for (const n of circuit.nets) {
    const v = byLabel.get("N" + n.id);
    if (v !== undefined) nodeV.set(n.id, v);
  }

  // 支路电流（电压源 / 运放 / 电感）由 CircuitJS 给出；其余元件由读数层按模型算
  const branch = new Map<string, number>();
  for (const [id, rec] of built) {
    const { e } = rec;
    const c = circuit.components.find((x) => x.id === id);
    if (!c) continue;
    if (c.type === "V") branch.set(id, -num(e.getCurrentIntoNode?.(0)));
    else if (c.type === "OPAMP") branch.set(id, -num(e.getCurrentIntoNode?.(2)));
    else if (c.type === "L") branch.set(id, -num(e.getCurrentIntoNode?.(0)));
  }

  const rd = readingsFromNodeV(circuit, nodeV, branch);
  if ("ok" in rd) return rd;
  const { elem, devices, kcl } = rd;

  const out: DcOk = {
    ok: true,
    nodeV,
    elem,
    devices,
    kcl,
    iterations,
    timeMs: performance.now() - t0,
    engine: "circuitjs",
  };
  return out;
}

export interface ResistanceOptions {
  /** 求「某元件看到的等效电阻」时排除该元件本身 */
  excludeId?: string;
  /** 需要短路的元件（例如串联 RLC 里把 C 短路） */
  shortIds?: Set<string>;
  /** 需要断开的元件（例如并联 RLC 里把 L 开路） */
  openIds?: Set<string>;
}

/**
 * 用 CircuitJS1 求两个节点之间的等效电阻（戴维南电阻）。
 * 方法：把独立电压源置 0V（短路）、独立电流源置 0A（开路），
 * 移除/短路指定元件，再在两个节点之间注入 1 A 测试电流，测得的电压差就是 R_eq。
 * 全程只经过接入的 CircuitJS1，没有自研求解器。
 */
export function equivalentResistanceViaFalstad(
  circuit: CircuitFile,
  a: string,
  b: string,
  opts: ResistanceOptions = {},
): { ok: true; value: number } | SolveErr {
  if (a === b) return { ok: true, value: 0 };
  const comps: CircuitComponent[] = [];
  for (const c of circuit.components) {
    if (c.id === opts.excludeId) continue;
    if (opts.openIds?.has(c.id)) continue;
    if (opts.shortIds?.has(c.id)) {
      comps.push({
        ...c,
        id: `${c.id}__short`,
        type: "V",
        value: "0V",
        source: "user",
        confidence: 1,
      });
      continue;
    }
    if (c.type === "V") {
      comps.push({ ...c, value: "0V" });
    } else if (c.type === "I") {
      comps.push({ ...c, value: "0" });
    } else {
      comps.push(c);
    }
  }
  const test: CircuitComponent = {
    id: "__probe_itest",
    type: "I",
    value: "1",
    pins: [
      { net: a, xy: [0, 0] },
      { net: b, xy: [0, 0] },
    ],
    bbox: [0, 0, 0, 0],
    confidence: 1,
    source: "user",
  };
  const testCircuit: CircuitFile = { ...circuit, components: [...comps, test] };
  const r = solveFalstad(testCircuit);
  if (!r.ok) return r;
  const va = r.nodeV.get(a) ?? 0;
  const vb = r.nodeV.get(b) ?? 0;
  return { ok: true, value: Math.abs(va - vb) };
}
