// 导出 ngspice 兼容网表（.cir）：把自研 CircuitFile 翻译成 SPICE 卡片
// 用途：① 让 ngspice / eecircuit-engine 之类的开源引擎复核我们的读数
//      ② 作为「接入第三方仿真器」的桥（详见 02_说明/开源仿真项目调研.md）
import type { CircuitFile, CircuitComponent } from "./types";
import { parseUnitValue } from "./units";
import { parseDeviceParams } from "./nonlinear";
import { parseAcSource } from "./ac";

function spiceName(raw: string, used: Set<string>): string {
  let s = raw.replace(/[^A-Za-z0-9_]/g, "_");
  if (!/^[A-Za-z_]/.test(s)) s = `N${s}`;
  let name = s;
  let i = 2;
  while (used.has(name.toLowerCase())) name = `${s}_${i++}`;
  used.add(name.toLowerCase());
  return name;
}

function num(v: string, id: string, type: string): number {
  let raw = v.trim();
  if (type === "H" || type === "F") raw = raw.replace(/sense\s*=\s*\S+/i, "").trim();
  const n = parseUnitValue(raw);
  if (n === null) throw new Error(`${id} 的数值 "${v}" 无法解析，先修好再导出`);
  return n;
}

export interface SpiceOptions {
  name?: string;
  /** 输出 .tran 卡片（后跟 tstop 秒） */
  tran?: number;
}

