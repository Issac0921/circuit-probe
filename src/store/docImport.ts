// 读文档：图片 / PDF / Word(.docx) / 纯文本 —— 产出「题目原文 + 电路图（第一页渲染）」
// 纯前端、离线可用：PDF 用 pdfjs（主线程 fake worker，单文件打包不需要额外 worker 文件），
// .docx 用浏览器自带的 DecompressionStream 解 zip，不引第三方解压库。
import * as pdfjs from "pdfjs-dist";
// 关键：把 worker 模块挂到 globalThis.pdfjsWorker，pdf.js 会走主线程 fake worker，
// 不再需要单独的 .mjs worker 文件（否则单文件打包会多出一个资源）
import * as pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs";
(globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

export interface DocResult {
  name: string;
  kind: "image" | "pdf" | "docx" | "text";
  text: string;
  image?: string;   // 用于识别的电路图（图片本身 / PDF 第一页 / Word 里最大的一张图）
  pages: number;
  warn?: string;
}

const IMG_EXT = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg"];

export function docKind(file: File): DocResult["kind"] | null {
  const n = file.name.toLowerCase();
  if (file.type.startsWith("image/") || IMG_EXT.some((e) => n.endsWith("." + e))) return "image";
  if (n.endsWith(".pdf") || file.type === "application/pdf") return "pdf";
  if (n.endsWith(".docx")) return "docx";
  if (n.endsWith(".txt") || n.endsWith(".md") || n.endsWith(".text") || file.type.startsWith("text/")) return "text";
  return null;
}

export async function readDocument(file: File): Promise<DocResult> {
  const kind = docKind(file);
  if (kind === "image") {
    return { name: file.name, kind, text: "", image: await fileToDataUrl(file), pages: 1 };
  }
  if (kind === "text") {
    return { name: file.name, kind, text: await file.text(), pages: 1 };
  }
  if (kind === "docx") {
    const buf = await file.arrayBuffer();
    const files = await unzip(new Uint8Array(buf));
    const xml = files.get("word/document.xml");
    const text = xml ? docxText(new TextDecoder().decode(xml)) : "";
    // 取最大的一张图（通常是电路图）
    let best: { name: string; size: number; data: Uint8Array } | null = null;
    for (const [name, data] of files) {
      if (!/^word\/media\/.+\.(png|jpe?g|gif|bmp)$/i.test(name)) continue;
      if (!best || data.byteLength > best.size) best = { name, size: data.byteLength, data };
    }
    const image = best ? bytesToDataUrl(best.data, best.name) : undefined;
    return {
      name: file.name, kind, text,
      image,
      pages: 1,
      warn: text.trim() ? undefined : "这个 .docx 里没解析到文字（可能是扫描图），已尝试提取内嵌图片。",
    };
  }
  if (kind === "pdf") {
    const buf = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise;
    const texts: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, 8); i++) {
      try {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        texts.push(textItemsToLines(tc.items as Array<{ str: string; transform: number[] }>));
      } catch {
        texts.push("");
      }
    }
    // 第一页渲染成图，给识别用（有内容的那页最可能是题目）
    let image: string | undefined;
    try {
      image = await renderPdfPage(doc, 1);
    } catch {
      image = undefined;
    }
    return {
      name: file.name, kind,
      text: texts.join("\n\n").trim(),
      image,
      pages: doc.numPages,
      warn: image ? undefined : "PDF 第一页渲染失败，可把该页截图后作为图片上传。",
    };
  }
  throw new Error("不支持的文件类型：支持 图片 / PDF / .docx / .txt / .md");
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error("读取图片失败"));
    fr.readAsDataURL(file);
  });
}

async function renderPdfPage(doc: pdfjs.PDFDocumentProxy, pageNo: number): Promise<string> {
  const page = await doc.getPage(pageNo);
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL("image/jpeg", 0.85);
}

// 按 y 坐标把文字块拼成行，尽量保留题干换行
function textItemsToLines(items: Array<{ str: string; transform: number[] }>): string {
  const rows: Array<{ y: number; parts: Array<{ x: number; s: string }> }> = [];
  for (const it of items) {
    if (!it.str) continue;
    const x = it.transform[4];
    const y = Math.round(it.transform[5]);
    let row = rows.find((r) => Math.abs(r.y - y) <= 2);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    row.parts.push({ x, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join("").replace(/\s+$/, ""))
    .filter((s) => s.trim().length > 0)
    .join("\n");
}

// ---------- 最小 ZIP 读取（只支持 store / deflate，够 docx 用） ----------
async function unzip(data: Uint8Array): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 66000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("不是有效的 zip/docx 文件");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = decoder.decode(data.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!dv || dv.getUint32(localOff, true) !== 0x04034b50) continue;
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const comp = data.subarray(start, start + compSize);
    try {
      out.set(name, method === 0 ? comp : await inflateRaw(comp));
    } catch {
      /* 单个条目解压失败就跳过 */
    }
  }
  return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function docxText(xml: string): string {
  return xml
    .replace(/<w:tab[^>]*\/>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function bytesToDataUrl(data: Uint8Array, name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "png";
  const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "gif" ? "image/gif" : ext === "bmp" ? "image/bmp" : "image/png";
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < data.length; i += chunk) {
    bin += String.fromCharCode(...data.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}
