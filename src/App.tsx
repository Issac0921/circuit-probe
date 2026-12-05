import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CircuitFile, ComponentPlacement, ComponentType } from "./engine/types";
import { solveDC } from "./engine/simulate";
import type { SolveOutcome } from "./engine/readings";
import { simulate } from "./engine/simulate";
import { validateCircuit } from "./engine/validate";
import { classifyCircuit } from "./engine/classify";
import { isNonlinear } from "./engine/nonlinear";
import { formatEditableValue, formatSI, parseComponentValue } from "./engine/units";
import { SAMPLES } from "./engine/samples";
import { SAMPLE_IMAGES } from "./recognition/sampleImages";
import type { LayoutMode, Pt } from "./engine/layout";
import { computeStandardSchematic } from "./engine/standardSchematic";
import { placementsOf, stagingSpot } from "./engine/handwire";
import { toSpiceNetlist } from "./engine/spice";
import { StatusBar, type Tab } from "./components/StatusBar";
import { LeftPanel } from "./components/LeftPanel";
import { SchematicCanvas, placeComponent, rotateComponent } from "./components/SchematicCanvas";
import { RightPanel } from "./components/RightPanel";
import { PropertyPanel } from "./components/PropertyPanel";
import { MistakeBook } from "./components/MistakeBook";
import { AnswerPanel } from "./components/AnswerPanel";
import { SketchPad } from "./components/SketchPad";
import {
  librarySummary,
  loadLibrary,
  recordAsked,
  recordPractice,
  saveLibrary,
  type Library,
} from "./store/library";
import { makeThumb } from "./store/thumb";
import { ensureGround } from "./engine/ground";
import { hasAcSource, isAcSource } from "./engine/ac";
import { decodeCircuitShare, encodeCircuitShare } from "./store/share";
import { downloadLabReport } from "./store/reportExport";

export type Selection = { kind: "comp" | "net"; id: string } | null;

const LS_KEY = "probe.circuit.v1";
const MAX_HISTORY = 40;

function loadInitial(): CircuitFile {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CircuitFile;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.components)) {
        return syncNets(ensureGround(parsed).circuit);
      }
    }
  } catch {
    /* localStorage 损坏时回退到样本 */
  }
  return structuredClone(SAMPLES[0].circuit);
}

function syncNets(c: CircuitFile): CircuitFile {
  const used = new Set<string>([c.groundNet]);
  for (const comp of c.components) for (const p of comp.pins) used.add(p.net);
  const nameOf = new Map(c.nets.map((n) => [n.id, n.name]));
  const layout = { ...(c.layout ?? {}) };
  for (const id of Object.keys(layout)) {
    if (!c.components.some((x) => x.id === id)) delete layout[id];
  }
  // 元件被删掉后，挂在它端口上的手绘导线一并作废（否则会在画面上留下没有主人的线）
  const live = new Set(c.components.map((x) => x.id));
  const wires = (c.sketchWires ?? []).filter(
    (w) => live.has(w.a.id) && (!w.b || live.has(w.b.id)) && w.pts.length >= 2,
  );
  return {
    ...c,
    nets: [...used].map((id) => ({
      id,
      name: nameOf.get(id) ?? (id === c.groundNet ? "地" : undefined),
      junctions: c.nets.find((n) => n.id === id)?.junctions ?? [],
    })),
    layout: Object.keys(layout).length > 0 ? layout : undefined,
    sketchWires: wires.length > 0 ? wires : undefined,
  };
}

