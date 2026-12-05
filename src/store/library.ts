// 错题本数据层：题型统计 + 题目记录（纯函数，localStorage 只在本文件末尾）
// 设计要点：
//   1) 以“规范化网表指纹”识别同一道题：节点改名、元件顺序变化不算新题
//   2) 被问次数 askedCount 由载入/识别/再做一次累加；做题次数 practiceCount 单独记
//   3) 掌握度 mastery：0 未掌握 / 1 复习中 / 2 已掌握（“再做一次”后可手动更新）
//   4) 上限 200 题：优先淘汰“已掌握且问得最少”的，其次最久没出现的
//   5) 纯前端：localStorage 单键保存；超配额时先丢题目缩略图，再淘汰旧题
import type { CircuitFile } from "../engine/types";
import { simulate } from "../engine/simulate";
import type { SolveOutcome } from "../engine/readings";
import { parseUnitValue } from "../engine/units";
import { parseDeviceParams, isNonlinear } from "../engine/nonlinear";
import { classifyCircuit, componentSummary, typeLabel } from "../engine/classify";

export const LIBRARY_KEY = "probe.mistakes.v1";
export const MAX_PROBLEMS = 200;

export type Mastery = 0 | 1 | 2;
export const MASTERY_LABEL: Record<Mastery, string> = {
  0: "未掌握",
  1: "复习中",
  2: "已掌握",
};

export interface ProblemRecord {
  id: string;            // 规范化网表指纹
  title: string;         // 题目名（自动生成，可改）
  question: string;      // 题目原文（可粘贴/手输）
  typeId: string;        // 题型 id（classify.ts）
  typeLabel: string;
  tags: string[];
  reasons: string[];     // 判定依据（为什么归到这一类）
  circuit: CircuitFile;  // 网表快照：点“再做一次”直接重开
  image?: string;        // 题目缩略图（≤ ~30 KB）
  askedCount: number;    // 被问/被载入次数
  practiceCount: number; // 再做一次次数
  mastery: Mastery;
  note: string;          // 错因
  createdAt: number;
  lastAskedAt: number;
}

export interface Library {
  version: 1;
  problems: ProblemRecord[];
}

export function emptyLibrary(): Library {
  return { version: 1, problems: [] };
}

// ---------- 规范化指纹 ----------
function valueKey(comp: CircuitFile["components"][number]): string {
  const v = comp.value.trim();
  if (isNonlinear(comp.type)) {
    const p = parseDeviceParams(comp.type, v);
    if ("error" in p) return `${comp.type}:bad:${v.toLowerCase()}`;
    return `${comp.type}:Is=${p.Is}:n=${p.n}:beta=${p.beta}:br=${p.br}`;
  }
  const num = parseUnitValue(v);
  return num === null ? v.toLowerCase() : `num:${num}`;
}

// 把 net id 重新命名成 N0/N1…（从地开始 BFS），元件按类型+数值+归一化引脚排序
export function canonicalCircuit(c: CircuitFile): string {
  const netIds = new Set<string>([c.groundNet]);
  for (const n of c.nets) netIds.add(n.id);
  for (const comp of c.components) for (const p of comp.pins) netIds.add(p.net);

  const adj = new Map<string, Set<string>>();
  for (const id of netIds) adj.set(id, new Set());
  for (const comp of c.components) {
    const nets = comp.pins.map((p) => p.net);
    for (let i = 0; i < nets.length; i++) {
      for (let j = i + 1; j < nets.length; j++) {
        adj.get(nets[i])?.add(nets[j]);
        adj.get(nets[j])?.add(nets[i]);
      }
    }
  }
  const label = new Map<string, string>();
  const order: string[] = [];
  const queue: string[] = [c.groundNet];
  label.set(c.groundNet, "GND");
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const nexts = [...(adj.get(cur) ?? [])].sort();
    for (const nb of nexts) {
      if (label.has(nb)) continue;
      label.set(nb, `N${order.length + 1}`);
      order.push(nb);
      queue.push(nb);
    }
  }
  for (const id of [...netIds].sort()) {
    if (!label.has(id)) {
      label.set(id, `X${order.length + 1}`);
      order.push(id);
    }
  }

  const parts = c.components.map((comp) => {
    const pins = comp.pins.map((p) => label.get(p.net) ?? p.net).join(",");
    return `${comp.type}[${pins}]=${valueKey(comp)}`;
  });
  parts.sort();
  const body = parts.join(";");
  // djb2：32 位哈希 + 长度，碰撞概率足够低（题库上限 200）
  let h = 5381;
  for (let i = 0; i < body.length; i++) h = ((h * 33) ^ body.charCodeAt(i)) >>> 0;
  return `fp_${h.toString(36)}_${body.length.toString(36)}`;
}

export function circuitFingerprint(c: CircuitFile): string {
  return canonicalCircuit(c);
}

