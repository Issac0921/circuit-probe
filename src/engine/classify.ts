// 题目类型判定：纯确定性，只看网表拓扑（+ 可选求解结果），不调模型、不猜
// 用途：错题本按“题型”统计被问次数，并给出可读的判定依据
import type { CircuitFile, CircuitComponent } from "./types";
import type { SolveOutcome } from "./readings";
import { isNonlinear } from "./nonlinear";

export interface CircuitType {
  id: string;
  label: string;
  reasons: string[];
  tags: string[];
}

export const TYPE_CATALOG: Array<{ id: string; label: string }> = [
  { id: "resistor-divider", label: "电阻分压" },
  { id: "resistor-network", label: "串并联 / 混联" },
  { id: "bridge", label: "电桥（惠斯通）" },
  { id: "opamp", label: "运放电路" },
  { id: "first-order", label: "一阶 RC / RL 动态电路" },
  { id: "controlled-source", label: "受控源电路" },
  { id: "current-source", label: "电流源 / 诺顿等效" },
  { id: "diode-rectifier", label: "二极管整流 / 单向导电" },
  { id: "diode-clamp", label: "二极管钳位 / 限幅" },
  { id: "bjt-amp", label: "三极管放大（静态工作点）" },
  { id: "bjt-switch", label: "三极管开关 / 饱和" },
  { id: "nonlinear-mixed", label: "非线性混合电路" },
  { id: "empty", label: "空电路" },
];

export function typeLabel(id: string): string {
  return TYPE_CATALOG.find((t) => t.id === id)?.label ?? "未归类";
}

const R = (c: CircuitFile) => c.components.filter((x) => x.type === "R");
const has = (c: CircuitFile, ...t: string[]) => c.components.some((x) => t.includes(x.type));
const of = (c: CircuitFile, ...t: string[]) => c.components.filter((x) => t.includes(x.type));

function netOf(comp: CircuitComponent, i: number): string {
  return comp.pins[i]?.net ?? "";
}

function isBridge(c: CircuitFile): boolean {
  const rs = R(c);
  if (rs.length < 4) return false;
  for (const vs of of(c, "V")) {
    const a = netOf(vs, 0);
    const b = netOf(vs, 1);
    const mids = new Set<string>();
    for (const r of rs) {
      for (const [p, q] of [[netOf(r, 0), netOf(r, 1)], [netOf(r, 1), netOf(r, 0)]]) {
        if ((p === a || p === b) && q !== a && q !== b) mids.add(q);
      }
    }
    const linkCount = (mid: string) =>
      rs.filter((r) => {
        const x = netOf(r, 0);
        const y = netOf(r, 1);
        return (x === mid && (y === a || y === b)) || (y === mid && (x === a || x === b));
      }).length;
    const cross = (m1: string, m2: string) =>
      rs.some((r) => {
        const x = netOf(r, 0);
        const y = netOf(r, 1);
        return (x === m1 && y === m2) || (x === m2 && y === m1);
      });
    const list = [...mids];
    for (const m1 of list) {
      for (const m2 of list) {
        if (m1 === m2) continue;
        if (linkCount(m1) >= 2 && linkCount(m2) >= 2 && cross(m1, m2)) return true;
      }
    }
  }
  return false;
}

