import type { SolveOutcome } from "../engine/readings";

export type Tab = "bench" | "book" | "answer";

export function StatusBar(props: {
  compCount: number;
  netCount: number;
  uncertainCount: number;
  issueCount: number;
  result: SolveOutcome;
  acMode?: boolean;
  tab: Tab;
  onTab: (t: Tab) => void;
  bookCount: number;
  bookAsked: number;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onShare: () => void;
}) {
  const { result, issueCount, uncertainCount } = props;

  const stateBadge =
    issueCount > 0 || !result.ok
      ? {
          cls: "bg-red-900/60 text-red-200 border-red-500/60",
          dot: "bg-red-400",
          text: issueCount > 0 ? `校验不通过 · ${issueCount} 处` : "无法求解",
        }
      : uncertainCount > 0
        ? {
            cls: "bg-amber-900/50 text-amber-200 border-amber-500/60",
            dot: "bg-amber-400",
            text: `待确认 ${uncertainCount} 处`,
          }
        : {
            cls: "bg-emerald-900/50 text-emerald-200 border-emerald-500/60",
            dot: "bg-emerald-400",
            text: `求解完成 · ${result.timeMs.toFixed(2)} ms${
              result.iterations > 0 ? ` · 牛顿 ${result.iterations} 次` : ""
            }`,
          };

  const tabBtn = (t: Tab, label: string) => (
    <button
      onClick={() => props.onTab(t)}
      className={`px-2 py-0.5 border text-[11px] shrink-0 ${
        props.tab === t
          ? "bg-neutral-100 text-neutral-900 border-neutral-100 font-semibold"
          : "border-neutral-600 text-neutral-300 hover:border-neutral-400"
      }`}
    >
      {label}
    </button>
  );

  return (
    <header className="flex flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-1 px-2.5 sm:px-3 py-1.5 min-h-10 bg-[#232a26] text-neutral-100 text-xs shrink-0">
      <span className="font-semibold tracking-wide text-xs sm:text-sm shrink-0">
        电路探针 <span className="hidden sm:inline">Probe</span>
      </span>

      <div className="flex gap-1 shrink-0">
        {tabBtn("bench", "实验台")}
        {tabBtn("book", `错题本 ${props.bookCount}`)}
        {tabBtn("answer", "给答案")}
      </div>

      <span className="hidden lg:inline text-neutral-500">|</span>
      <span className="hidden lg:inline text-neutral-300 shrink-0">
        元件 {props.compCount} · 节点 {props.netCount}
      </span>

      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 border text-[11px] shrink-0 ${stateBadge.cls}`}
        title={!result.ok ? result.message : undefined}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${stateBadge.dot}`} />
        <span className="truncate max-w-[140px] sm:max-w-none">{stateBadge.text}</span>
      </span>

      <span className="hidden md:inline text-[11px] text-sky-300 shrink-0">
        内核 {props.acMode ? "相量法（交流）" : "CircuitJS1"}
      </span>

      <div className="flex items-center gap-1 ml-auto shrink-0">
        {props.tab === "bench" && (
          <>
            <button
              onClick={props.onUndo}
              disabled={!props.canUndo}
              title="撤销 (Ctrl+Z)"
              className="px-1.5 py-0.5 border border-neutral-600 text-[11px] text-neutral-200 hover:bg-neutral-700 disabled:opacity-35 disabled:hover:bg-transparent"
            >
              撤销
            </button>
            <button
              onClick={props.onRedo}
              disabled={!props.canRedo}
              title="重做 (Ctrl+Shift+Z)"
              className="px-1.5 py-0.5 border border-neutral-600 text-[11px] text-neutral-200 hover:bg-neutral-700 disabled:opacity-35 disabled:hover:bg-transparent"
            >
              重做
            </button>
            <button
              onClick={props.onShare}
              title="复制带 #c= 网表的分享链接，对方点开直接复现同一电路"
              className="px-1.5 py-0.5 border border-sky-500/70 bg-sky-900/40 text-[11px] text-sky-200 hover:bg-sky-800/60"
            >
              分享
            </button>
          </>
        )}
        <span className="hidden xl:inline text-neutral-400 ml-2">
          累计被问 {props.bookAsked} 次
        </span>
      </div>
    </header>
  );
}
