// 标准电路图输出模块（Canonical Standard Schematic Renderer）
// 核心不变式：用户数据只描述节点连接关系（网表拓扑）；只要连接方式确定，输出电路图唯一确定，
// 完全不受 circuit.layout 历史拖拽坐标或元件添加顺序的影响，杜绝“数据未变但结构错位”。
import type { CircuitComponent, CircuitFile, ComponentType } from "./types";
import { parseUnitValue } from "./units";
import {
  GRID,
  bodyExtent,
  collectNetIds,
  pinPoints,
  type CompLayout,
  type Layout,
  type NetLayout,
  type Pt,
  type Rot,
  type WireSeg,
} from "./layout";

const COL_DX = 176;
const ROW_DY = 112;
const PARALLEL_DX = 92;
const X0 = 96;
const Y0 = 96;

const snap = (v: number) => Math.round(v / GRID) * GRID;

// 标准角色优先级：电源在最左 → 有源器件 → 二极管 → 电阻 → 电感 → 电容
const ROLE_ORDER: Record<ComponentType, number> = {
  V: 0,
  I: 1,
  OPAMP: 2,
  NPN: 3,
  PNP: 4,
  E: 5,
  G: 6,
  H: 7,
  F: 8,
  D: 9,
  R: 10,
  L: 11,
  C: 12,
};

function numericSortKey(c: CircuitComponent): number {
  const n = parseUnitValue(c.value);
  return n !== null && Number.isFinite(n) ? n : 0;
}

// 计算规范化拓扑签名：仅由节点连接关系决定，与拖拽坐标、元件数组顺序无关
export function canonicalTopologySignature(circuit: CircuitFile): string {
  const g = circuit.groundNet;
  const deg = new Map<string, number>();
  for (const c of circuit.components) {
    for (const p of c.pins) deg.set(p.net, (deg.get(p.net) ?? 0) + 1);
  }
  const items = circuit.components
    .map((c) => {
      const pinsSig = c.pins
        .map((p) => (p.net === g ? "GND" : `d${deg.get(p.net) ?? 0}`))
        .join(",");
      return `${c.type}:${c.value.trim()}:[${pinsSig}]`;
    })
    .sort();
  return `${circuit.components.length}|${items.join(";")}`;
}