export function toSpiceNetlist(circuit: CircuitFile, opts: SpiceOptions = {}): string {
  const used = new Set<string>(["0"]);
  const node = new Map<string, string>();
  const netIds = new Set<string>([circuit.groundNet]);
  for (const n of circuit.nets) netIds.add(n.id);
  for (const c of circuit.components) for (const p of c.pins) netIds.add(p.net);
  for (const id of netIds) {
    if (id === circuit.groundNet) node.set(id, "0");
    else node.set(id, spiceName(id, used));
  }
  const N = (net: string) => node.get(net) ?? spiceName(net, used);

  const lines: string[] = [];
  // 注释只用 ASCII：ngspice 的 raw 解析对非 ASCII 标题不友好（实测会读不出结果）
  lines.push(`* Probe netlist (generated ${new Date().toISOString().slice(0, 19)})`);
  lines.push(`* source=${opts.name ?? "probe"}; ground=0; node names: [^A-Za-z0-9_] -> _, leading digit -> N-prefix`);
  lines.push("");

  const models: string[] = [];
  let modelSeq = 1;
  const cards: string[] = [];

  for (const c of circuit.components) {
    const pins = c.pins.map((p) => N(p.net));
    const id = c.id;
    try {
      switch (c.type) {
        case "R":
          cards.push(`${id} ${pins[0]} ${pins[1]} ${fmtNum(num(c.value, id, c.type), "R")}`);
          break;
        case "C":
          cards.push(`${id} ${pins[0]} ${pins[1]} ${fmtNum(num(c.value, id, c.type), "C")}`);
          break;
        case "L":
          cards.push(`${id} ${pins[0]} ${pins[1]} ${fmtNum(num(c.value, id, c.type), "L")}`);
          break;
        case "V": {
          const ac = parseAcSource(c.value);
          if (ac) {
            // 交流源 → SPICE 独立源 SIN(Voff Vamp Freq Td Theta Phase)，相位单位为度
            cards.push(
              `${id} ${pins[0]} ${pins[1]} SIN(0 ${fmtNum(ac.amp, "V")} ${fmtNum(ac.freq, "Hz")} 0 0 ${fmtNum(ac.phaseDeg, "deg")})`,
            );
          } else {
            cards.push(`${id} ${pins[0]} ${pins[1]} DC ${fmtNum(num(c.value, id, c.type), "V")}`);
          }
          break;
        }
        case "I": {
          // 我们的 I：向 pin1 注入；SPICE I 卡：电流从 N+ 经源流到 N− → 节点对调
          const acI = parseAcSource(c.value);
          if (acI) {
            cards.push(
              `${id} ${pins[1]} ${pins[0]} SIN(0 ${fmtNum(acI.amp, "A")} ${fmtNum(acI.freq, "Hz")} 0 0 ${fmtNum(acI.phaseDeg, "deg")})`,
            );
          } else {
            cards.push(`${id} ${pins[1]} ${pins[0]} DC ${fmtNum(num(c.value, id, c.type), "I")}`);
          }
          break;
        }
        case "E":
          cards.push(`${id} ${pins[0]} ${pins[1]} ${pins[2]} ${pins[3]} ${fmtNum(num(c.value, id, c.type), "E")}`);
          break;
        case "G":
          cards.push(`${id} ${pins[0]} ${pins[1]} ${pins[2]} ${pins[3]} ${fmtNum(num(c.value, id, c.type), "G")}`);
          break;
        case "H": {
          const sense = c.value.match(/sense\s*=\s*([A-Za-z0-9_.]+)/i)?.[1];
          cards.push(`* ${id} 需要控制支路 ${sense ?? "?"}`);
          if (!sense) throw new Error(`${id} 缺少 sense=`);
          cards.push(`${id} ${pins[0]} ${pins[1]} ${sense} ${fmtNum(num(c.value, id, c.type), "H")}`);
          break;
        }
        case "F": {
          const sense = c.value.match(/sense\s*=\s*([A-Za-z0-9_.]+)/i)?.[1];
          if (!sense) throw new Error(`${id} 缺少 sense=`);
          cards.push(`${id} ${pins[0]} ${pins[1]} ${sense} ${fmtNum(num(c.value, id, c.type), "F")}`);
          break;
        }
        case "OPAMP":
          // SPICE 没有理想运放：用 1e6 增益的 VCVS 近似（理想虚地会丢掉输出电流限制）
          cards.push(`* ${id}: ideal op-amp approximated by a 1e6-gain VCVS`);
          cards.push(`${id} ${pins[0]} 0 ${pins[1]} ${pins[2]} 1e6`);
          break;
        case "D": {
          const p = parseDeviceParams("D", c.value);
          if ("error" in p) throw new Error(`${id}：${p.error}`);
          const m = `DM${modelSeq++}`;
          models.push(`.model ${m} D(IS=${p.Is} N=${p.n})`);
          cards.push(`${id} ${pins[0]} ${pins[1]} ${m}`);
          break;
        }
        case "NPN":
        case "PNP": {
          const p = parseDeviceParams(c.type, c.value);
          if ("error" in p) throw new Error(`${id}：${p.error}`);
          const m = `QM${modelSeq++}`;
          models.push(`.model ${m} ${c.type}(IS=${p.Is} BF=${p.beta} BR=${p.br})`);
          // 我们的 pins = [B, C, E]；SPICE Q 卡 = C B E
          cards.push(`${id} ${pins[1]} ${pins[0]} ${pins[2]} ${m}`);
          break;
        }
      }
    } catch (e) {
      cards.push(`* 跳过 ${id}（${c.type}）：${(e as Error).message}`);
    }
  }

  lines.push(...cards);
  if (models.length > 0) {
    lines.push("");
    lines.push("* device models (same params as engine/nonlinear.ts)");
    lines.push(...models);
  }
  lines.push("");
  lines.push("* analysis");
  if (opts.tran) lines.push(`.tran ${opts.tran / 100} ${opts.tran}`);
  lines.push(".op");
  lines.push(".end");
  return lines.join("\n") + "\n";
}

// SPICE 认工程记数法：1k / 4.7u / 1meg（meg 必须小写）
function fmtNum(v: number, kind: string): string {
  if (!Number.isFinite(v)) return "0";
  if (v === 0) return "0";
  const a = Math.abs(v);
  const ex = Math.floor(Math.log10(a));
  if (ex >= -3 && ex < 3) return String(Number(v.toPrecision(6)));
  if (ex >= 3 && ex < 6) return `${Number((v / 1e3).toPrecision(6))}k`;
  if (ex >= 6) return `${Number((v / 1e6).toPrecision(6))}meg`;
  if (ex >= -6) return `${Number((v / 1e-3).toPrecision(6))}m`;
  if (ex >= -9) return `${Number((v / 1e-6).toPrecision(6))}u`;
  if (ex >= -12) return `${Number((v / 1e-9).toPrecision(6))}n`;
  void kind;
  return `${Number((v / 1e-12).toPrecision(6))}p`;
}

/** 供测试/文档引用：把某一份网表按行列出（不带时间戳） */
export function spiceLines(circuit: CircuitFile): string[] {
  return toSpiceNetlist(circuit).split("\n").filter((l) => l.trim() && !l.startsWith("* 电路探针"));
}

export function spiceElementCount(circuit: CircuitFile): number {
  return circuit.components.length;
}

export type { CircuitComponent };
