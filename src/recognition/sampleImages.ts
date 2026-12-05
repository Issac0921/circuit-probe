// 内置 6 张样本"原图"：用生成器从同一组坐标同时产出 SVG 图与识别结果（候选 CircuitFile）
// 保证图与识别结果严格一致；部分条目故意给低置信度，用于演示"黄色待确认"
import type { CircuitFile, CircuitComponent, ComponentType } from "../engine/types";

const W = 400, H = 300;

interface LayoutComp {
  id: string;
  type: ComponentType;
  value: string;
  cx: number; // 中心，像素
  cy: number;
  orient: "h" | "v"; // pin1→pin2 方向
  nets: string[]; // 顺序同 pins 约定（E/G 四端、OPAMP [out,in+,in-]）
  confidence?: number;
}

interface SampleImage {
  name: string;
  image: string; // data URI
  circuit: CircuitFile;
  answer: string; // 教材对照
}

// ---------- 符号绘制（返回 svg 片段 / bbox / 引脚坐标） ----------
function symbol(c: LayoutComp): { svg: string; bbox: [number, number, number, number]; pinXY: Array<[number, number]> } {
  const { cx, cy } = c;
  const h = c.orient === "h";
  const p1: [number, number] = h ? [cx - 22, cy] : [cx, cy - 22];
  const p2: [number, number] = h ? [cx + 22, cy] : [cx, cy + 22];
  let body = "";
  let bbox: [number, number, number, number] = [cx - 22, cy - 10, cx + 22, cy + 10];
  if (!h) bbox = [cx - 10, cy - 22, cx + 10, cy + 22];

  const lead = (a: [number, number], b: [number, number]) =>
    `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#222" stroke-width="1.4"/>`;

  switch (c.type) {
    case "R": {
      const s = h
        ? `M ${cx - 14} ${cy} l 3 -8 l 5.6 16 l 5.6 -16 l 5.6 16 l 5.6 -16 l 3 8`
        : `M ${cx} ${cy - 14} l 8 3 l -16 5.6 l 16 5.6 l -16 5.6 l 16 5.6 l -8 3`;
      body = `${lead(p1, h ? [cx - 14, cy] : [cx, cy - 14])}${lead(h ? [cx + 14, cy] : [cx, cy + 14], p2)}<path d="${s}" fill="none" stroke="#222" stroke-width="1.4"/>`;
      break;
    }
    case "V": {
      body = `<circle cx="${cx}" cy="${cy}" r="11" fill="#fff" stroke="#222" stroke-width="1.4"/>`
        + lead(p1, h ? [cx - 11, cy] : [cx, cy - 11]) + lead(h ? [cx + 11, cy] : [cx, cy + 11], p2)
        + `<text x="${h ? cx - 20 : cx + 4}" y="${h ? cy - 12 : cy - 14}" font-size="9" fill="#222">+</text>`
        + `<text x="${h ? cx + 16 : cx + 4}" y="${h ? cy + 20 : cy + 22}" font-size="9" fill="#222">−</text>`;
      break;
    }
    case "I": {
      const a = h ? `M ${cx - 5} ${cy} L ${cx + 5} ${cy} M ${cx + 1} ${cy - 3} L ${cx + 5} ${cy} L ${cx + 1} ${cy + 3}`
        : `M ${cx} ${cy + 5} L ${cx} ${cy - 5} M ${cx - 3} ${cy - 1} L ${cx} ${cy - 5} L ${cx + 3} ${cy - 1}`;
      body = `<circle cx="${cx}" cy="${cy}" r="11" fill="#fff" stroke="#222" stroke-width="1.4"/>`
        + lead(p1, h ? [cx - 11, cy] : [cx, cy - 11]) + lead(h ? [cx + 11, cy] : [cx, cy + 11], p2)
        + `<path d="${a}" fill="none" stroke="#222" stroke-width="1.3"/>`;
      break;
    }
    case "C": {
      body = lead(p1, h ? [cx - 3, cy] : [cx, cy - 3]) + lead(h ? [cx + 3, cy] : [cx, cy + 3], p2)
        + (h
          ? `<line x1="${cx - 3}" y1="${cy - 8}" x2="${cx - 3}" y2="${cy + 8}" stroke="#222" stroke-width="1.8"/><line x1="${cx + 3}" y1="${cy - 8}" x2="${cx + 3}" y2="${cy + 8}" stroke="#222" stroke-width="1.8"/>`
          : `<line x1="${cx - 8}" y1="${cy - 3}" x2="${cx + 8}" y2="${cy - 3}" stroke="#222" stroke-width="1.8"/><line x1="${cx - 8}" y1="${cy + 3}" x2="${cx + 8}" y2="${cy + 3}" stroke="#222" stroke-width="1.8"/>`);
      break;
    }
    case "L": {
      body = lead(p1, h ? [cx - 16, cy] : [cx, cy - 16]) + lead(h ? [cx + 16, cy] : [cx, cy + 16], p2);
      for (let k = 0; k < 3; k++) {
        const x0 = h ? cx - 16 + k * 10.5 : cx;
        const y0 = h ? cy : cy - 16 + k * 10.5;
        body += h
          ? `<path d="M ${x0} ${y0} a 5.25 6 0 0 1 10.5 0" fill="none" stroke="#222" stroke-width="1.4"/>`
          : `<path d="M ${x0} ${y0} a 6 5.25 0 0 0 0 10.5" fill="none" stroke="#222" stroke-width="1.4"/>`;
      }
      break;
    }
    case "OPAMP": {
      const out: [number, number] = [cx + 16, cy];
      const inp: [number, number] = [cx - 16, cy - 7];
      const inn: [number, number] = [cx - 16, cy + 7];
      body = `<path d="M ${cx - 12} ${cy - 13} L ${cx - 12} ${cy + 13} L ${cx + 13} ${cy} Z" fill="#fff" stroke="#222" stroke-width="1.4"/>`
        + `<line x1="${out[0] - 3}" y1="${out[1]}" x2="${out[0]}" y2="${out[1]}" stroke="#222" stroke-width="1.4"/>`
        + `<line x1="${inp[0]}" y1="${inp[1]}" x2="${cx - 12}" y2="${inp[1]}" stroke="#222" stroke-width="1.4"/>`
        + `<line x1="${inn[0]}" y1="${inn[1]}" x2="${cx - 12}" y2="${inn[1]}" stroke="#222" stroke-width="1.4"/>`
        + `<text x="${cx - 10}" y="${cy - 3}" font-size="8" fill="#222">+</text>`
        + `<text x="${cx - 10}" y="${cy + 11}" font-size="8" fill="#222">−</text>`;
      bbox = [cx - 16, cy - 13, cx + 16, cy + 13];
      const label = `<text x="${cx}" y="${cy - 20}" font-size="10" text-anchor="middle" font-family="monospace" fill="#111">${c.id}=${c.value}</text>`;
      return {
        svg: body + label,
        bbox,
        pinXY: [out, inp, inn],
      };
    }
    default: {
      // E/G/H/F 受控源：菱形
      body = `<path d="M ${cx} ${cy - 11} L ${cx + 11} ${cy} L ${cx} ${cy + 11} L ${cx - 11} ${cy} Z" fill="#fff" stroke="#222" stroke-width="1.4"/>`
        + lead(p1, h ? [cx - 11, cy] : [cx, cy - 11]) + lead(h ? [cx + 11, cy] : [cx, cy + 11], p2);
    }
  }
  const label = `<text x="${cx}" y="${h ? cy - 16 : cy - 28}" font-size="10" text-anchor="middle" font-family="monospace" fill="#111">${c.id}=${c.value}</text>`;
  return { svg: body + label, bbox, pinXY: [p1, p2] };
}