// 题型判定尽量带上直流解：三极管题才能分清“放大”与“开关（饱和）”
function classifyWithSolution(c: CircuitFile): { result: SolveOutcome; type: ReturnType<typeof classifyCircuit> } {
  const result = simulate(c).result;
  return { result, type: classifyCircuit(c, result) };
}

// ---------- 自动标题 ----------
export function autoTitle(c: CircuitFile): string {
  const t = classifyWithSolution(c).type;
  const summary = componentSummary(c, 4);
  const s = `${t.label}｜${summary}`;
  return s.length > 48 ? `${s.slice(0, 47)}…` : s;
}

// ---------- 记录 ----------
export interface RecordOptions {
  title?: string;
  question?: string;
  image?: string;
  at?: number;
  /** 记入错题本：标记为未掌握 */
  markWrong?: boolean;
}

export function recordAsked(
  lib: Library,
  circuit: CircuitFile,
  opts: RecordOptions = {},
): { library: Library; record: ProblemRecord; isNew: boolean } {
  const at = opts.at ?? Date.now();
  const id = circuitFingerprint(circuit);
  const ct = classifyWithSolution(circuit).type;
  const existing = lib.problems.find((p) => p.id === id);
  if (existing) {
    const updated: ProblemRecord = {
      ...existing,
      askedCount: existing.askedCount + 1,
      lastAskedAt: at,
      circuit: structuredClone(circuit),
      typeId: ct.id,
      typeLabel: ct.label,
      tags: ct.tags,
      reasons: ct.reasons,
      image: opts.image ?? existing.image,
      title: opts.title?.trim() || existing.title,
      question: opts.question?.trim() || existing.question,
      mastery: opts.markWrong ? 0 : existing.mastery,
    };
    return {
      library: { ...lib, problems: lib.problems.map((p) => (p.id === id ? updated : p)) },
      record: updated,
      isNew: false,
    };
  }
  const record: ProblemRecord = {
    id,
    title: opts.title?.trim() || autoTitle(circuit),
    question: opts.question?.trim() ?? "",
    typeId: ct.id,
    typeLabel: ct.label,
    tags: ct.tags,
    reasons: ct.reasons,
    circuit: structuredClone(circuit),
    image: opts.image,
    askedCount: 1,
    practiceCount: 0,
    mastery: 0,
    note: "",
    createdAt: at,
    lastAskedAt: at,
  };
  const problems = capProblems([...lib.problems, record]);
  return { library: { ...lib, problems }, record, isNew: true };
}

// 上限 200：优先淘汰已掌握且被问得最少的，其次最久没出现的
export function capProblems(list: ProblemRecord[]): ProblemRecord[] {
  if (list.length <= MAX_PROBLEMS) return list;
  const sorted = [...list].sort((a, b) => {
    const masterA = a.mastery === 2 ? 0 : 1;
    const masterB = b.mastery === 2 ? 0 : 1;
    if (masterA !== masterB) return masterA - masterB; // 已掌握的排前面（先淘汰）
    if (a.askedCount !== b.askedCount) return a.askedCount - b.askedCount;
    return a.lastAskedAt - b.lastAskedAt;
  });
  const drop = new Set(sorted.slice(0, list.length - MAX_PROBLEMS).map((p) => p.id));
  return list.filter((p) => !drop.has(p.id));
}

export function recordPractice(lib: Library, id: string, at = Date.now()): Library {
  return {
    ...lib,
    problems: lib.problems.map((p) =>
      p.id === id
        ? { ...p, practiceCount: p.practiceCount + 1, askedCount: p.askedCount + 1, lastAskedAt: at,
            mastery: p.mastery === 0 ? 1 : p.mastery }
        : p,
    ),
  };
}

export function updateProblem(
  lib: Library,
  id: string,
  patch: Partial<Pick<ProblemRecord, "title" | "question" | "note" | "mastery" | "typeId">>,
): Library {
  return {
    ...lib,
    problems: lib.problems.map((p) => {
      if (p.id !== id) return p;
      const next = { ...p, ...patch };
      if (patch.typeId) next.typeLabel = typeLabel(patch.typeId);
      return next;
    }),
  };
}

export function removeProblem(lib: Library, id: string): Library {
  return { ...lib, problems: lib.problems.filter((p) => p.id !== id) };
}

export function clearLibrary(): Library {
  return emptyLibrary();
}

// ---------- 统计 ----------
export interface TypeStat {
  typeId: string;
  typeLabel: string;
  asked: number;
  problems: number;
  lastAskedAt: number;
}