export default function App() {
  const [circuit, setCircuitRaw] = useState<CircuitFile>(loadInitial);
  const [past, setPast] = useState<CircuitFile[]>([]);
  const [future, setFuture] = useState<CircuitFile[]>([]);
  const lastPushRef = useRef<{ time: number; count: number }>({ time: 0, count: 0 });

  const [selection, setSelection] = useState<Selection>(null);
  const [showSketch, setShowSketch] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [questionText, setQuestionText] = useState("");
  const [sampleAnswer, setSampleAnswer] = useState<string | null>(SAMPLES[0].answer);
  const [tab, setTab] = useState<Tab>("bench");
  const [mobileTab, setMobileTab] = useState<"probe" | "load" | "prop">("probe");
  // 默认「标准输出 (auto)」：拓扑唯一确定电路图，杜绝拖动错位
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("auto");
  const [showValues, setShowValues] = useState(false);

  const [library, setLibrary] = useState<Library>(loadLibrary);
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);
  const libraryRef = useRef(library);
  libraryRef.current = library;

  const say = useCallback((msg: string) => {
    setFlash(msg);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 3600);
  }, []);

  const setCircuit = useCallback((nextRaw: CircuitFile) => {
    // 参考地悬空（图里没画接地符号）时自动补一个参考点，否则整图会被判「地没接东西」而拦下
    const grounded = ensureGround(nextRaw);
    const next = syncNets(grounded.circuit);
    if (grounded.fix) {
      say(`已自动把「${grounded.fix.reason}」接为参考地 0 V —— 图里没有接地符号，但参考地必须有连接`);
    }
    setCircuitRaw((prev) => {
      const now = Date.now();
      const sameStructure =
        prev.components.length === next.components.length &&
        now - lastPushRef.current.time < 350 &&
        lastPushRef.current.count === prev.components.length;
      if (!sameStructure) {
        setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), prev]);
        setFuture([]);
      }
      lastPushRef.current = { time: now, count: next.components.length };
      return next;
    });
  }, [say]);

  const resetCircuit = useCallback((nextRaw: CircuitFile) => {
    const next = syncNets(ensureGround(nextRaw).circuit);
    setCircuitRaw((prev) => {
      setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), prev]);
      setFuture([]);
      lastPushRef.current = { time: 0, count: next.components.length };
      return next;
    });
  }, []);

  /**
   * 进入手绘接线模式：把画布「此刻看到的坐标」锁进 circuit.layout。
   * 只改视觉坐标，不碰连接关系，所以不占撤销栈；切过去的一瞬间画面完全不动。
   */
  const enterFreeMode = useCallback((placements: Record<string, ComponentPlacement>) => {
    setLayoutMode("free");
    if (!placements || Object.keys(placements).length === 0) return;
    setCircuitRaw((prev) => {
      const same =
        !!prev.layout &&
        Object.keys(placements).every((id) => {
          const a = prev.layout?.[id];
          const b = placements[id];
          return a && a.x === b.x && a.y === b.y && (a.rot ?? 0) === (b.rot ?? 0);
        });
      return same ? prev : { ...prev, layout: { ...(prev.layout ?? {}), ...placements } };
    });
  }, []);

  const undo = useCallback(() => {
    setPast((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1];
      setCircuitRaw((cur) => {
        setFuture((f) => [cur, ...f.slice(0, MAX_HISTORY - 1)]);
        return prev;
      });
      return h.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setCircuitRaw((cur) => {
        setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), cur]);
        return next;
      });
      return f.slice(1);
    });
  }, []);

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  useEffect(() => {
    localStorage.setItem(LS_KEY, JSON.stringify(circuit));
  }, [circuit]);

  useEffect(() => {
    const res = saveLibrary(library);
    if (!res.ok) setFlash(`错题本保存失败：${res.error ?? "存储空间不足"}`);
    else if (res.droppedImages > 0 || res.droppedProblems > 0) {
      setFlash(`存储空间紧张：已丢弃 ${res.droppedImages} 张缩略图、${res.droppedProblems} 道旧题`);
    }
  }, [library]);

  const record = useCallback(
    (c: CircuitFile, opts: { markWrong?: boolean; title?: string; image?: string | null; question?: string } = {}) => {
      const ct = classifyCircuit(c, solveDC(c));
      const thumbSrc = opts.image === undefined ? image : opts.image;
      const finish = (thumb?: string) => {
        const res = recordAsked(libraryRef.current, c, {
          markWrong: opts.markWrong,
          title: opts.title,
          image: thumb,
          question: opts.question,
        });
        libraryRef.current = res.library;
        setLibrary(res.library);
        const word = res.isNew ? "已记入错题本" : `被问次数 → ${res.record.askedCount}`;
        say(`${word} · 题型「${ct.label}」`);
      };
      if (thumbSrc) void makeThumb(thumbSrc).then((t) => finish(t)).catch(() => finish(undefined));
      else finish(undefined);
    },
    [image, say],
  );

  const handleRename = useCallback(
    (oldId: string, newId: string) => {
      const esc = oldId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const senseRe = new RegExp(`(sense\\s*=\\s*)${esc}\\b`, "gi");
      const nextLayout = circuit.layout ? { ...circuit.layout } : undefined;
      if (nextLayout && nextLayout[oldId]) {
        nextLayout[newId] = nextLayout[oldId];
        delete nextLayout[oldId];
      }
      setCircuit({
        ...circuit,
        components: circuit.components.map((c) => {
          let val = c.value;
          if ((c.type === "H" || c.type === "F") && senseRe.test(val)) {
            val = val.replace(senseRe, `$1${newId}`);
          }
          return c.id === oldId ? { ...c, id: newId, value: val } : val !== c.value ? { ...c, value: val } : c;
        }),
        uncertain: circuit.uncertain.map((u) =>
          u.target === oldId ? { ...u, target: newId } : u,
        ),
        layout: nextLayout,
      });
      setSelection((sel) => (sel?.kind === "comp" && sel.id === oldId ? { kind: "comp", id: newId } : sel));
    },
    [circuit, setCircuit],
  );

  const handleSelect = useCallback((s: Selection) => {
    setSelection(s);
    if (s?.kind === "comp") setMobileTab("prop");
    else if (s?.kind === "net") setMobileTab("probe");
  }, []);

  // 演示深链：?img=1..6 / ?sample=1..19 / ?sel=Q1 / ?tab=book / ?mode=free（创建电路）
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const q = new URLSearchParams(window.location.search);
    if (q.get("tab") === "book") setTab("book");
    if (q.get("tab") === "answer") setTab("answer");
    // 优先解析 URL 分享链接 #c=...
    if (window.location.hash.includes("c=")) {
      const shared = decodeCircuitShare(window.location.hash);
      if (shared) {
        setCircuitRaw(syncNets(ensureGround(shared.circuit).circuit));
        setImage(null);
        setSampleAnswer(null);
        if (shared.selectedCompId) setSelection({ kind: "comp", id: shared.selectedCompId });
        say("已从分享链接载入电路");
        return;
      }
    }
    const n = Number(q.get("img"));
    if (n >= 1 && n <= SAMPLE_IMAGES.length) {
      const s = SAMPLE_IMAGES[n - 1];
      setCircuitRaw(syncNets(structuredClone(s.circuit)));
      setImage(s.image);
      setSampleAnswer(s.answer);
      record(s.circuit, { title: s.name, image: s.image });
      const sel = q.get("sel");
      if (sel) setSelection({ kind: "comp", id: sel });
      return;
    }
    const sn = Number(q.get("sample"));
    if (sn >= 1 && sn <= SAMPLES.length) {
      const s = SAMPLES[sn - 1];
      const free = q.get("mode") === "free" || q.get("mode") === "manual";
      const base = structuredClone(s.circuit);
      const c = free ? { ...base, layout: placementsOf(computeStandardSchematic(base).comps) } : base;
      setCircuitRaw(syncNets(c));
      if (free) setLayoutMode("free");
      setImage(null);
      setSampleAnswer(s.answer);
      record(s.circuit, { title: s.name });
      const sel = q.get("sel");
      if (sel) setSelection({ kind: "comp", id: sel });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 全局快捷键：Ctrl+Z / Ctrl+Shift+Z / Tab / ←→微调 / Delete / R（仅自由草图模式）/ Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tab !== "bench") return;
      const target = e.target as HTMLElement | null;
      const inField =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (inField) return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        if (inField) return;
        e.preventDefault();
        redo();
        return;
      }
      if (inField) return;

      if (e.key === "Escape") {
        setSelection(null);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selection?.kind === "comp") {
        e.preventDefault();
        setCircuit({
          ...circuit,
          components: circuit.components.filter((c) => c.id !== selection.id),
          uncertain: circuit.uncertain.filter((u) => u.target !== selection.id),
        });
        setSelection(null);
        return;
      }
      if ((e.key === "r" || e.key === "R") && selection?.kind === "comp" && layoutMode === "free") {
        e.preventDefault();
        setCircuit(rotateComponent(circuit, selection.id));
        return;
      }
      if (e.key === "Tab" && circuit.components.length > 0) {
        e.preventDefault();
        const ids = circuit.components.map((c) => c.id);
        const curIdx = selection?.kind === "comp" ? ids.indexOf(selection.id) : -1;
        const nextIdx = e.shiftKey
          ? (curIdx <= 0 ? ids.length - 1 : curIdx - 1)
          : (curIdx + 1) % ids.length;
        setSelection({ kind: "comp", id: ids[nextIdx] });
        return;
      }
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && selection?.kind === "comp") {
        const comp = circuit.components.find((c) => c.id === selection.id);
        if (!comp || isNonlinear(comp.type) || isAcSource(comp.value)) return;
        const parsed = parseComponentValue(comp.type, comp.value);
        if (!parsed.ok || parsed.num === 0) return;
        e.preventDefault();
        const step = e.shiftKey ? 1.25 : 1.05;
        const nextNum = e.key === "ArrowRight" ? parsed.num * step : parsed.num / step;
        const nextVal = formatEditableValue(nextNum, comp.type);
        setCircuit({
          ...circuit,
          components: circuit.components.map((c) =>
            c.id === comp.id ? { ...c, value: nextVal } : c,
          ),
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, circuit, selection, layoutMode, undo, redo, setCircuit]);

  // 候选 → 校验器（裁判）→ 仿真内核（CircuitJS1 / 自研 MNA）
  const issues = useMemo(() => validateCircuit(circuit), [circuit]);
  const sim = useMemo(() => {
    if (issues.length > 0) {
      const blocked: SolveOutcome = {
        ok: false,
        kind: "config",
        message: `校验未通过（${issues.length} 处）：${issues[0].message}`,
        targets: [...new Set(issues.map((i) => i.target))],
      };
      return { used: "circuitjs" as const, result: blocked, ac: undefined, note: undefined };
    }
    return simulate(circuit);
  }, [circuit, issues]);
  const result = sim.result;


  const uncertainTargets = new Set([
    ...circuit.uncertain.map((u) => u.target),
    ...circuit.components.filter((c) => c.confidence < 0.8).map((c) => c.id),
  ]);
  const uncertainCount = uncertainTargets.size;
  const book = useMemo(() => librarySummary(library), [library]);

  const practice = (id: string, c: CircuitFile, img?: string) => {
    resetCircuit(structuredClone(c));
    setImage(img ?? null);
    setQuestionText("");
    setSampleAnswer(null);
    setSelection(null);
    setLayoutMode("auto"); // 再做一次默认以标准输出渲染
    setTab("bench");
    setMobileTab("probe");
    const next = recordPractice(libraryRef.current, id);
    libraryRef.current = next;
    setLibrary(next);
  };

  const startFreeDraft = useCallback(() => {
    // 已经在创建电路里：什么都不动，免得把用户自己摆的位置覆盖回标准排版
    if (layoutMode === "free") {
      say("已经在「创建电路」：拖元件摆位置、按住端口拖出导线，画完点「优化图形」");
      return;
    }
    enterFreeMode(placementsOf(computeStandardSchematic(circuit).comps));
    say("已进入「创建电路」：拖元件任意摆位，按住端口拖出导线；画完点「优化图形」一键变教材图");
  }, [circuit, enterFreeMode, layoutMode, say]);

  /**
   * 加元件统一走这里：先把画面当前坐标锁进 layout 并切到「创建电路」，
   * 再放到一个不压住已有元件的空位——这样元件落在你眼前，直接就能按住端口拉线。
   */
  const lockFreePlacements = (base: CircuitFile): CircuitFile => {
    if (layoutMode === "free") return base;
    const locked = placementsOf(computeStandardSchematic(base).comps);
    enterFreeMode(locked);
    return { ...base, layout: { ...(base.layout ?? {}), ...locked } };
  };

  const addComponent = (type: ComponentType | "GND", at?: Pt, value?: string) => {
    if (type === "GND") {
      const net = selection?.kind === "net" ? selection.id : null;
      if (!net) {
        say("先点一根导线选中它，再点「地」把它设为参考地");
        return;
      }
      setCircuit({ ...circuit, groundNet: net });
      say(`已把 ${net} 设为参考地（0 V）`);
      return;
    }
    const base = lockFreePlacements(circuit);
    const next = placeComponent(base, type, at ?? stagingSpot(base));
    const added = next.components[next.components.length - 1];
    if (added && value) added.value = value; // 交流源等带初始参数的元件
    setCircuit(next);
    if (added) handleSelect({ kind: "comp", id: added.id });
    say(`已添加 ${added?.id ?? type}：拖它就能摆位置，按住端口拖出导线即可接线`);
  };

  const dropComponent = (type: ComponentType | "GND", at: Pt, netId?: string, value?: string) => {
    if (type === "GND") {
      if (!netId) {
        say("把「地」拖到某根导线上再松手");
        return;
      }
      setCircuit({ ...circuit, groundNet: netId });
      say(`已把 ${netId} 设为参考地（0 V）`);
      return;
    }
    const next = placeComponent(lockFreePlacements(circuit), type, at);
    const added = next.components[next.components.length - 1];
    if (added && value) added.value = value;
    setCircuit(next);
    if (added) handleSelect({ kind: "comp", id: added.id });
  };

  const exportSpice = () => {
    const text = toSpiceNetlist(circuit, { name: "probe" });
    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "probe.cir";
    a.click();
    URL.revokeObjectURL(url);
    say("已导出 probe.cir（ngspice 兼容网表）");
  };

  const shareCircuit = async () => {
    const hash = encodeCircuitShare(
      circuit,
      selection?.kind === "comp" ? selection.id : undefined,
    );
    const fullUrl = `${window.location.origin}${window.location.pathname}${hash}`;
    window.history.replaceState(null, "", hash);
    try {
      await navigator.clipboard.writeText(fullUrl);
      say("分享链接已复制（含 #c= 网表，对方打开即复现）");
    } catch {
      say("已更新地址栏分享链接（#c=），直接复制地址栏即可");
    }
  };

  const exportReport = () => {
    const svgEl = document.querySelector("svg[data-probe-schematic='1']") ?? document.querySelector("main svg, svg");
    const svgMarkup = svgEl ? svgEl.outerHTML : undefined;
    downloadLabReport({
      circuit,
      result,
      questionText,
      sampleAnswer,
      svgMarkup,
    });
    say("已导出 probe_report.html（打开按 Ctrl+P 可打印或存 PDF）");
  };

  const leftPanelEl = (
    <LeftPanel
      circuit={circuit}
      result={result}
      setCircuit={setCircuit}
      image={image}
      setImage={setImage}
      questionText={questionText}
      setQuestionText={setQuestionText}
      issues={issues}
      selection={selection}
      onSelect={handleSelect}
      setSampleAnswer={setSampleAnswer}
      onAddComponent={(t, v) => addComponent(t, undefined, v)}
      onOpenSketch={() => setShowSketch(true)}
      onEnterFreeDraw={startFreeDraft}
      onRecordProblem={(markWrong) => record(circuit, { markWrong, question: questionText })}
      onRecognized={(c, title) => record(c, { title, question: questionText })}
      onNewBlank={() => {
        resetCircuit({
          version: 1,
          components: [],
          nets: [{ id: "0", name: "地", junctions: [] }],
          groundNet: "0",
          uncertain: [],
          notes: "",
        });
        setImage(null);
        setQuestionText("");
        setSampleAnswer(null);
        // 新建空白 = 直接进「创建电路」：空画布上摆元件、拉线
        setLayoutMode("free");
        setSelection(null);
      }}
      onLoadSample={(i) => {
        resetCircuit(structuredClone(SAMPLES[i].circuit));
        setImage(null);
        setQuestionText("");
        setSampleAnswer(SAMPLES[i].answer);
        setSelection(null);
        setLayoutMode("auto");
        setMobileTab("probe");
        record(SAMPLES[i].circuit, { title: SAMPLES[i].name });
      }}
      savedFlash={flash}
    />
  );

  const rightPanelEl = (
    <RightPanel
      circuit={circuit}
      result={result}
      acResult={sim.ac ?? null}
      issues={issues}
      selection={selection}
      onSelect={handleSelect}
      sampleAnswer={sampleAnswer}
      onExportSpice={exportSpice}
      onExportReport={exportReport}
    />
  );

  const netBarEl = selection?.kind === "net" && (
    <div className="border-t border-neutral-300 bg-[#f7f8f5] px-3 py-2 flex flex-wrap items-center gap-3 text-xs">
      <span className="text-neutral-600">
        节点 <b>{selection.id === circuit.groundNet ? "地" : selection.id}</b>
      </span>
      <span className="text-neutral-500 font-mono">
        对地电压 {result.ok ? formatSI(result.nodeV.get(selection.id) ?? 0, "V") : "—"}
      </span>
      {selection.id !== circuit.groundNet && (
        <button
          onClick={() => {
            setCircuit({ ...circuit, groundNet: selection.id });
            say(`已把 ${selection.id} 设为参考地（0 V）`);
          }}
          className="border border-neutral-400 bg-white px-2 py-0.5 hover:border-neutral-600"
        >
          设为参考地
        </button>
      )}
      <button onClick={() => setSelection(null)} className="text-neutral-500 px-2 py-0.5">
        收起
      </button>
    </div>
  );

  return (
    <div className="h-screen flex flex-col overflow-hidden">
      <StatusBar
        acMode={hasAcSource(circuit)}
        compCount={circuit.components.length}
        netCount={circuit.nets.length}
        uncertainCount={uncertainCount}
        issueCount={issues.length}
        result={result}
        tab={tab}
        onTab={setTab}
        bookCount={book.problems}
        bookAsked={book.asked}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={undo}
        onRedo={redo}
        onShare={() => { void shareCircuit(); }}
      />

      {tab === "bench" && uncertainCount > 0 && (
        <div className="bg-amber-100 border-b border-amber-400 text-amber-900 px-3 py-1 text-xs shrink-0 flex items-center justify-between gap-2">
          <span>待确认 {uncertainCount} 处：识别结果尚未全部确认，读数仅供参考。</span>
          <button
            onClick={() => {
              const first = [...uncertainTargets][0];
              if (first) handleSelect({ kind: "comp", id: first });
            }}
            className="underline font-medium shrink-0"
          >
            去核对
          </button>
        </div>
      )}

      {tab === "book" ? (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <MistakeBook
            library={library}
            onChange={setLibrary}
            onPractice={(rec) => practice(rec.id, rec.circuit, rec.image)}
            onBack={() => setTab("bench")}
          />
        </div>
      ) : tab === "answer" ? (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <AnswerPanel
            circuit={circuit}
            result={result}
            image={image}
            setImage={setImage}
            questionText={questionText}
            setQuestionText={setQuestionText}
            sampleAnswer={sampleAnswer}
            onRecord={(markWrong) => record(circuit, { markWrong, question: questionText })}
            onBack={() => setTab("bench")}
          />
        </div>
      ) : (
        <>
          {/* 桌面端三栏工作台 */}
          <div className="hidden md:grid md:flex-1 md:min-h-0 md:grid-cols-[296px_minmax(0,1fr)_316px]">
            {leftPanelEl}
            <div className="flex-1 min-h-0 flex flex-col border-x border-neutral-300">
              <SchematicCanvas
                circuit={circuit}
                setCircuit={setCircuit}
                result={result}
                issues={issues}
                selection={selection}
                onSelect={handleSelect}
                mode={layoutMode}
                setMode={setLayoutMode}
                showValues={showValues}
                setShowValues={setShowValues}
                onDropComponent={dropComponent}
                onEnterFreeMode={enterFreeMode}
              />
              {selection?.kind === "comp" && (
                <PropertyPanel
                  circuit={circuit}
                  compId={selection.id}
                  setCircuit={setCircuit}
                  onRename={handleRename}
                  onClose={() => setSelection(null)}
                />
              )}
              {netBarEl}
            </div>
            {rightPanelEl}
          </div>

          {/* 移动端 / 抖音 9:16 竖屏布局 */}
          <div className="flex md:hidden flex-1 min-h-0 flex-col">
            <div className="h-[42vh] min-h-[240px] shrink-0 flex flex-col border-b border-neutral-300">
              <SchematicCanvas
                circuit={circuit}
                setCircuit={setCircuit}
                result={result}
                issues={issues}
                selection={selection}
                onSelect={handleSelect}
                mode={layoutMode}
                setMode={setLayoutMode}
                showValues={showValues}
                setShowValues={setShowValues}
                onDropComponent={dropComponent}
                onEnterFreeMode={enterFreeMode}
              />
            </div>
            <div className="grid grid-cols-3 border-b border-neutral-300 bg-white text-xs shrink-0">
              <button
                onClick={() => setMobileTab("probe")}
                className={`py-2 font-medium ${mobileTab === "probe" ? "bg-[#232a26] text-white" : "text-neutral-700"}`}
              >
                读数与波形{issues.length > 0 ? ` (${issues.length})` : ""}
              </button>
              <button
                onClick={() => setMobileTab("prop")}
                className={`py-2 font-medium border-x border-neutral-300 ${mobileTab === "prop" ? "bg-[#232a26] text-white" : "text-neutral-700"}`}
              >
                调参属性{selection?.kind === "comp" ? ` · ${selection.id}` : ""}
              </button>
              <button
                onClick={() => setMobileTab("load")}
                className={`py-2 font-medium ${mobileTab === "load" ? "bg-[#232a26] text-white" : "text-neutral-700"}`}
              >
                载入/搭图{uncertainCount > 0 ? ` (${uncertainCount})` : ""}
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto bg-[#eceee9]">
              {mobileTab === "probe" && rightPanelEl}
              {mobileTab === "load" && leftPanelEl}
              {mobileTab === "prop" && (
                selection?.kind === "comp" ? (
                  <PropertyPanel
                    circuit={circuit}
                    compId={selection.id}
                    setCircuit={setCircuit}
                    onRename={handleRename}
                    onClose={() => setSelection(null)}
                  />
                ) : selection?.kind === "net" ? (
                  netBarEl
                ) : (
                  <div className="p-4 text-xs text-neutral-500">
                    在上方电路图中点选任意元件，即可拖动滑块实时调参或修改引脚连接。
                  </div>
                )
              )}
            </div>
          </div>
        </>
      )}

      {showSketch && (
        <SketchPad
          onClose={() => setShowSketch(false)}
          onDone={(c, img) => {
            resetCircuit(c);
            setImage(img);
            setSampleAnswer(null);
            setSelection(null);
            setShowSketch(false);
            setLayoutMode("auto");
            setMobileTab("load");
            record(c, { title: "手绘电路", image: img });
          }}
        />
      )}

      {flash && (
        <div className="fixed top-12 right-3 bg-[#232a26] text-neutral-100 text-xs px-3 py-1.5 border border-neutral-600 shadow z-30 pointer-events-none">
          {flash}
        </div>
      )}
    </div>
  );
}
