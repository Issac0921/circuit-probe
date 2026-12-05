// 确定性校验器：识别结果（候选）必须过这一关才能进入求解
// 任一条不通过 → 标红并给出"改这里"的定位，禁止自动修正
import { parseUnitValue } from "./units";
import { isNonlinear, parseDeviceParams } from "./nonlinear";
import { isAcSource, parseAcSource } from "./ac";
import type { CircuitFile } from "./types";

export interface ValidationIssue {
  target: string; // 元件 id 或节点 id，可点回
  kind: "comp" | "net" | "ground";
  message: string;
}

export function validateCircuit(c: CircuitFile): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // 1) 元件 id 唯一
  const seen = new Set<string>();
  for (const comp of c.components) {
    if (seen.has(comp.id)) {
      issues.push({ target: comp.id, kind: "comp", message: `元件标号 ${comp.id} 重复，请改成唯一标号` });
    }
    seen.add(comp.id);
  }

  // 2) 恰好一个 groundNet，且存在于 nets
  const netIds = new Set(c.nets.map((n) => n.id));
  if (!c.groundNet || !netIds.has(c.groundNet)) {
    issues.push({
      target: c.groundNet || "(未设置)",
      kind: "ground",
      message: "参考地缺失：groundNet 必须恰好一个，且能在 nets 中找到",
    });
  }

  // 3) pins 里的 net 必须能在 nets 里找到（schema 硬要求）
  for (const comp of c.components) {
    for (const p of comp.pins) {
      if (!netIds.has(p.net)) {
        issues.push({
          target: comp.id,
          kind: "comp",
          message: `${comp.id} 的引脚接到节点 ${p.net}，但该节点不在 nets 列表中，请补建节点或改接线`,
        });
      }
    }
  }

  // 4) 每个 net ≥ 2 个 pin（含地）
  //    0 个引脚的节点只是占位（例如还没接地时的默认「地」节点），不带电、不影响求解，
  //    不该拦住整张图；只有「接了 1 个引脚」才是真的断线/悬空。
  const deg = new Map<string, number>();
  for (const comp of c.components) {
    for (const p of comp.pins) deg.set(p.net, (deg.get(p.net) ?? 0) + 1);
  }
  for (const n of c.nets) {
    const d = deg.get(n.id) ?? 0;
    if (d === 0) continue;
    if (d < 2) {
      issues.push({
        target: n.id,
        kind: "net",
        message: `节点 ${n.name ?? n.id} 只接了 1 个引脚，是断开的（另一端还没接到任何端口），请补全连线或删除该节点`,
      });
    }
  }

  // 5) value 必须能被单位解析器解析，不许猜
  for (const comp of c.components) {
    if (isNonlinear(comp.type)) {
      const params = parseDeviceParams(comp.type, comp.value);
      if ("error" in params) {
        issues.push({
          target: comp.id,
          kind: "comp",
          message: `${comp.id}：${params.error}`,
        });
      }
      continue;
    }
    let raw = comp.value.trim();
    if (comp.type === "H" || comp.type === "F") {
      raw = raw.replace(/sense\s*=\s*\S+/i, "").trim();
    }
    // 交流源写法（AC 10V 60Hz 0°）由 ac.ts 的语法解析器负责判定
    if ((comp.type === "V" || comp.type === "I") && isAcSource(raw)) {
      if (!parseAcSource(raw)) {
        issues.push({
          target: comp.id,
          kind: "comp",
          message: `无法解析 ${comp.id} 的交流写法 "${comp.value}"，请写成 AC 10V 60Hz 0°（幅值 频率 相位）`,
        });
      }
      continue;
    }
    if (parseUnitValue(raw) === null) {
      issues.push({
        target: comp.id,
        kind: "comp",
        message: `无法解析 ${comp.id} 的数值 "${comp.value}"，请改成 10k / 4.7u / 1meg / 1m 这类写法`,
      });
    }
  }

  // 6) 无自环（pin1 与 pin2 同网）
  for (const comp of c.components) {
    if (comp.pins.length >= 2 && comp.pins[0].net === comp.pins[1].net) {
      issues.push({
        target: comp.id,
        kind: "comp",
        message: `${comp.id} 两端接在同一节点 ${comp.pins[0].net}（自环），请把其中一端改到别的节点`,
      });
    }
  }

  // 7) 非线性器件：三极管三引脚必须落在三个不同节点；二极管极性按 pin1=A、pin2=K 解释
  for (const comp of c.components) {
    if (comp.type === "NPN" || comp.type === "PNP") {
      if (comp.pins.length !== 3) {
        issues.push({
          target: comp.id,
          kind: "comp",
          message: `${comp.id}（${comp.type}）必须有 3 个引脚 [基极B, 集电极C, 发射极E]，当前 ${comp.pins.length} 个`,
        });
        continue;
      }
      const nets = comp.pins.map((p) => p.net);
      if (new Set(nets).size < 3) {
        issues.push({
          target: comp.id,
          kind: "comp",
          message: `${comp.id} 的 B/C/E 接在同一个或重复的节点（${nets.join(" / ")}），三极管三个引脚必须接三个不同节点`,
        });
      }
    }
    if (comp.type === "D" && comp.pins.length !== 2) {
      issues.push({
        target: comp.id,
        kind: "comp",
        message: `${comp.id}（二极管）必须有 2 个引脚 [阳极A, 阴极K]，当前 ${comp.pins.length} 个`,
      });
    }
  }

  // 8) 二极管直接并在理想电压源两端（无串限流电阻）：电流会发散，必须提醒
  const vSources = c.components.filter((x) => x.type === "V" && x.pins.length === 2);
  for (const comp of c.components) {
    if (comp.type !== "D" || comp.pins.length !== 2) continue;
    const [a, k] = comp.pins.map((p) => p.net);
    for (const v of vSources) {
      const [vp, vn] = v.pins.map((p) => p.net);
      if ((a === vp && k === vn) || (a === vn && k === vp)) {
        issues.push({
          target: comp.id,
          kind: "comp",
          message: `${comp.id} 直接并在理想电压源 ${v.id} 两端，没有限流电阻：正向导通电流会发散。请串一个限流电阻`,
        });
        break;
      }
    }
  }

  return issues;
}
