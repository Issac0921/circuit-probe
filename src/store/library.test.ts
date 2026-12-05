import { describe, it, expect } from "vitest";
import {
  MAX_PROBLEMS, autoTitle, capProblems, circuitFingerprint, emptyLibrary, exportLibrary,
  librarySummary, mergeLibraries, parseLibrary, recordAsked, recordPractice, removeProblem,
  typeStats, updateProblem, type ProblemRecord,
} from "./library";
import { SAMPLES } from "../engine/samples";
import type { CircuitFile } from "../engine/types";

const clone = (c: CircuitFile): CircuitFile => structuredClone(c);

describe("网表指纹（同题识别）", () => {
  it("节点改名、元件顺序变化 → 同一道题", () => {
    const a = clone(SAMPLES[8].circuit);
    const b = clone(SAMPLES[8].circuit);
    // b：把节点全部改名，元件顺序倒过来
    const map: Record<string, string> = { ncc: "VCC", nb: "B", nc: "C", "0": "gnd" };
    b.groundNet = "gnd";
    b.nets = b.nets.map((n) => ({ ...n, id: map[n.id] ?? n.id }));
    b.components = b.components
      .map((c) => ({ ...c, pins: c.pins.map((p) => ({ ...p, net: map[p.net] ?? p.net })) }))
      .reverse();
    expect(circuitFingerprint(a)).toBe(circuitFingerprint(b));
  });

  it("数值不同 → 不同题", () => {
    const a = clone(SAMPLES[8].circuit);
    const b = clone(SAMPLES[8].circuit);
    b.components = b.components.map((c) => (c.id === "Rc" ? { ...c, value: "4.7k" } : c));
    expect(circuitFingerprint(a)).not.toBe(circuitFingerprint(b));
  });

  it("相同参数的不同写法（1e-14 vs 0.00000000000001）→ 同一道题", () => {
    const a = clone(SAMPLES[6].circuit);
    const b = clone(SAMPLES[6].circuit);
    b.components = b.components.map((c) => (c.id === "D1" ? { ...c, value: "Is=1e-14 n=1" } : c));
    expect(circuitFingerprint(a)).toBe(circuitFingerprint(b));
  });
});

describe("记录与统计", () => {
  it("同一道题再记一次：次数累加、不新增", () => {
    let lib = emptyLibrary();
    const first = recordAsked(lib, SAMPLES[8].circuit, { at: 1000 });
    lib = first.library;
    expect(first.isNew).toBe(true);
    const second = recordAsked(lib, SAMPLES[8].circuit, { at: 2000 });
    expect(second.isNew).toBe(false);
    expect(second.library.problems).toHaveLength(1);
    expect(second.record.askedCount).toBe(2);
    expect(second.record.lastAskedAt).toBe(2000);
  });

  it("题型统计按被问次数降序，并给出总览", () => {
    let lib = emptyLibrary();
    for (let i = 0; i < 3; i++) lib = recordAsked(lib, SAMPLES[8].circuit).library; // 三极管放大 ×3
    lib = recordAsked(lib, SAMPLES[0].circuit).library;                            // 分压 ×1
    lib = recordAsked(lib, SAMPLES[0].circuit).library;                            // 分压 ×2
    const stats = typeStats(lib);
    expect(stats[0].asked).toBe(3);
    expect(stats[0].typeId).toBe("bjt-amp");
    expect(stats[1].typeLabel).toBe("电阻分压");
    const sum = librarySummary(lib);
    expect(sum.problems).toBe(2);
    expect(sum.asked).toBe(5);
    expect(sum.topType?.typeId).toBe("bjt-amp");
  });

  it("题目原文/标题/错因可编辑，掌握度可更新", () => {
    let lib = recordAsked(emptyLibrary(), SAMPLES[8].circuit).library;
    const id = lib.problems[0].id;
    lib = updateProblem(lib, id, { title: "模电作业 3.12", question: "求静态工作点", note: "把 β 当成 1 用了", mastery: 2 });
    const p = lib.problems[0];
    expect(p.title).toBe("模电作业 3.12");
    expect(p.question).toContain("静态工作点");
    expect(p.note).toContain("β");
    expect(p.mastery).toBe(2);
    lib = removeProblem(lib, id);
    expect(lib.problems).toHaveLength(0);
  });

  it("再做一次：practiceCount+1，未掌握 → 复习中", () => {
    let lib = recordAsked(emptyLibrary(), SAMPLES[7].circuit).library;
    const id = lib.problems[0].id;
    expect(lib.problems[0].mastery).toBe(0);
    lib = recordPractice(lib, id);
    expect(lib.problems[0].practiceCount).toBe(1);
    expect(lib.problems[0].mastery).toBe(1);
  });

  it("自动标题带题型与关键元件", () => {
    const t = autoTitle(SAMPLES[9].circuit);
    expect(t).toContain("三极管");
    expect(t).toContain("Q1");
  });
});

describe("上限与导入导出", () => {
  const fake = (i: number, mastery: 0 | 1 | 2 = 0): ProblemRecord => ({
    id: `id${i}`, title: `p${i}`, question: "", typeId: "resistor-divider", typeLabel: "电阻分压",
    tags: [], reasons: [], circuit: clone(SAMPLES[0].circuit), askedCount: i, practiceCount: 0,
    mastery, note: "", createdAt: i, lastAskedAt: i,
  });

  it(`上限 ${MAX_PROBLEMS} 题：先淘汰已掌握且问得最少的`, () => {
    const list: ProblemRecord[] = [];
    for (let i = 0; i < MAX_PROBLEMS + 5; i++) list.push(fake(i));
    list[0].mastery = 2; // 已掌握，问得最少 → 先淘汰
    list[1].mastery = 2;
    const out = capProblems(list);
    expect(out).toHaveLength(MAX_PROBLEMS);
    expect(out.some((p) => p.id === "id0")).toBe(false);
    expect(out.some((p) => p.id === "id1")).toBe(false);
  });

  it("导出再导入：字段完整、非法输入报错", () => {
    const lib = recordAsked(emptyLibrary(), SAMPLES[10].circuit).library;
    const text = exportLibrary(lib);
    const back = parseLibrary(text);
    expect(typeof back).toBe("object");
    if (typeof back === "string") return;
    expect(back.problems[0].typeId).toBe("diode-clamp");
    expect(parseLibrary("not json")).toBe("不是合法 JSON");
    expect(typeof parseLibrary('{"version":2,"problems":[]}')).toBe("string");
    expect(typeof parseLibrary('{"version":1,"problems":[{"id":"x"}]}')).toBe("string");
  });

  it("合并：同题次数取较大，不重复堆题", () => {
    const a = recordAsked(emptyLibrary(), SAMPLES[0].circuit, { at: 10 });
    const b = recordAsked(emptyLibrary(), SAMPLES[0].circuit, { at: 20 });
    const c = recordAsked(emptyLibrary(), SAMPLES[1].circuit, { at: 30 });
    const merged = mergeLibraries(a.library, b.library);
    expect(merged.merged).toBe(1);
    expect(merged.added).toBe(0);
    expect(merged.library.problems).toHaveLength(1);
    const merged2 = mergeLibraries(a.library, c.library);
    expect(merged2.added).toBe(1);
    expect(merged2.library.problems).toHaveLength(2);
  });
});
