// 拍摄预处理：灰度化 + 对比度归一化（直方图拉伸）
// 透视矫正为占位：完整四角点检测留待后续迭代，当前要求用户"正对拍摄"
export async function preprocessImage(file: File): Promise<string> {
  const src = await fileToDataUrl(file);
  const img = await loadImage(src);
  const maxSide = 1200;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return src;
  ctx.drawImage(img, 0, 0, w, h);

  const im = ctx.getImageData(0, 0, w, h);
  const d = im.data;
  // 灰度 + 统计最值
  let lo = 255, hi = 0;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    gray[j] = g;
    if (g < lo) lo = g;
    if (g > hi) hi = g;
  }
  // 对比度拉伸（1% 截尾）
  const hist = new Uint32Array(256);
  for (const g of gray) hist[g]++;
  const cut = Math.floor((w * h) * 0.01);
  let acc = 0, lo2 = lo, hi2 = hi;
  for (let g = 0; g < 256; g++) { acc += hist[g]; if (acc > cut) { lo2 = g; break; } }
  acc = 0;
  for (let g = 255; g >= 0; g--) { acc += hist[g]; if (acc > cut) { hi2 = g; break; } }
  const range = Math.max(1, hi2 - lo2);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const v = Math.max(0, Math.min(255, Math.round(((gray[j] - lo2) * 255) / range)));
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  return canvas.toDataURL("image/png");
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("读取文件失败"));
    r.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片加载失败"));
    img.src = src;
  });
}