// 曼哈顿走线：先横后竖
function wire(points: Array<[number, number]>): string {
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i];
    const [px, py] = points[i - 1];
    if (x !== px && y !== py) d += ` L ${x} ${py}`;
    d += ` L ${x} ${y}`;
  }
  return `<path d="${d}" fill="none" stroke="#222" stroke-width="1.2"/>`;
}

function groundGlyph(x: number, y: number): string {
  return `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + 6}" stroke="#222" stroke-width="1.4"/>`
    + `<line x1="${x - 7}" y1="${y + 6}" x2="${x + 7}" y2="${y + 6}" stroke="#222" stroke-width="1.6"/>`
    + `<line x1="${x - 4.5}" y1="${y + 9.5}" x2="${x + 4.5}" y2="${y + 9.5}" stroke="#222" stroke-width="1.4"/>`
    + `<line x1="${x - 2}" y1="${y + 13}" x2="${x + 2}" y2="${y + 13}" stroke="#222" stroke-width="1.2"/>`;
}

function build(opts: {
  name: string;
  answer: string;
  comps: LayoutComp[];
  nets: string[];
  ground: string;
  uncertain?: Array<{ target: string; reason: string }>;
  notes?: string;
}): SampleImage {
  const drawn = opts.comps.map((c) => ({ c, ...symbol(c) }));
  // 每个 net 的连线点：按元件顺序收集引脚坐标
  const netPts = new Map<string, Array<[number, number]>>();
  for (const d of drawn) {
    d.c.nets.forEach((net, i) => {
      const xy = d.pinXY[i];
      if (!xy) return;
      if (!netPts.has(net)) netPts.set(net, []);
      netPts.get(net)!.push(xy);
    });
  }
  let wiresSvg = "";
  for (const pts of netPts.values()) {
    if (pts.length >= 2) wiresSvg += wire(pts);
  }
  // 接地符号画在每个接到地的引脚末端
  for (const d of drawn) {
    d.c.nets.forEach((net, i) => {
      if (net !== opts.ground) return;
      const xy = d.pinXY[i];
      if (xy) wiresSvg += groundGlyph(xy[0], xy[1]);
    });
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fbfbf7"/>${wiresSvg}${drawn.map((d) => d.svg).join("")}</svg>`;
  const image = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

  const components: CircuitComponent[] = drawn.map((d) => ({
    id: d.c.id,
    type: d.c.type,
    value: d.c.value,
    pins: d.c.nets.map((net, i) => ({
      net,
      xy: [d.pinXY[i][0] / W, d.pinXY[i][1] / H] as [number, number],
    })),
    bbox: [d.bbox[0] / W, d.bbox[1] / H, d.bbox[2] / W, d.bbox[3] / H],
    confidence: d.c.confidence ?? 0.95,
    source: "vlm",
  }));
  const nets = opts.nets.map((id) => ({
    id,
    name: id === opts.ground ? "地" : undefined,
    junctions: (netPts.get(id) ?? []).map((p) => [p[0] / W, p[1] / H] as [number, number]),
  }));
  return {
    name: opts.name,
    image,
    answer: opts.answer,
    circuit: {
      version: 1,
      components,
      nets,
      groundNet: opts.ground,
      uncertain: opts.uncertain ?? [],
      notes: opts.notes,
    },
  };
}

const G = "0";

export const SAMPLE_IMAGES: SampleImage[] = [
  build({
    name: "样本图1 · 电阻分压（12V→6V）",
    answer: "教材对照：U_R2 = 12 × 10k/(10k+10k) = 6.0 V，I = 0.6 mA",
    ground: G,
    nets: [G, "n1", "n2"],
    comps: [
      { id: "V1", type: "V", value: "12V", cx: 60, cy: 150, orient: "v", nets: ["n1", G] },
      { id: "R1", type: "R", value: "10k", cx: 170, cy: 80, orient: "h", nets: ["n1", "n2"] },
      { id: "R2", type: "R", value: "10k", cx: 280, cy: 150, orient: "v", nets: ["n2", G] },
    ],
  }),
  build({
    name: "样本图2 · 串并联混联",
    answer: "教材对照：R2∥R3 = 1.2k，U_n2 = 12 × 1.2/(1+1.2) ≈ 6.545 V",
    ground: G,
    nets: [G, "n1", "n2"],
    comps: [
      { id: "V1", type: "V", value: "12V", cx: 55, cy: 150, orient: "v", nets: ["n1", G] },
      { id: "R1", type: "R", value: "1k", cx: 150, cy: 80, orient: "h", nets: ["n1", "n2"] },
      { id: "R2", type: "R", value: "2k", cx: 240, cy: 150, orient: "v", nets: ["n2", G] },
      { id: "R3", type: "R", value: "3k", cx: 320, cy: 150, orient: "v", nets: ["n2", G] },
    ],
  }),
  build({
    name: "样本图3 · 不平衡电桥（含待确认）",
    answer: "教材对照：U_a ≈ 6.726 V，U_b ≈ 6.814 V，桥臂不平衡",
    ground: G,
    nets: [G, "nt", "na", "nb"],
    comps: [
      { id: "V1", type: "V", value: "10V", cx: 50, cy: 150, orient: "v", nets: ["nt", G] },
      { id: "R1", type: "R", value: "1k", cx: 140, cy: 80, orient: "h", nets: ["nt", "na"] },
      { id: "R3", type: "R", value: "1k", cx: 140, cy: 210, orient: "h", nets: ["nt", "nb"] },
      { id: "R2", type: "R", value: "2k", cx: 240, cy: 130, orient: "v", nets: ["na", G] },
      { id: "R4", type: "R", value: "2.2k", cx: 320, cy: 190, orient: "v", nets: ["nb", G], confidence: 0.62 },
      { id: "R5", type: "R", value: "1k", cx: 240, cy: 210, orient: "h", nets: ["na", "nb"] },
    ],
    uncertain: [{ target: "R4", reason: "数值模糊，疑似 2.2k，请人工确认" }],
  }),
  build({
    name: "样本图4 · 反相比例放大器（gain=−2）",
    answer: "教材对照：U_o = −(R2/R1)·U_i = −(20k/10k)×1 = −2.0 V",
    ground: G,
    nets: [G, "ns", "nin", "nout"],
    comps: [
      { id: "V1", type: "V", value: "1V", cx: 50, cy: 170, orient: "v", nets: ["ns", G] },
      { id: "R1", type: "R", value: "10k", cx: 130, cy: 100, orient: "h", nets: ["ns", "nin"] },
      { id: "U1", type: "OPAMP", value: "1", cx: 240, cy: 110, orient: "h", nets: ["nout", G, "nin"], confidence: 0.72 },
      { id: "R2", type: "R", value: "20k", cx: 180, cy: 40, orient: "h", nets: ["nout", "nin"] },
    ],
    uncertain: [{ target: "U1", reason: "运放输入极性（+/−）待确认" }],
  }),
  build({
    name: "样本图5 · RC 充电（τ=1ms）",
    answer: "教材对照：u_C(τ) = 1×(1−e⁻¹) ≈ 0.632 V，τ = R·C = 1 ms",
    ground: G,
    nets: [G, "n1", "n2"],
    comps: [
      { id: "V1", type: "V", value: "1V", cx: 60, cy: 150, orient: "v", nets: ["n1", G] },
      { id: "R1", type: "R", value: "1k", cx: 170, cy: 80, orient: "h", nets: ["n1", "n2"] },
      { id: "C1", type: "C", value: "1u", cx: 280, cy: 150, orient: "v", nets: ["n2", G], confidence: 0.78 },
    ],
    uncertain: [{ target: "C1", reason: "单位是 uF 还是 nF 待确认" }],
  }),
  build({
    name: "样本图6 · 电流源并联分流",
    answer: "教材对照：U_n1 = 10m × (1k∥2k) ≈ 6.667 V，I_R1 ≈ 6.667 mA，I_R2 ≈ 3.333 mA",
    ground: G,
    nets: [G, "n1"],
    comps: [
      { id: "I1", type: "I", value: "10m", cx: 70, cy: 150, orient: "v", nets: ["n1", G] },
      { id: "R1", type: "R", value: "1k", cx: 200, cy: 130, orient: "v", nets: ["n1", G] },
      { id: "R2", type: "R", value: "2k", cx: 300, cy: 130, orient: "v", nets: ["n1", G] },
    ],
  }),
];
