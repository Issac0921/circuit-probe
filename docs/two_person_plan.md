# 电路探针 Probe · 双人并行开发与整合计划

> 目标：在**最小合并冲突**的前提下，两人并行推进——**你**聚焦「现有 Demo 优化与抖音展示力打磨」，**搭档**聚焦「核心功能补全」，最后按统一契约一键合流。

---

## 0. 总体协作流程

```mermaid
flowchart LR
    P0["阶段 0：公共底座<br/>(共同确认 1 次提交)"] --> T1["你 · Track 1<br/>Demo 优化与展示打磨<br/>branch: feat/demo-polish"]
    P0 --> T2["搭档 · Track 2<br/>核心功能补全<br/>branch: feat/core-features"]
    T1 --> M["阶段 3：整合联调<br/>合入 main + 回归测试"]
    T2 --> M
    M --> R["最终交付<br/>单文件打包 + 抖音录屏"]
```

---

## 1. 阶段 0：公共底座与接口锁定（开工前先做，避免后期冲突）

> [!IMPORTANT]
> 这一步体量很小，建议由**你**先在 `main` 上完成并推送，搭档基于这个 commit 拉分支，之后两人就能做到 **95% 文件互不重叠**。

1. **拆分 [SchematicCanvas.tsx](file:///D:/抖音项目/probe/probe/src/components/SchematicCanvas.tsx)（969 行 → 3 个文件）**
   - `src/components/canvas/symbols.tsx`：纯 SVG 元件符号与 `BODY`/`pinOffsets`（搭档后续加二极管/三极管符号只改这里）
   - `src/components/canvas/layout.ts`：BFS 自动布局、原图位置排版与标签避让（你调布局优化只改这里）
   - `src/components/canvas/SchematicCanvas.tsx`：画布容器、缩放拖拽与探针浮卡
2. **锁定公共类型与工具入口**
   - [types.ts](file:///D:/抖音项目/probe/probe/src/engine/types.ts)：提前预留非线性类型 `"D" | "NPN" | "PNP"`（或在阶段 0 先加好类型占位与 `TYPE_LABEL`，原有字段名**绝不修改**）。
   - [units.ts](file:///D:/抖音项目/probe/probe/src/engine/units.ts)：统一新增 `parseComponentValue(type, raw)` 与统一单位格式化函数 `formatSI(value, unit)`，解决当前 `solver.ts` / `validate.ts` / `SchematicCanvas.tsx` / `RightPanel.tsx` 四处各自解析和格式化的分裂问题。
3. **预留 UI 插槽**
   - [App.tsx](file:///D:/抖音项目/probe/probe/src/App.tsx)：顶部状态条预留「实验台 / 错题本」切换状态位，右栏/顶部预留「导出 / 分享」操作区挂载点。

---

## 2. 双人文件所有权边界（防冲突约定）

| 归属 | 负责目录 / 文件 | 尽量不要动的文件 |
|---|---|---|
| **你（Demo 优化）** | `src/components/StatusBar.tsx`、`LeftPanel.tsx`、`RightPanel.tsx`、`PropertyPanel.tsx`、`RecognizePanel.tsx`、`OverlayView.tsx`、`canvas/layout.ts`、`canvas/SchematicCanvas.tsx`、新增 `components/OscilloscopePanel.tsx`、`App.tsx`（布局/快捷键/撤销栈） | `src/engine/nonlinear.ts`、`src/store/*`、`src/recognition/vlm.ts`、`src/recognition/sketch.ts` |
| **搭档（功能补全）** | `src/engine/nonlinear.ts`（新建）、`src/engine/solver.ts`（非线性分发入口）、`src/engine/validate.ts`（非线性校验规则）、`src/recognition/*`、`src/store/*`（新建：错题本/导出/扫参/分享）、`src/components/HistoryView.tsx`（新建）、`src/components/ExportBar.tsx`（新建）、`canvas/symbols.tsx`（仅追加 D/NPN/PNP 符号） | 你负责的布局、样式与交互组件 |

---

## 3. 你的任务清单（Track 1 · Demo 优化与抖音展示力）

分支建议：`feat/demo-polish`

### M1 · 现有 Demo 缺陷清零（打牢底子）
- **校验阻断求解**：在 [App.tsx](file:///D:/抖音项目/probe/probe/src/App.tsx) 中，当 `issues.length > 0` 时阻断进入 `solveDC`（返回明确的校验拦截状态），杜绝重名元件覆盖还显示"求解完成"的问题。
- **修复元件改名 Bug**：[PropertyPanel.tsx](file:///D:/抖音项目/probe/probe/src/components/PropertyPanel.tsx) 修改 `id` 时同步更新 `selection.id`、`uncertain[].target` 及其他元件的 `sense=` 引用。
- **细节与一致性修复**：
  - 修复右栏 `地（地）` 重复显示；
  - 统一中栏探针卡与右栏读数采用 `formatSI`（`kΩ / µF / mA / mW`）；
  - KCL 残差 `< 1e-9` 增加通过标记；
  - [LeftPanel.tsx](file:///D:/抖音项目/probe/probe/src/components/LeftPanel.tsx) 手动添加下拉框补全 `H / F`；
  - 数值解析失败时给出轻量修正建议（如「可能是 `10k`?」）。

### M2 · 抖音核心视觉爽点（让画面"动"起来）
- **实时调参滑块**：在 [PropertyPanel.tsx](file:///D:/抖音项目/probe/probe/src/components/PropertyPanel.tsx) 数值框旁增加 `0.1× ~ 5×` 快捷滑块（按对数或步进平滑缩放，拖拽即时重算，目标均帧 `< 16ms`）。
- **迷你示波器（接入已有瞬态引擎）**：新建 `OscilloscopePanel.tsx`，当电路包含 `C` 或 `L`（如样本 5 RC 充电）时，在右栏自动呈现纯 SVG 瞬态波形图（支持查看选中节点电压/元件电流曲线，拖动电阻/电容滑块时曲线实时形变）。
- **画布布局与可读性微调**：优化 `canvas/layout.ts` 的节点电压标注避让，修复不平衡电桥（[p1_probe.png](file:///D:/抖音项目/probe/probe/p1_probe.png)）中 `6.814 V` 压住 `R2` 符号的问题；可选加入轻量的支路电流方向箭头指示。

### M3 · 竖屏适配与产品化打磨（P4）
- **移动端 / 抖音 9:16 竖屏重构**：解决 [p1_mobile_full.png](file:///D:/抖音项目/probe/probe/p1_mobile_full.png) 首屏全是按钮和右侧裁切问题——窄屏下**画布固定置顶**，下方用 Tab 切换「载入题目 / 元件属性 / 探针与校验」；[StatusBar.tsx](file:///D:/抖音项目/probe/probe/src/components/StatusBar.tsx) 三态合一（绿/琥珀/红）不再横向溢出。
- **左栏降噪**：折叠收拢为「载入题目 / 我建电路」两组，首屏更聚焦。
- **效率交互**：加入 `Ctrl+Z` / `Ctrl+Shift+Z` 撤销重做（≥ 20 步）及键盘快捷操作（`Tab` 切换元件、`←/→` 微调参数、`Esc` 取消选中）。
- **展示收尾**：1280px 桌面 + 390px 竖屏截图回归 + 编写 90 秒抖音演示录屏脚本（拍错拦截 → 确认 → 拖滑块看示波器 → KCL 残差自证）。

---

## 4. 搭档的任务清单（Track 2 · 核心功能补全）

分支建议：`feat/core-features`

### F1 · 非线性求解引擎（原 A 线）
- 新建 `src/engine/nonlinear.ts`：实现牛顿-拉夫逊 DC 工作点迭代，支持二极管（指数模型 `Is·(exp(v/Vt)-1)`）与 NPN/PNP 三极管（简化 Ebers-Moll）。
- 在 [solver.ts](file:///D:/抖音项目/probe/probe/src/engine/solver.ts) 的 `solveDC` 中接入路由：纯线性走原 LU，含非线性器件走 `nonlinear.ts`；不收敛时显式报错并给初始点建议，禁止静默返回。
- 在 `canvas/symbols.tsx` 补齐 `D / NPN / PNP` 的标准 SVG 符号。
- 验收：新增 ≥ 6 个单测（二极管钳位、LED 压降、三极管放大/饱和区、半波整流），与手算误差 `< 1%`。

### F2 · 识别管线与样本扩展（原 B 线）
- [vlm.ts](file:///D:/抖音项目/probe/probe/src/recognition/vlm.ts)：system prompt 与白名单增加 `D / NPN / PNP`。
- [sketch.ts](file:///D:/抖音项目/probe/probe/src/recognition/sketch.ts)：手绘识别新增二极管（三角+竖线）与简化三极管符号。
- [validate.ts](file:///D:/抖音项目/probe/probe/src/engine/validate.ts)：新增三极管三引脚须为不同 net、二极管极性等校验规则。
- [sampleImages.ts](file:///D:/抖音项目/probe/probe/src/recognition/sampleImages.ts)：新增 3 张含二极管/三极管的样本图（均配教材对照答案）。

### F3 · 错题本 + 导出/分享/双探针（原 C 线）
- **错题本**：新建 `src/store/history.ts`（IndexedDB 存储，上限 200 题，dhash 感知哈希实现同图/同类提醒「这道题你做过」）+ `src/components/HistoryView.tsx`（统计列、再做一次、JSON 导入导出）。
- **导出与分享**：新建 `src/store/export.ts` + `src/components/ExportBar.tsx`：支持导出 `.cir`（ngspice 兼容网表）、SVG/PNG 图片、打印报告页，以及基于 URL hash (`#c=`) 的压缩分享链接。
- **扫参曲线 / 双探针 A-B 差分**：注意单文件 HTML（`file://`）兼容性，扫参计算优先采用 inline Blob Worker + 主线程降级方案。

---

## 5. 阶段 3：整合与验收清单

合并顺序建议：**先合 Track 1 → 再将 Track 2 rebase/merge 进来**（因为 Track 1 涉及 UI 壳层与移动端布局，先定壳再插新模块最省心）。

1. **接口对接检查**：
   - 将搭档的 `HistoryView` 挂入顶部「实验台 / 错题本(N)」页签；
   - 将 `ExportBar` 挂入画布/顶部操作区；
   - 确认非线性器件（`D/NPN/PNP`）在你的滑块调参、属性面板和移动端视图中都能正常渲染与交互。
2. **必须全绿的硬门禁**：
   - `npm.cmd test -- --run`（原 26 个 + 搭档新增单测全部通过）
   - `npx.cmd tsc --noEmit`（0 类型错误）
   - `npm.cmd run build`（成功生成单文件，且双击打开离线可用）
   - 1280×800 与 390×844 两档无头截图核验无遮挡/溢出。

---

## 下一步建议

如果你认可这个分工，我们可以直接从 **阶段 0（公共底座拆分 + 接口锁定）** 开始，做完后立刻进入你的 **Track 1（M1 修 Bug → M2 滑块与示波器 → M3 竖屏与打磨）**。
