// 一页纸实验报告导出：生成含标准电路图、节点电压、器件工作点、弛豫时间与 KCL 校验的清爽打印报告
import type { CircuitFile } from "../engine/types";
import type { SolveOutcome } from "../engine/readings";
import { computeRelaxation } from "../engine/relaxation";
import { cAbs, cArgDeg, hasAcSource, solveAc } from "../engine/ac";
import { formatSI } from "../engine/units";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildLabReportHtml(opts: {
  circuit: CircuitFile;
  result: SolveOutcome;
  questionText?: string;
  sampleAnswer?: string | null;
  svgMarkup?: string;
}): string {
  const { circuit, result, questionText, sampleAnswer, svgMarkup } = opts;
  const isAc = hasAcSource(circuit);
  const ac = isAc && result.ok ? solveAc(circuit) : null;
  const acOk = ac && ac.ok ? ac : null;
  const relax = result.ok && !isAc ? computeRelaxation(circuit) : { ok: false as const };
  const netLabel = (id: string, name?: string) => (id === circuit.groundNet ? "地 (0 V)" : name || id);

  const acSection = acOk
    ? `<section><h2>交流相量分析（f = ${esc(formatSI(acOk.freq, "Hz"))}，ω = ${esc(formatSI(acOk.omega, "rad/s"))}）</h2>
       <table><thead><tr><th>节点</th><th class="num">峰值</th><th class="num">有效值 (RMS)</th><th class="num">相位</th></tr></thead><tbody>${circuit.nets
         .map((n) => {
           const z = acOk.nodeV.get(n.id);
           if (!z) return "";
           const m = cAbs(z);
           return `<tr><td>${esc(netLabel(n.id, n.name))}</td><td class="num">${esc(formatSI(m, "V"))}</td><td class="num">${esc(
             formatSI(m / Math.SQRT2, "V"),
           )}</td><td class="num">${m < 1e-12 ? "—" : `${cArgDeg(z).toFixed(1)}°`}</td></tr>`;
         })
         .join("")}</tbody></table>
       <div class="card">有功合计 ΣP = <b>${esc(formatSI(acOk.totals.p, "W"))}</b> · 无功合计 ΣQ = <b>${esc(
         formatSI(acOk.totals.q, "var"),
       )}</b></div></section>`
    : "";

  const nodeRows = result.ok
    ? circuit.nets
        .map((n) => {
          const v = result.nodeV.get(n.id) ?? 0;
          return `<tr><td>${esc(netLabel(n.id, n.name))}</td><td class="num">${esc(formatSI(v, "V"))}</td></tr>`;
        })
        .join("")
    : "";

  const elemRows = result.ok
    ? circuit.components
        .map((c) => {
          const rd = result.elem.get(c.id);
          if (!rd) return "";
          return `<tr><td>${esc(c.id)}</td><td>${esc(c.type)}</td><td>${esc(c.value)}</td><td class="num">${esc(formatSI(rd.v, "V"))}</td><td class="num">${esc(formatSI(rd.i, "A"))}</td><td class="num">${esc(formatSI(rd.p, "W"))}</td></tr>`;
        })
        .join("")
    : "";

  const kclRows = result.ok
    ? result.kcl
        .map((r) => `<tr><td>${esc(netLabel(r.net, r.name))}</td><td class="num">${esc(r.residual.toExponential(2))} A</td></tr>`)
        .join("")
    : "";

  const devSection =
    result.ok && result.devices.size > 0
      ? `<section><h2>非线性器件工作点</h2>${[...result.devices]
          .map(
            ([id, d]) =>
              `<div class="card"><b>${esc(id)} · ${esc(d.kind)}</b>（${esc(d.region)}）：${d.rows
                .map(([k, v]) => `${esc(k)}=${esc(v)}`)
                .join("，")}</div>`,
          )
          .join("")}</section>`
      : "";

  const relaxSection = relax.ok
    ? `<section><h2>弛豫时间 τ（${esc(relax.kind)}）</h2><div class="card"><b>τ = ${esc(
        formatSI(relax.tau, "s"),
      )}</b>（${esc(relax.formula)}）${relax.detail
        .map(([k, v]) => ` · ${esc(k)}: ${esc(v)}`)
        .join("")}</div></section>`
    : "";

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>电路探针 Probe · 实验报告</title>
<style>
  body { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; color: #1c2321; margin: 24px; line-height: 1.5; }
  header { border-bottom: 2px solid #232a26; padding-bottom: 8px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: baseline; }
  h1 { font-size: 18px; margin: 0; }
  h2 { font-size: 13px; color: #374151; margin: 14px 0 6px; border-left: 3px solid #0369a1; padding-left: 6px; }
  .meta { font-size: 11px; color: #6b7280; }
  .svg-box { border: 1px solid #d4d4d4; padding: 12px; background: #fcfcf9; text-align: center; }
  .svg-box svg { max-width: 100%; max-height: 320px; height: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 8px; }
  th, td { border: 1px solid #d4d4d4; padding: 4px 8px; text-align: left; }
  th { background: #f3f4f1; }
  .num { font-family: Consolas, monospace; text-align: right; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .card { border: 1px solid #d4d4d4; padding: 6px 10px; font-size: 12px; margin-bottom: 6px; background: #fafafa; }
  @media print { body { margin: 10mm; } .no-print { display: none; } }
</style>
</head>
<body>
  <header>
    <h1>电路探针 Probe · 实验仿真报告</h1>
    <span class="meta">求解内核：${acOk ? "相量法（交流）" : "CircuitJS1"} · 生成时间：${esc(new Date().toLocaleString("zh-CN"))}</span>
  </header>
  ${questionText?.trim() ? `<section><h2>题目原文</h2><div class="card">${esc(questionText.trim())}</div></section>` : ""}
  ${svgMarkup ? `<section><h2>标准电路图</h2><div class="svg-box">${svgMarkup}</div></section>` : ""}
  ${acSection}
  ${devSection}
  ${relaxSection}
  ${
    result.ok
      ? `<section><h2>元件读数（U / I / P）</h2>
         <table><thead><tr><th>标号</th><th>类型</th><th>参数</th><th class="num">U (p1-p2)</th><th class="num">I (p1→p2)</th><th class="num">P (吸收)</th></tr></thead><tbody>${elemRows}</tbody></table></section>
         <div class="grid">
           <section><h2>节点电压（对地）</h2><table><thead><tr><th>节点</th><th class="num">电压</th></tr></thead><tbody>${nodeRows}</tbody></table></section>
           <section><h2>KCL 校验（每节点 ΣI）</h2><table><thead><tr><th>节点</th><th class="num">残差</th></tr></thead><tbody>${kclRows}</tbody></table></section>
         </div>`
      : `<div class="card">当前电路未通过求解：${esc(result.message)}</div>`
  }
  ${sampleAnswer ? `<section><h2>教材对照</h2><div class="card">${esc(sampleAnswer)}</div></section>` : ""}
  <p class="meta no-print" style="margin-top:16px">提示：按 Ctrl+P 可直接打印或另存为 PDF。</p>
</body>
</html>`;
}

export function downloadLabReport(opts: Parameters<typeof buildLabReportHtml>[0]): void {
  const html = buildLabReportHtml(opts);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "probe_report.html";
  a.click();
  URL.revokeObjectURL(url);
}
