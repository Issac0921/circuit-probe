// 题目缩略图：把上传的照片压到 ~30 KB 以内再进错题本，避免 localStorage 被一张照片塞满
// 只在浏览器里用；Node 环境（vitest）直接返回 undefined
export async function makeThumb(dataUrl: string, maxW = 320, quality = 0.6): Promise<string | undefined> {
  if (typeof document === "undefined" || typeof Image === "undefined") return undefined;
  if (!dataUrl.startsWith("data:image/")) return undefined;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = dataUrl;
    });
    const scale = Math.min(1, maxW / Math.max(1, img.width));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    // 白底：识别图是灰度线条图，JPEG 透明区域会变黑
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const out = canvas.toDataURL("image/jpeg", quality);
    return out.length < 120_000 ? out : undefined;
  } catch {
    return undefined;
  }
}