// 运放子类：跟随 / 反相 / 同相
function opampKind(c: CircuitFile): { label: string; tag: string; reason: string } {
  const op = of(c, "OPAMP")[0];
  if (!op) return { label: "运放电路", tag: "运放", reason: "含理想运放" };
  const out = netOf(op, 0);
  const inp = netOf(op, 1);
  const inn = netOf(op, 2);
  if (out === inn) {
    return { label: "运放 · 电压跟随器", tag: "跟随器", reason: "输出直接接回反相输入端（v− = v_o）" };
  }
  const fb = R(c).filter(
    (r) => (netOf(r, 0) === out && netOf(r, 1) === inn) || (netOf(r, 1) === out && netOf(r, 0) === inn),
  );
  // 从独立源的任一端点沿电阻走，能不能走到某个输入脚（判断信号从哪一端进）
  const sourceNets = new Set<string>();
  for (const s of of(c, "V", "I")) {
    for (const n of [netOf(s, 0), netOf(s, 1)]) if (n !== c.groundNet) sourceNets.add(n);
  }
  const reach = (target: string): boolean => {
    const seen = new Set<string>(sourceNets);
    const queue = [...sourceNets];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === target) return true;
      for (const r of R(c)) {
        const a = netOf(r, 0);
        const b = netOf(r, 1);
        const next = a === cur ? b : b === cur ? a : null;
        if (next && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return false;
  };
  if (fb.length > 0 && reach(inn)) {
    return { label: "运放 · 反相放大", tag: "反相放大", reason: "输入经电阻进反相端，反馈电阻接在输出与反相端之间" };
  }
  if (fb.length > 0 && reach(inp)) {
    return { label: "运放 · 同相放大", tag: "同相放大", reason: "信号进同相端，反相端由输出分压反馈" };
  }
  return { label: "运放电路", tag: "运放", reason: "含理想运放" };
}

export function classifyCircuit(c: CircuitFile, result?: SolveOutcome): CircuitType {
  const comps = c.components;
  const reasons: string[] = [];
  if (comps.length === 0) {
    return { id: "empty", label: "空电路", reasons: ["还没有元件"], tags: [] };
  }

  const qs = of(c, "NPN", "PNP");
  const ds = of(c, "D");

  // 三极管：结合求解结果区分放大 / 开关
  if (qs.length > 0) {
    const region = result && result.ok ? result.devices.get(qs[0].id)?.region : undefined;
    const rTags = qs.map((q) => (q.type === "PNP" ? "PNP" : "NPN"));
    if (qs.length >= 2) {
      reasons.push(`含 ${qs.length} 只三极管（${qs.map((q) => q.id).join("、")}）`);
      return {
        id: "nonlinear-mixed",
        label: "多管 / 非线性混合电路",
        reasons,
        tags: [...rTags, "多管"],
      };
    }
    if (ds.length > 0) {
      reasons.push(`含三极管 ${qs[0].id} 与二极管 ${ds.map((d) => d.id).join("、")}`);
      return { id: "nonlinear-mixed", label: "非线性混合电路", reasons, tags: [...rTags, "二极管"] };
    }
    if (region === "饱和区") {
      reasons.push(`${qs[0].id} 的 U_CE 很小，集电结正偏 → 饱和区（开关导通）`);
      return { id: "bjt-switch", label: "三极管开关 / 饱和", reasons, tags: rTags };
    }
    if (region) reasons.push(`${qs[0].id} 工作在${region}`);
    const rb = R(c).some((r) => netOf(r, 0) === netOf(qs[0], 0) || netOf(r, 1) === netOf(qs[0], 0));
    reasons.push(rb ? "基极经电阻偏置，集电极接负载电阻" : "基极直接偏置");
    return {
      id: "bjt-amp",
      label: region === "放大区" ? "三极管放大（共射偏置）" : "三极管偏置 / 工作点",
      reasons,
      tags: rTags,
    };
  }

  // 二极管
  if (ds.length > 0) {
    if (ds.length >= 2) {
      reasons.push(`含 ${ds.length} 只二极管（${ds.map((d) => d.id).join("、")}），用于双向钳位/限幅`);
      return { id: "diode-clamp", label: "二极管钳位 / 限幅", reasons, tags: ["二极管", "限幅"] };
    }
    const d = ds[0];
    // 串联（整流/单向导电）：一端直接挂独立源轨、另一端接负载电阻；两端都在源轨上则是钳位
    const srcNets = new Set<string>();
    for (const s of of(c, "V", "I")) {
      for (const n of [netOf(s, 0), netOf(s, 1)]) if (n !== c.groundNet) srcNets.add(n);
    }
    const a0 = netOf(d, 0);
    const k0 = netOf(d, 1);
    const deg = new Map<string, number>();
    for (const x of c.components) for (const q of x.pins) deg.set(q.net, (deg.get(q.net) ?? 0) + 1);
    const onRail = (n: string) => n === c.groundNet || srcNets.has(n);
    // 一个端子挂在源轨/地上、另一个端子只带这个二极管（度=2）→ 二极管本身是通路里的器件（整流/LED）
    const shunt = [a0, k0].find((n) => !onRail(n));
    const series = [a0, k0].some(onRail) && (shunt ? (deg.get(shunt) ?? 0) <= 2 : false);
    reasons.push(
      series
        ? `${d.id} 串在信号通路里，正向导通后剩下约 0.7 V 压降（或 2 V 级别的 LED 压降）`
        : `${d.id} 与负载并联，起钳位作用`,
    );
    return {
      id: series ? "diode-rectifier" : "diode-clamp",
      label: series ? "二极管整流 / 单向导电" : "二极管钳位 / 限幅",
      reasons,
      tags: ["二极管"],
    };
  }

  // 运放
  if (has(c, "OPAMP")) {
    const k = opampKind(c);
    reasons.push(k.reason);
    return { id: "opamp", label: k.label, reasons, tags: ["运放", k.tag] };
  }

  // 受控源
  if (has(c, "E", "G", "H", "F")) {
    reasons.push(`含受控源 ${of(c, "E", "G", "H", "F").map((x) => x.id).join("、")}`);
    return { id: "controlled-source", label: "受控源电路", reasons, tags: ["受控源"] };
  }

  // 电桥
  if (isBridge(c)) {
    reasons.push("四个桥臂电阻 + 一个跨接在中间对角线的电阻，源加在另一条对角线");
    return { id: "bridge", label: "电桥（惠斯通）", reasons, tags: ["电桥"] };
  }

  // 动态电路
  if (has(c, "C", "L")) {
    const t = of(c, "C", "L").map((x) => `${x.id}=${x.value}`);
    reasons.push(`含储能元件 ${t.join("、")}：直流稳态下 C 开路 / L 短路，需按 τ = RC 或 L/R 分析`);
    return { id: "first-order", label: "一阶 RC / RL 动态电路", reasons, tags: ["动态电路"] };
  }

  // 只有独立电流源
  const indep = of(c, "V", "I");
  if (indep.length > 0 && indep.every((x) => x.type === "I")) {
    reasons.push("只含独立电流源与电阻，可按诺顿等效 / 分流分析");
    return { id: "current-source", label: "电流源 / 诺顿等效", reasons, tags: ["电流源"] };
  }

  // 纯电阻：分压 or 串并联
  if (R(c).length > 0) {
    // 分压判据：存在一条“源 — R — 中间节点 — R — 地”的串联链；若某个节点挂了 ≥3 个电阻，说明有并联支路 → 串并联
    const rs = R(c);
    const gnd = c.groundNet;
    const rPins = new Map<string, number>();
    for (const r of rs) for (const p of r.pins) rPins.set(p.net, (rPins.get(p.net) ?? 0) + 1);
    const hasParallel = [...rPins.values()].some((n) => n >= 3);
    for (const r1 of rs) {
      const n = netOf(r1, 0);
      const m = netOf(r1, 1);
      for (const [mid, other] of [[m, n], [n, m]]) {
        if (other === gnd) continue;
        const toGround = rs.some(
          (r2) => r2 !== r1 && (netOf(r2, 0) === mid || netOf(r2, 1) === mid) &&
            (netOf(r2, 0) === gnd || netOf(r2, 1) === gnd),
        );
        const fromSource = indep.some((s) => netOf(s, 0) === other || netOf(s, 1) === other);
        if (toGround && fromSource) {
          if (hasParallel) {
            reasons.push(`${mid} 处既有分压串联链又有并联支路（挂 ${rPins.get(mid)} 个电阻），需先串并联化简`);
            return { id: "resistor-network", label: "串并联 / 混联", reasons, tags: ["电阻"] };
          }
          reasons.push(`${r1.id} 与接地电阻在 ${mid} 处串联分压`);
          return { id: "resistor-divider", label: "电阻分压", reasons, tags: ["电阻", "分压"] };
        }
      }
    }
    reasons.push(`纯电阻网络（${rs.length} 个电阻），按串并联化简`);
    return { id: "resistor-network", label: "串并联 / 混联", reasons, tags: ["电阻"] };
  }

  reasons.push(`未归类的元件组合：${comps.map((x) => x.type).join("/")}`);
  return { id: "nonlinear-mixed", label: "非线性混合电路", reasons, tags: [] };
}

// 元件摘要（错题本标题用）：V1 12V · Rb 470k · Rc 3.9k · Q1 NPN
export function componentSummary(c: CircuitFile, max = 5): string {
  const parts = c.components.map((x) => `${x.id} ${x.type === "D" || isNonlinear(x.type) ? x.value || x.type : x.value}`);
  const shown = parts.slice(0, max).join(" · ");
  return parts.length > max ? `${shown} …` : shown;
}