export function typeStats(lib: Library): TypeStat[] {
  const map = new Map<string, TypeStat>();
  for (const p of lib.problems) {
    const cur = map.get(p.typeId) ?? {
      typeId: p.typeId,
      typeLabel: p.typeLabel,
      asked: 0,
      problems: 0,
      lastAskedAt: 0,
    };
    cur.asked += p.askedCount;
    cur.problems += 1;
    cur.lastAskedAt = Math.max(cur.lastAskedAt, p.lastAskedAt);
    map.set(p.typeId, cur);
  }
  return [...map.values()].sort(
    (a, b) => b.asked - a.asked || b.problems - a.problems || a.typeLabel.localeCompare(b.typeLabel),
  );
}

export function librarySummary(lib: Library): { problems: number; asked: number; topType: TypeStat | null } {
  const asked = lib.problems.reduce((s, p) => s + p.askedCount, 0);
  const stats = typeStats(lib);
  return { problems: lib.problems.length, asked, topType: stats[0] ?? null };
}

// ---------- 导出 / 导入 ----------
export function exportLibrary(lib: Library): string {
  return JSON.stringify(lib, null, 2);
}

export function parseLibrary(text: string): Library | string {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return "不是合法 JSON";
  }
  const o = raw as Library;
  if (!o || typeof o !== "object") return "JSON 顶层不是对象";
  if (o.version !== 1) return "version 必须为 1";
  if (!Array.isArray(o.problems)) return "缺少 problems 数组";
  for (const p of o.problems) {
    if (!p || typeof p.id !== "string" || !p.circuit || !Array.isArray(p.circuit.components)) {
      return "存在缺少 id / circuit 的题目记录";
    }
    if (typeof p.askedCount !== "number" || typeof p.typeId !== "string") {
      return "题目记录缺少 askedCount / typeId 字段";
    }
  }
  return { version: 1, problems: capProblems(o.problems) };
}

// 导入合并：同指纹累加次数，保留本地已有的标题/错因/掌握度
export function mergeLibraries(local: Library, incoming: Library): { library: Library; added: number; merged: number } {
  let problems = [...local.problems];
  let added = 0;
  let merged = 0;
  for (const inc of incoming.problems) {
    const idx = problems.findIndex((p) => p.id === inc.id);
    if (idx >= 0) {
      const cur = problems[idx];
      problems[idx] = {
        ...cur,
        askedCount: Math.max(cur.askedCount, inc.askedCount),
        practiceCount: Math.max(cur.practiceCount, inc.practiceCount),
        lastAskedAt: Math.max(cur.lastAskedAt, inc.lastAskedAt),
        image: cur.image ?? inc.image,
        question: cur.question || inc.question,
        note: cur.note || inc.note,
        title: cur.title || inc.title,
      };
      merged++;
    } else {
      problems.push(inc);
      added++;
    }
  }
  problems = capProblems(problems);
  problems.sort((a, b) => b.lastAskedAt - a.lastAskedAt);
  return { library: { ...local, problems }, added, merged };
}

// ---------- localStorage（浏览器） ----------
export function loadLibrary(): Library {
  if (typeof localStorage === "undefined") return emptyLibrary();
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (!raw) return emptyLibrary();
    const parsed = parseLibrary(raw);
    if (typeof parsed === "string") return emptyLibrary();
    return parsed;
  } catch {
    return emptyLibrary();
  }
}

export interface SaveResult {
  ok: boolean;
  stored: number;
  droppedImages: number;
  droppedProblems: number;
  error?: string;
}

export function saveLibrary(lib: Library): SaveResult {
  if (typeof localStorage === "undefined") {
    return { ok: false, stored: lib.problems.length, droppedImages: 0, droppedProblems: 0, error: "当前环境没有 localStorage" };
  }
  const attempt = (l: Library) => {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(l));
  };
  try {
    attempt(lib);
    return { ok: true, stored: lib.problems.length, droppedImages: 0, droppedProblems: 0 };
  } catch {
    // 1) 先去掉缩略图重试
    const noImg: Library = { ...lib, problems: lib.problems.map((p) => ({ ...p, image: undefined })) };
    try {
      attempt(noImg);
      return { ok: true, stored: noImg.problems.length, droppedImages: lib.problems.filter((p) => p.image).length, droppedProblems: 0 };
    } catch {
      // 2) 再按“已掌握 → 问得少”淘汰一半旧题
      const keep = [...lib.problems]
        .sort((a, b) => Number(a.mastery === 2) - Number(b.mastery === 2) || b.askedCount - a.askedCount)
        .slice(0, Math.max(20, Math.floor(lib.problems.length / 2)));
      const trimmed: Library = { ...lib, problems: keep };
      try {
        attempt(trimmed);
        return {
          ok: true, stored: keep.length,
          droppedImages: lib.problems.filter((p) => p.image).length,
          droppedProblems: lib.problems.length - keep.length,
        };
      } catch (e) {
        return {
          ok: false, stored: 0,
          droppedImages: 0, droppedProblems: lib.problems.length,
          error: (e as Error).message,
        };
      }
    }
  }
}
