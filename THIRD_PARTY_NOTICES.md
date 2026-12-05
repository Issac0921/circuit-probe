# 第三方组件与许可说明

本项目在电路求解部分使用了开源项目 CircuitJS1 的代码（位于 `src/vendor/cjs/`），
经 TypeScript 适配层（`src/engine/falstad.ts`）接入。

| 组件 | 来源 | 许可 | 用途 |
|---|---|---|---|
| CircuitJS1 | https://github.com/sharpie7/circuitjs1 （上游 Falstad Circuit Simulator，作者 Paul Falstad） | GPL-2.0 | 改进节点分析（MNA）求解内核：直流工作点、瞬态推进、交流相量 |
| React / React DOM | https://react.dev | MIT | 界面框架 |
| Vite | https://vite.dev | MIT | 构建工具 |
| Tailwind CSS | https://tailwindcss.com | MIT | 样式 |
| pdfjs-dist | https://mozilla.github.io/pdf.js/ | Apache-2.0 | 题目 PDF 解析 |
| vite-plugin-singlefile | https://github.com/richardtallent/vite-plugin-singlefile | MIT | 单文件打包 |

## 分发注意

由于包含 GPL-2.0 代码，本项目的整体分发应遵循 GPL-2.0 条款：公开源码、保留版权声明与许可文本、
衍生作品同样以 GPL-2.0 分发。`src/vendor/cjs/` 目录下的文件保持上游版权头不做修改。

本仓库不含教材 PDF 等第三方版权资料，这些资料仅在本地参考，未随源码分发。
