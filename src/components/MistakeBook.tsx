// 错题本页签：题型统计 + 题目清单（题目与题型可编辑、可再做一次、可导出/导入）
import { useMemo, useRef, useState } from "react";
import type { CircuitFile } from "../engine/types";
import { TYPE_CATALOG } from "../engine/classify";
import {
  MASTERY_LABEL,
  exportLibrary,
  librarySummary,
  mergeLibraries,
  parseLibrary,
  removeProblem,
  typeStats,
  updateProblem,
  type Library,
  type Mastery,
  type ProblemRecord,
} from "../store/library";

function fmtTime(ts: number): string {
  if (!ts) return "—";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const MASTERY_STYLE: Record<Mastery, string> = {
  0: "bg-white text-red-700 border-red-300",
  1: "bg-amber-50 text-amber-800 border-amber-400",
  2: "bg-emerald-50 text-emerald-800 border-emerald-500",
};

export function MistakeBook(props: {
  library: Library;
  onChange: (lib: Library) => void;
  onPractice: (rec: ProblemRecord) => void;
  onBack: () => void;
}) {
  const { library } = props;
  const [typeFilter, setTypeFilter] = useState<string | "all">("all");
  const [masteryFilter, setMasteryFilter] = useState<Mastery | "all">("all");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"asked" | "recent">("asked");
  const [openId, setOpenId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const stats = useMemo(() => typeStats(library), [library]);
  const summary = useMemo(() => librarySummary(library), [library]);
  const maxAsked = Math.max(1, ...stats.map((s) => s.asked));

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = library.problems.filter((p) => {
      if (typeFilter !== "all" && p.typeId !== typeFilter) return false;
      if (masteryFilter !== "all" && p.mastery !== masteryFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.question.toLowerCase().includes(q) ||
        p.note.toLowerCase().includes(q) ||
        p.typeLabel.toLowerCase().includes(q)
      );
    });
    return out.sort((a, b) =>
      sortBy === "asked"
        ? b.askedCount - a.askedCount || b.lastAskedAt - a.lastAskedAt
        : b.lastAskedAt - a.lastAskedAt,
    );
  }, [library, typeFilter, masteryFilter, query, sortBy]);

  const set = (next: Library) => props.onChange(next);

  const doExport = () => {
    const blob = new Blob([exportLibrary(library)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const d = new Date();
    a.href = url;
    a.download = `错题本_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMsg(`已导出 ${library.problems.length} 题`);
  };

  const doImport = async (f: File) => {
    const text = await f.text();
    const parsed = parseLibrary(text);
    if (typeof parsed === "string") {
      setMsg(`导入失败：${parsed}`);
      return;
    }
    const merged = mergeLibraries(library, parsed);
    set(merged.library);
    setMsg(`导入完成：新增 ${merged.added} 题，合并 ${merged.merged} 题`);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#eceee9]">
      <div className="max-w-5xl mx-auto p-3 space-y-3">
        {/* 概览 */}
        <section className="bg-white border border-neutral-300 p-3">
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <h1 className="text-sm font-semibold text-neutral-800">错题本</h1>
            <span className="text-xs text-neutral-600">
              题库 <b className="text-base">{summary.problems}</b> 题 · 累计被问{" "}
              <b className="text-base">{summary.asked}</b> 次
            </span>
            {summary.topType && (
              <span className="text-xs text-neutral-600">
                最常考：<b>{summary.topType.typeLabel}</b>（{summary.topType.asked} 次 /{" "}
                {summary.topType.problems} 题）
              </span>
            )}
            <div className="ml-auto flex gap-1 text-[11px]">
              <button onClick={props.onBack} className="px-2 py-1 border border-neutral-400 hover:border-neutral-600">
                回实验台
              </button>
              <button onClick={doExport} className="px-2 py-1 border border-neutral-400 hover:border-neutral-600">
                导出 JSON
              </button>
              <button onClick={() => fileRef.current?.click()} className="px-2 py-1 border border-neutral-400 hover:border-neutral-600">
                导入 JSON
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void doImport(f);
                  e.target.value = "";
                }}
              />
            </div>
          </div>
          {msg && <p className="mt-1 text-[11px] text-sky-800">{msg}</p>}
        </section>

        {/* 题型统计 */}
        <section className="bg-white border border-neutral-300">
          <div className="px-3 py-2 border-b border-neutral-200 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-neutral-700">题型统计（按被问次数排序）</h2>
            <button
              onClick={() => setTypeFilter("all")}
              className={`text-[11px] ${typeFilter === "all" ? "text-neutral-400" : "underline text-sky-800"}`}
            >
              清除筛选
            </button>
          </div>
          {stats.length === 0 ? (
            <p className="px-3 py-6 text-xs text-neutral-500 leading-relaxed">
              还没有记录。回实验台载入一道题（样本 / 识别 / 手绘都算），或点左栏「记入错题本」。
            </p>
          ) : (
            <div className="divide-y divide-neutral-200">
              {stats.map((s) => (
                <button
                  key={s.typeId}
                  onClick={() => setTypeFilter(typeFilter === s.typeId ? "all" : s.typeId)}
                  className={`w-full text-left px-3 py-2 hover:bg-sky-50 ${
                    typeFilter === s.typeId ? "bg-sky-50" : ""
                  }`}
                >
                  <div className="flex items-baseline gap-2 text-xs">
                    <span className="font-semibold text-neutral-800">{s.typeLabel}</span>
                    <span className="text-neutral-500">
                      {s.problems} 题 · 共 {s.asked} 次
                    </span>
                    <span className="ml-auto text-neutral-400">最近 {fmtTime(s.lastAskedAt)}</span>
                  </div>
                  <div className="mt-1 h-1.5 bg-neutral-200">
                    <div
                      className="h-full bg-sky-700"
                      style={{ width: `${Math.max(4, (s.asked / maxAsked) * 100)}%` }}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* 筛选 */}
        <section className="bg-white border border-neutral-300 p-2 flex flex-wrap items-center gap-2 text-[11px]">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜题目 / 错因 / 题型"
            className="border border-neutral-300 px-2 py-1 w-56"
          />
          <div className="flex border border-neutral-300">
            {(["all", 0, 1, 2] as const).map((m) => (
              <button
                key={String(m)}
                onClick={() => setMasteryFilter(m)}
                className={`px-2 py-1 ${masteryFilter === m ? "bg-neutral-800 text-white" : ""}`}
              >
                {m === "all" ? "全部" : MASTERY_LABEL[m]}
              </button>
            ))}
          </div>
          <div className="flex border border-neutral-300">
            {(["asked", "recent"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSortBy(s)}
                className={`px-2 py-1 ${sortBy === s ? "bg-neutral-800 text-white" : ""}`}
              >
                {s === "asked" ? "按被问次数" : "按最近"}
              </button>
            ))}
          </div>
          <span className="text-neutral-400">共 {list.length} 题</span>
        </section>

        {/* 题目清单 */}
        <section className="space-y-2">
          {list.map((p) => {
            const open = openId === p.id;
            return (
              <article key={p.id} className="bg-white border border-neutral-300">
                <div className="flex items-start gap-2 p-2">
                  {p.image ? (
                    <img src={p.image} alt="题目" className="w-16 h-16 object-cover border border-neutral-300 shrink-0" />
                  ) : (
                    <div className="w-16 h-16 border border-dashed border-neutral-300 shrink-0 grid place-items-center text-[10px] text-neutral-400">
                      无图
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 border text-[10px] shrink-0 ${
                          p.mastery === 2
                            ? "border-emerald-500 text-emerald-800 bg-emerald-50"
                            : p.mastery === 1
                              ? "border-amber-400 text-amber-800 bg-amber-50"
                              : "border-neutral-400 text-neutral-700"
                        }`}
                      >
                        {p.typeLabel}
                      </span>
                      <span className="text-[11px] text-neutral-500 shrink-0">被问 {p.askedCount} 次</span>
                      <span className="text-[11px] text-neutral-400 shrink-0">再做 {p.practiceCount} 次</span>
                      <span className="ml-auto text-[10px] text-neutral-400 shrink-0">{fmtTime(p.lastAskedAt)}</span>
                    </div>
                    <input
                      value={p.title}
                      onChange={(e) => set(updateProblem(library, p.id, { title: e.target.value }))}
                      className="mt-1 w-full text-xs font-semibold border border-transparent hover:border-neutral-300 focus:border-neutral-400 px-1 py-0.5"
                    />
                    {p.question && !open && (
                      <p className="text-[11px] text-neutral-600 line-clamp-2 px-1">{p.question}</p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px]">
                      {([0, 1, 2] as Mastery[]).map((m) => (
                        <button
                          key={m}
                          onClick={() => set(updateProblem(library, p.id, { mastery: m }))}
                          className={`px-1.5 py-0.5 border ${
                            p.mastery === m ? MASTERY_STYLE[m] : "border-neutral-300 text-neutral-500"
                          }`}
                        >
                          {MASTERY_LABEL[m]}
                        </button>
                      ))}
                      <button
                        onClick={() => props.onPractice(p)}
                        className="ml-2 px-2 py-0.5 bg-[#232a26] text-white hover:bg-neutral-700"
                      >
                        再做一次
                      </button>
                      <button onClick={() => setOpenId(open ? null : p.id)} className="px-2 py-0.5 border border-neutral-400">
                        {open ? "收起" : "题目 / 错因"}
                      </button>
                      <button
                        onClick={() => {
                          if (confirm(`删除「${p.title}」？`)) set(removeProblem(library, p.id));
                        }}
                        className="ml-auto px-2 py-0.5 text-red-700 border border-red-300 hover:bg-red-50"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
                {open && (
                  <div className="border-t border-neutral-200 p-2 space-y-2 bg-[#fafaf8]">
                    <label className="block text-[11px] text-neutral-500">
                      题目原文
                      <textarea
                        value={p.question}
                        onChange={(e) => set(updateProblem(library, p.id, { question: e.target.value }))}
                        rows={3}
                        placeholder="把题干/已知条件贴进来，下次复习一眼能看懂"
                        className="mt-0.5 w-full border border-neutral-300 px-2 py-1 text-xs"
                      />
                    </label>
                    <label className="block text-[11px] text-neutral-500">
                      错因 / 提醒
                      <textarea
                        value={p.note}
                        onChange={(e) => set(updateProblem(library, p.id, { note: e.target.value }))}
                        rows={2}
                        placeholder="例如：把 β 当成 1 用了；忘记二极管导通压降"
                        className="mt-0.5 w-full border border-neutral-300 px-2 py-1 text-xs"
                      />
                    </label>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <label className="flex items-center gap-1 text-neutral-500">
                        题型
                        <select
                          value={p.typeId}
                          onChange={(e) => set(updateProblem(library, p.id, { typeId: e.target.value }))}
                          className="border border-neutral-300 px-1 py-0.5"
                        >
                          {TYPE_CATALOG.map((t) => (
                            <option key={t.id} value={t.id}>{t.label}</option>
                          ))}
                        </select>
                      </label>
                      <span className="text-neutral-400">第一次记录 {fmtTime(p.createdAt)}</span>
                      <span className="text-neutral-400">网表指纹 {p.id}</span>
                      {p.reasons.length > 0 && (
                        <span className="text-neutral-500">判定依据：{p.reasons.join("；")}</span>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
          {library.problems.length > 0 && list.length === 0 && (
            <p className="text-xs text-neutral-500 bg-white border border-neutral-300 p-3">
              没有符合筛选条件的题，换个题型或掌握度看看。
            </p>
          )}
        </section>

        <p className="text-[10px] text-neutral-400 leading-relaxed">
          数据只存在本机浏览器（localStorage，键 {`probe.mistakes.v1`}）。同一张网表（忽略节点名与元件顺序）自动合并为一道题；
          上限 200 题，超出时先淘汰「已掌握且问得最少」的。换电脑用导出 / 导入 JSON。
        </p>
      </div>
    </div>
  );
}

// 供 App 复用：把题目记录里的网表取出来（点“再做一次”时载入）
export function recordCircuit(rec: ProblemRecord): CircuitFile {
  return structuredClone(rec.circuit);
}