export function computeStandardSchematic(circuit: CircuitFile): Layout {
  const ground = circuit.groundNet;
  const netIds = collectNetIds(circuit);

  if (circuit.components.length === 0) {
    return {
      mode: "auto",
      comps: [],
      nets: [],
      bounds: { x0: 0, y0: 0, x1: 420, y1: 300 },
    };
  }

  // 1) 构建无向邻接表与引脚度数
  const adj = new Map<string, Set<string>>();
  const netDeg = new Map<string, number>();
  const link = (a: string, b: string) => {
    if (!a || !b || a === b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (const c of circuit.components) {
    for (const p of c.pins) netDeg.set(p.net, (netDeg.get(p.net) ?? 0) + 1);
    const ns = c.pins.map((p) => p.net);
    if (c.type === "OPAMP") {
      link(ns[1], ns[0]);
      link(ns[2], ns[0]);
    } else if (c.type === "NPN" || c.type === "PNP") {
      link(ns[0], ns[1]);
      link(ns[0], ns[2]);
      link(ns[1], ns[2]);
    } else if (ns.length >= 2) {
      link(ns[0], ns[1]);
    }
  }

  // 分离“孤立未接线的新元件”（所有引脚度数均为 1 且不接地），其余为主电路元件
  const isUnwired = (c: CircuitComponent) =>
    circuit.components.length > 1 &&
    c.pins.every((p) => p.net !== ground && (netDeg.get(p.net) ?? 0) <= 1);

  const mainCompsRaw = circuit.components.filter((c) => !isUnwired(c));
  const unwiredCompsRaw = circuit.components.filter((c) => isUnwired(c));

  // 2) 确定第 0 列（激励电源轨）：优先独立电压源非地端，其次电流源非地端，其次度数最高节点
  const rails = new Set<string>();
  for (const c of mainCompsRaw) {
    if (c.type === "V") {
      if (c.pins[0]?.net !== ground) rails.add(c.pins[0].net);
      else if (c.pins[1]?.net !== ground) rails.add(c.pins[1].net);
    }
  }
  if (rails.size === 0) {
    for (const c of mainCompsRaw) {
      if (c.type === "I") {
        if (c.pins[0]?.net !== ground) rails.add(c.pins[0].net);
        else if (c.pins[1]?.net !== ground) rails.add(c.pins[1].net);
      }
    }
  }
  if (rails.size === 0) {
    let best: string | null = null;
    for (const id of netIds) {
      if (id === ground) continue;
      if (!best || (netDeg.get(id) ?? 0) > (netDeg.get(best) ?? 0)) best = id;
    }
    if (best) rails.add(best);
  }

  // 多源 BFS 分列（信号/能量从左到右流动）
  const colOf = new Map<string, number>();
  const queue: string[] = [...rails].sort();
  for (const r of queue) colOf.set(r, 0);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const col = colOf.get(cur)!;
    const neighbors = [...(adj.get(cur) ?? [])].sort();
    for (const nb of neighbors) {
      if (nb === ground) continue;
      if (!colOf.has(nb)) {
        colOf.set(nb, col + 1);
        queue.push(nb);
      }
    }
  }
  let maxCol = 0;
  for (const col of colOf.values()) maxCol = Math.max(maxCol, col);
  for (const id of netIds) {
    if (id !== ground && !colOf.has(id)) colOf.set(id, maxCol + 1);
  }

  // 到地最短距离（用于列内标准上下排序）
  const distG = new Map<string, number>();
  {
    const q: string[] = [ground];
    distG.set(ground, 0);
    while (q.length > 0) {
      const cur = q.shift()!;
      for (const nb of [...(adj.get(cur) ?? [])].sort()) {
        if (!distG.has(nb)) {
          distG.set(nb, distG.get(cur)! + 1);
          q.push(nb);
        }
      }
    }
  }

  // 每个节点的拓扑类型签名（不依赖用户节点名 n1/n2，保证改节点名不影响标准排版）
  const netRoleSig = (id: string) => {
    const roles: number[] = [];
    for (const c of mainCompsRaw) {
      if (c.pins.some((p) => p.net === id)) roles.push(ROLE_ORDER[c.type]);
    }
    roles.sort((a, b) => a - b);
    return roles.join(",");
  };

  // 3) 列内标准排序 + 重心迭代减少交叉
  const laneY = new Map<string, number>();
  const byCol = new Map<number, string[]>();
  for (const [id, col] of colOf) {
    // 跳过仅属于未接线元件的节点
    if (mainCompsRaw.length > 0 && !mainCompsRaw.some((c) => c.pins.some((p) => p.net === id))) {
      continue;
    }
    if (!byCol.has(col)) byCol.set(col, []);
    byCol.get(col)!.push(id);
  }
  for (const ids of byCol.values()) {
    ids.sort((a, b) => {
      // 距离地远的（高电位轨）排上方，距离地近的排下方
      const d = (distG.get(b) ?? 99) - (distG.get(a) ?? 99);
      if (d !== 0) return d;
      const dg = (netDeg.get(b) ?? 0) - (netDeg.get(a) ?? 0);
      if (dg !== 0) return dg;
      return netRoleSig(a).localeCompare(netRoleSig(b));
    });
    ids.forEach((id, i) => laneY.set(id, Y0 + i * ROW_DY));
  }
  for (let round = 0; round < 3; round++) {
    const next = new Map<string, number>();
    for (const id of laneY.keys()) {
      const nbs = [...(adj.get(id) ?? [])].filter((n) => laneY.has(n));
      if (nbs.length > 0) {
        next.set(id, nbs.reduce((s, n) => s + laneY.get(n)!, 0) / nbs.length);
      }
    }
    for (const [id, y] of next) laneY.set(id, y);
    for (const ids of byCol.values()) {
      ids.sort((a, b) => (laneY.get(a)! - laneY.get(b)!) || netRoleSig(a).localeCompare(netRoleSig(b)));
      ids.forEach((id, i) => laneY.set(id, Y0 + i * ROW_DY));
    }
  }

  const maxLaneY = laneY.size > 0 ? Math.max(Y0, ...laneY.values()) : Y0;
  const groundY = snap(maxLaneY + 104);

  const anchorX = (net: string, fb: number) =>
    net === ground ? fb : X0 + (colOf.get(net) ?? maxCol + 1) * COL_DX;
  const anchorY = (net: string) => (net === ground ? groundY : laneY.get(net) ?? Y0);

  // 4) 规范化元件排序（完全独立于输入数组顺序）
  const compCanonicalKey = (c: CircuitComponent) => {
    const cols = c.pins.map((p) => (p.net === ground ? 999 : colOf.get(p.net) ?? 998));
    const minC = Math.min(...cols);
    const maxC = Math.max(...cols.filter((x) => x < 999), minC);
    const hasGnd = c.pins.some((p) => p.net === ground) ? 1 : 0;
    return { role: ROLE_ORDER[c.type], minC, maxC, hasGnd, num: numericSortKey(c), id: c.id };
  };

  const orderedMain = [...mainCompsRaw].sort((a, b) => {
    const ka = compCanonicalKey(a);
    const kb = compCanonicalKey(b);
    return (
      ka.minC - kb.minC ||
      ka.role - kb.role ||
      ka.hasGnd - kb.hasGnd ||
      ka.maxC - kb.maxC ||
      ka.num - kb.num ||
      ka.id.localeCompare(kb.id)
    );
  });

  // 5) 检测完全并联的 2 引脚元件组（相同两端节点 → 规范等距并排展开）
  const parallelGroupKey = (c: CircuitComponent): string | null => {
    if (c.pins.length !== 2) return null;
    const [a, b] = [c.pins[0].net, c.pins[1].net].sort();
    return `${a}||${b}`;
  };
  const parallelGroups = new Map<string, CircuitComponent[]>();
  for (const c of orderedMain) {
    const k = parallelGroupKey(c);
    if (!k) continue;
    if (!parallelGroups.has(k)) parallelGroups.set(k, []);
    parallelGroups.get(k)!.push(c);
  }

  // 6) 计算每个主元件的标准中心与物理一致方向
  const centers = new Map<string, Pt>();
  const rots = new Map<string, Rot>();

  for (const c of orderedMain) {
    const ns = c.pins.map((p) => p.net);
    const pt = (net: string, fb = X0): Pt => ({ x: anchorX(net, fb), y: anchorY(net) });
    let center: Pt;
    let rot: Rot;

    if (c.type === "OPAMP") {
      // 标准运放：输入在左、输出在右，始终 rot = 0
      const o = pt(ns[0]);
      const i = { x: (pt(ns[1]).x + pt(ns[2]).x) / 2, y: (pt(ns[1]).y + pt(ns[2]).y) / 2 };
      center = { x: (o.x + i.x) / 2, y: Math.min(groundY - 56, (o.y + i.y) / 2) };
      rot = 0;
    } else if (c.type === "NPN" || c.type === "PNP") {
      // 标准三极管 [B, C, E]：基极在左、集电极在上、发射极在下，始终 rot = 0
      const b = pt(ns[0]);
      const cPt = pt(ns[1], b.x + COL_DX * 0.6);
      const ePt = pt(ns[2], cPt.x);
      center = {
        x: (b.x + cPt.x) / 2,
        y: Math.min(groundY - 56, (cPt.y + ePt.y) / 2),
      };
      rot = 0;
    } else {
      const n0 = ns[0];
      const n1 = ns[1];
      const p0IsGnd = n0 === ground;
      const p1IsGnd = n1 === ground;
      const c0 = colOf.get(n0) ?? 0;
      const c1 = colOf.get(n1) ?? 0;

      if (p0IsGnd || p1IsGnd) {
        // 接地支路（如电源 V1/I1、下拉电阻 R2、电容 C1）：标准垂直摆放，非地端在上、地端在下
        const nonGnd = p0IsGnd ? n1 : n0;
        const x = anchorX(nonGnd, X0);
        const yTop = anchorY(nonGnd);
        center = { x, y: (yTop + groundY) / 2 };
        rot = p1IsGnd ? 90 : 270;
      } else if (c0 !== c1) {
        // 跨列串联支路：标准水平摆放，高电位/左列到右列
        const a = pt(n0);
        const b = pt(n1);
        center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        rot = c0 < c1 ? 0 : 180;
      } else {
        // 同列垂直支路（如电桥桥臂 R5）
        const a = pt(n0);
        const b = pt(n1);
        center = { x: a.x, y: (a.y + b.y) / 2 };
        rot = a.y <= b.y ? 90 : 270;
      }

      // 并联支路标准等距展开（同一对端点多个元件不重叠）
      const gk = parallelGroupKey(c);
      if (gk) {
        const grp = parallelGroups.get(gk)!;
        if (grp.length > 1) {
          const idx = grp.findIndex((x) => x.id === c.id);
          const offset = (idx - (grp.length - 1) / 2) * PARALLEL_DX;
          if (rot === 90 || rot === 270) {
            // 垂直并联支路：电源保持在最左，其余向右等距排开
            const hasSource = grp.some((x) => x.type === "V" || x.type === "I");
            center.x += hasSource ? idx * PARALLEL_DX : offset;
          } else {
            // 水平并联支路：上下等距排开
            center.y += offset * 0.65;
          }
        }
      }
    }

    centers.set(c.id, { x: snap(center.x), y: snap(center.y) });
    rots.set(c.id, rot);
  }

  // 7) 确定性去重叠（按规范顺序处理，保证任何元件都不压地线、不互相遮挡）
  const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  for (const c of orderedMain) {
    const center = centers.get(c.id)!;
    const rot = rots.get(c.id)!;
    const e = bodyExtent(c.type, rot);
    const rect = () => ({
      x0: center.x - e.hw - 16,
      x1: center.x + e.hw + 16,
      y0: center.y - e.hh - 18,
      y1: center.y + e.hh + 38,
    });
    let guard = 0;
    while (
      guard < 12 &&
      placed.some((r) => {
        const q = rect();
        return q.x0 < r.x1 && q.x1 > r.x0 && q.y0 < r.y1 && q.y1 > r.y0;
      })
    ) {
      if (rot === 90 || rot === 270) {
        center.x = snap(center.x + 76);
      } else if (center.y + e.hh + 68 < groundY) {
        center.y = snap(center.y + 68);
      } else {
        center.x = snap(center.x + 76);
      }
      guard++;
    }
    if (center.y + e.hh > groundY - 32) {
      center.y = snap(groundY - 32 - e.hh);
    }
    placed.push(rect());
  }

  // 8) 未接线的新元件：规范排在底部「待接线区」一行（绝不破坏主电路结构）
  const orderedUnwired = [...unwiredCompsRaw].sort(
    (a, b) => ROLE_ORDER[a.type] - ROLE_ORDER[b.type] || a.id.localeCompare(b.id),
  );
  const stagingY = snap(groundY + 76);
  orderedUnwired.forEach((c, idx) => {
    centers.set(c.id, { x: snap(X0 + idx * 128), y: stagingY });
    rots.set(c.id, 0);
  });

  // 9) 生成 CompLayout（保持输出包含全部元件）
  const allOrdered = [...orderedMain, ...orderedUnwired];
  const comps: CompLayout[] = allOrdered.map((c) => {
    const center = centers.get(c.id) ?? { x: X0, y: Y0 };
    const rot = rots.get(c.id) ?? 0;
    const e = bodyExtent(c.type, rot);
    return {
      comp: c,
      center,
      rot,
      pins: pinPoints(c.type, center, rot),
      hw: e.hw,
      hh: e.hh,
    };
  });

  // 10) 标准正交总线走线 + 绕障
  const pinsOf = new Map<string, Pt[]>();
  for (const id of netIds) pinsOf.set(id, []);
  for (const cl of comps) {
    cl.comp.pins.forEach((p, i) => pinsOf.get(p.net)?.push(cl.pins[i]));
  }

  // 严格元件本体禁穿区（略缩 2px 让固定引脚端点恰好在边界外，但绝不允许任何导线穿过器件本体）
  const bodyBoxes = comps.map((cl) => ({
    x0: cl.center.x - cl.hw + 2,
    x1: cl.center.x + cl.hw - 2,
    y0: cl.center.y - cl.hh + 2,
    y1: cl.center.y + cl.hh - 2,
  }));

  const compBoxes = comps.map((cl) => ({
    x0: cl.center.x - cl.hw - 6,
    x1: cl.center.x + cl.hw + 6,
    y0: cl.center.y - cl.hh - 6,
    y1: cl.center.y + cl.hh + 22,
  }));

  const routeRiser = (p: Pt, y: number, owner: string): WireSeg[] => {
    if (Math.abs(p.y - y) < 0.5) return [];
    const lo = Math.min(p.y, y);
    const hi = Math.max(p.y, y);
    const blocked = compBoxes.filter((r, i) => {
      if (comps[i].comp.id === owner) {
        // 即使是所属器件本身，也绝不允许竖线穿进器件本体内部
        const b = bodyBoxes[i];
        return p.x > b.x0 && p.x < b.x1 && hi > b.y0 && lo < b.y1;
      }
      return p.x > r.x0 && p.x < r.x1 && hi > r.y0 && lo < r.y1;
    });
    if (blocked.length === 0) return [{ a: p, b: { x: p.x, y } }];
    const options = blocked
      .flatMap((r) => [r.x0 - 12, r.x1 + 12])
      .filter(
        (x) =>
          !compBoxes.some((r, i) => {
            if (comps[i].comp.id === owner) {
              const b = bodyBoxes[i];
              return x > b.x0 && x < b.x1 && hi > b.y0 && lo < b.y1;
            }
            return x > r.x0 && x < r.x1 && hi > r.y0 && lo < r.y1;
          }),
      );
    if (options.length === 0) return [{ a: p, b: { x: p.x, y } }];
    const dx = options.reduce((best, x) => (Math.abs(x - p.x) < Math.abs(best - p.x) ? x : best), options[0]);
    return [
      { a: p, b: { x: dx, y: p.y } },
      { a: { x: dx, y: p.y }, b: { x: dx, y } },
      { a: { x: dx, y }, b: { x: p.x, y } },
    ];
  };

  const ownerOf = new Map<Pt, string>();
  for (const cl of comps) {
    cl.comp.pins.forEach((_, i) => ownerOf.set(cl.pins[i], cl.comp.id));
  }

  const nets: NetLayout[] = [];
  const usedLaneYs: Array<{ y: number; x0: number; x1: number }> = [];

  for (const id of netIds) {
    const pins = pinsOf.get(id) ?? [];
    if (pins.length === 0) continue;
    const isGround = id === ground;

    // 单引脚孤立节点（待接线元件）：接口严格固定在器件引线端点，不再向外画出多余红色短桩
    if (!isGround && pins.length === 1) {
      const p = pins[0];
      nets.push({
        id,
        segs: [],
        isGround: false,
        labelAt: { x: p.x + 6, y: p.y - 8 },
        labelAnchor: "start",
      });
      continue;
    }

    let y = isGround ? groundY : laneY.get(id) ?? Y0;
    const xs = pins.map((p) => p.x);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);

    if (!isGround) {
      // 严格禁穿规则：
      // 1) 若母线落在某器件本体内部（x 区间真正穿过其内部），哪怕是该器件自己的引脚连出来的线，也不允许穿过器件本体！
      // 2) 若母线止于器件外侧引脚（x1 <= body.x0 或 x0 >= body.x1），则允许与引脚平齐，避免电阻“下沉吊着”。
      const hitComp = (yy: number) => {
        const attached = new Set<string>();
        for (const p of pins) {
          if (Math.abs(p.y - yy) < 0.5) {
            const cid = ownerOf.get(p);
            if (cid) attached.add(cid);
          }
        }
        return comps.some((cl, i) => {
          const b = bodyBoxes[i];
          if (yy > b.y0 && yy < b.y1 && x1 > b.x0 && x0 < b.x1) {
            return true; // 绝不允许任何水平母线穿过任何器件本体内部
          }
          const r = compBoxes[i];
          return !attached.has(cl.comp.id) && yy >= r.y0 && yy <= r.y1 && x1 >= r.x0 && x0 <= r.x1;
        });
      };
      const hitLane = (yy: number) =>
        usedLaneYs.some((l) => Math.abs(l.y - yy) < 12 && x1 >= l.x0 && x0 <= l.x1);
      if (hitComp(y) || hitLane(y)) {
        for (const dy of [-16, 16, -24, 24, -32, 32, -48, 48, -64, 64]) {
          if (!hitComp(y + dy) && !hitLane(y + dy)) {
            y += dy;
            break;
          }
        }
      }
      usedLaneYs.push({ y, x0, x1 });
    }

    const segs: WireSeg[] = [{ a: { x: x0, y }, b: { x: x1, y } }];
    for (const p of pins) {
      segs.push(...routeRiser(p, y, ownerOf.get(p) ?? ""));
    }
    let groundX = 0;
    if (isGround) {
      groundX = Math.round((x0 + x1) / 2);
      segs.push({ a: { x: groundX, y }, b: { x: groundX, y: y + 10 } });
    }
    nets.push({
      id,
      segs,
      isGround,
      groundPt: isGround ? { x: groundX, y: y + 10 } : undefined,
      labelAt: { x: x0 + 8, y: y - 9 },
      labelAnchor: "start",
    });
  }

  // 11) 节点电压与元件标号全避让
  const labelBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const wireBoxes = nets.flatMap((nl) =>
    nl.segs.map((s) => ({
      x0: Math.min(s.a.x, s.b.x) - 3,
      x1: Math.max(s.a.x, s.b.x) + 3,
      y0: Math.min(s.a.y, s.b.y) - 3,
      y1: Math.max(s.a.y, s.b.y) + 3,
    })),
  );

  for (const nl of nets) {
    if (nl.isGround) {
      const g = nl.groundPt ?? { x: 0, y: 0 };
      nl.labelAt = { x: g.x + 16, y: g.y + 8 };
      continue;
    }
    const lane = nl.segs[0];
    if (!lane) continue;
    const y = lane.a.y;
    const x0 = Math.min(lane.a.x, lane.b.x);
    const x1 = Math.max(lane.a.x, lane.b.x);
    const cands: number[] = [];
    for (let k = 0; k <= 8; k++) cands.push(x0 + 6 + ((x1 - x0 - 12) * k) / 8);
    let done = false;
    for (const cx of cands) {
      const box = { x0: cx - 2, x1: cx + 62, y0: y - 20, y1: y - 1 };
      const bad =
        compBoxes.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0) ||
        wireBoxes.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0) ||
        labelBoxes.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0);
      if (!bad) {
        nl.labelAt = { x: cx, y: y - 9 };
        nl.labelAnchor = "start";
        labelBoxes.push(box);
        done = true;
        break;
      }
    }
    if (!done) {
      labelBoxes.push({ x0: nl.labelAt.x - 2, x1: nl.labelAt.x + 62, y0: y - 20, y1: y - 1 });
    }
  }

  const placedLabels = [...labelBoxes];
  for (let ci = 0; ci < comps.length; ci++) {
    const cl = comps[ci];
    const w = Math.max(36, 16 + cl.comp.id.length * 7 + (cl.comp.value.length > 8 ? 16 : 0));
    const h = 26;
    const cands: Array<{ at: Pt; anchor: "start" | "middle" | "end" }> =
      cl.rot === 90 || cl.rot === 270
        ? [
            { at: { x: cl.center.x - cl.hw - 8, y: cl.center.y + 4 }, anchor: "end" },
            { at: { x: cl.center.x + cl.hw + 8, y: cl.center.y + 4 }, anchor: "start" },
            { at: { x: cl.center.x, y: cl.center.y + cl.hh + 15 }, anchor: "middle" },
            { at: { x: cl.center.x, y: cl.center.y - cl.hh - 13 }, anchor: "middle" },
          ]
        : [
            { at: { x: cl.center.x, y: cl.center.y + cl.hh + 15 }, anchor: "middle" },
            { at: { x: cl.center.x, y: cl.center.y - cl.hh - 13 }, anchor: "middle" },
            { at: { x: cl.center.x + cl.hw + 8, y: cl.center.y + 4 }, anchor: "start" },
            { at: { x: cl.center.x - cl.hw - 8, y: cl.center.y + 4 }, anchor: "end" },
          ];
    let chosen = cands[0];
    for (const cand of cands) {
      const bx0 =
        cand.anchor === "middle" ? cand.at.x - w / 2 : cand.anchor === "start" ? cand.at.x : cand.at.x - w;
      const box = { x0: bx0 - 2, y0: cand.at.y - 11, x1: bx0 + w + 2, y1: cand.at.y - 11 + h };
      const hit =
        compBoxes.some((r, i) => i !== ci && box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0) ||
        wireBoxes.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0) ||
        placedLabels.some((r) => box.x0 < r.x1 && box.x1 > r.x0 && box.y0 < r.y1 && box.y1 > r.y0);
      if (!hit) {
        chosen = cand;
        placedLabels.push(box);
        break;
      }
    }
    cl.labelAt = chosen.at;
    cl.labelAnchor = chosen.anchor;
  }

  // 12) 包围盒
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x: number, y: number) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const cl of comps) {
    grow(cl.center.x - cl.hw - 56, cl.center.y - cl.hh - 28);
    grow(cl.center.x + cl.hw + 96, cl.center.y + cl.hh + 36);
  }
  for (const nl of nets) {
    for (const s of nl.segs) {
      grow(Math.min(s.a.x, s.b.x) - 12, Math.min(s.a.y, s.b.y) - 20);
      grow(Math.max(s.a.x, s.b.x) + 64, Math.max(s.a.y, s.b.y) + 20);
    }
  }
  if (!Number.isFinite(x0)) {
    x0 = 0; y0 = 0; x1 = 420; y1 = 300;
  }

  return { mode: "auto", comps, nets, bounds: { x0, y0, x1, y1 } };
}
