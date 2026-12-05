# 电路探针 Probe

拍下（或手画）作业里的电路图，得到一个能动手的仿真电路——点任意元件看电压电流，拖动参数看读数变化。
它不直接给作业答案，它给你一个能动手的电路。

- 技术栈：React 18 + Vite + TypeScript + Tailwind CSS，**纯前端**（无后端/数据库/登录），状态存 localStorage
- 求解器：**只用接入的 CircuitJS1（Falstad, GPL-2.0）**——自研 MNA 内核已按要求移除，没有回退路径；受控源 E/G/H/F 因此暂不可解（见「已知限制」）
- 识别：VLM（OpenAI 兼容接口）与手绘识别都只产出**候选**，确定性校验器做裁判
- 弛豫时间：RC / RL / RLC 的 τ 由 MNA 求戴维南等效电阻后按公式给出（右栏常驻卡片）
- 三个板块：实验台 / 错题本 / **给答案**（主备双模型解题 + 双模型互检 + 仿真双重验证）

---

## 1. 快速开始（三选一）

| 方式 | 操作 | 说明 |
|---|---|---|
| 双击打开 | 仓库根目录 `电路探针.html` | 单文件打包，离线可用，发给任何人都能开 |
| 开发模式 | `npm install` → `npm run dev -- --port 5191` → http://localhost:5191 | 改代码用 |
| 自行打包 | `npm run build` → `dist/index.html` | 单文件（vite-plugin-singlefile） |

演示钩子：`?img=1..6` 载入样本识别图；`?sample=1..19&mode=free` 用「创建电路」画布打开样本；`&layout=photo` 按原图 bbox 排版；`&sel=R2` 预选元件。

**断网可演**：内置 6 张样本图 + **19** 个样本电路 + 手绘画板 + 手动建网表，全部不依赖识别接口。

## 1.5 怎么连线、怎么出图（照教材制图习惯）

画布只有两个视图，**接线方式只有一种**：

| 视图 | 用途 |
|---|---|
| **标准输出** | 只由拓扑关系唯一确定的教材规范图（电源在左、地在底、正交走线）。看结果、导出图用它 |
| **创建电路** | 唯一能动手搭图的模式：① 拖元件任意摆位置；② **按住端口拖出一笔**接线 |

- **创建电路 = 自由摆放 + 手绘接线（已合并，v7）**：按住元件一端的端口圆点，**直接拖出一笔**——导线严格跟着鼠标轨迹走
  （可以歪、可以绕，就是纸上画线的手感），松手落在另一个端口或已有导线上即接通；元件在画布上想摆哪就摆哪。
  画歪了不用改，`Ctrl+Z` 撤回这一笔即可。`R` 旋转选中元件。
- **只保留这一种接线手势**：旧的「点端口 → 点端口自动正交连线」和独立的「自由草图」模式都已删除。
  一个器件能接几根线，由它有几个端口决定。
- **一键变教材图**：接完点画布上绿色的「优化图形」→ 切到标准输出并重排，报告把几根手绘导线拉成了正交线。
- **连没连上，一眼能看出来**：悬空端口画红色虚线圈，顶部显示「未连端口 N」；红色圆圈变实线即为已连。
- **没画接地符号也能解**：图里没有地时，自动把电压源负端（或引脚最多的节点）接为参考地 0 V，并在顶部提示接到了哪一端；
  这一步只选参考点，回路电流与电压差不变。
- **画错就撤回**：一笔线 = 一次撤销（`Ctrl+Z`），拖元件后的落点也会吸附到栅格。
- **导出图**：把优化后的图导出为 SVG 矢量图（白底、无交互热区），可直接插进作业或报告。
- 符号按教材（Sadiku《Fundamentals of Electric Circuits》）画：电阻锯齿、电压源圆圈带 +/−、电流源圆圈带箭头、
  电容两平行板、电感四半圆、接地三横线递减、运放三角形（输入左、输出右）、三极管基极左/集电极上/发射极下。

## 2. 识别接口配置（可选，仅识别时联网）

左栏「识别接口配置」填入 OpenAI 兼容多模态接口，存本机 localStorage（key: `probe.vlm.config`）：

- 接口地址：如 `https://dashscope.aliyuncs.com/compatible-mode/v1`、`https://api.openai.com/v1`
- API Key；模型名（须支持图像）：如 `qwen-vl-max`、`gpt-4o-mini`

使用：上传电路图 → 点「开始识别」→ 黄框候选 → 逐项确认/修正 → 仿真。

## 3. 架构与文件地图（给 AI 协作者）

```
src/
├── engine/                  # 纯 TS 确定性代码，禁止网络/随机/静默 NaN
│   ├── types.ts             # CircuitFile 数据模型（字段名写死，不许改）
│   ├── units.ts             # 单位解析：10k/4.7u/1meg/1m，区分 m(毫)/meg(兆)，失败返回 null
│   ├── falstad.ts           # CircuitJS1 适配层：CircuitFile ↔ CircuitJS1，DC 工作点 + 测 R_eq
│   ├── simulate.ts          # 唯一仿真调度入口（只用 CircuitJS1）
│   ├── readings.ts          # 由节点电压/支路电流算读数、器件工作点、KCL（不求解）
│   ├── transient.ts         # 瞬态波形：逐帧推进 CircuitJS1，固定步长可复现
│   ├── polish.ts            # 教材化收尾：正交化 / 共线合并 / 节点圆点度数判定
│   ├── handwire.ts          # 创建电路：轨迹抽稀/平滑、端点吸附、收笔入网表、手绘排版
│   ├── connect.ts           # 端口占用统计（已连 / 悬空端口数）
│   ├── ground.ts            # 参考地自动补齐（空的地占位节点不算错）
│   ├── validate.ts          # 确定性校验器：候选必须过这关才进求解，禁止自动修正
│   ├── relaxation.ts        # RC / RL / RLC 的弛豫时间 τ（R_eq 由 CircuitJS1 测试电流法求得）
│   └── samples.ts           # 14 个样本电路（含教材答案，含 RL / RLC 串并联）
├── answer/
│   └── client.ts            # 给答案：主/备双模型调用 + 双重验证（互检 + 仿真校验）
├── recognition/
│   ├── vlm.ts               # OpenAI 兼容接口调用 + system prompt 硬规则 + schema 检查
│   ├── sketch.ts            # 手绘笔画识别（纯几何启发式，无网络）
│   ├── preprocess.ts        # 上传图灰度/对比度归一化
│   └── sampleImages.ts      # 6 张内置样本图（SVG dataURL + 配套网表）
├── components/
│   ├── SchematicCanvas.tsx  # 中栏：纯 SVG 电路图（符号/总线走线/布局/拖拽改线/探针卡）
│   ├── SketchPad.tsx        # 手绘画板（模态）
│   ├── LeftPanel / RecognizePanel / OverlayView   # 左栏：载入题目 + 叠加层
│   ├── RightPanel.tsx       # 右栏：探针读数/弛豫时间 τ/节点电压/KCL 表/教材对照
│   ├── SketchPad.tsx        # 手绘画板：栅格吸附 + 自动拉直 + 撤销/重做
│   ├── AnswerPanel.tsx      # 「给答案」页：双模型解题结果 + 双重验证表
│   ├── PropertyPanel.tsx    # 底部：选中元件的标号/类型/数值/引脚编辑
│   └── StatusBar.tsx        # 顶部状态条
└── App.tsx                  # 三栏装配（移动端堆叠），localStorage 持久化
```

### 硬性约定（改动前必读）

1. `CircuitFile` 字段名**不许改**；`pins[].net` 必须能在 `nets[]` 里找到；`groundNet` 恰好一个。
2. 引擎（engine/）与识别（recognition/）必须是确定性纯 TS：无网络（vlm.ts 除外）、无随机、异常显式抛出，**禁止静默返回 0/NaN**。
3. 一切识别结果都是候选：`confidence<0.8` 或命中 `uncertain` → 黄色待确认，人工确认前顶部计数不清零。
4. 所有界面数字必须来自求解器，禁止硬编码演示读数。
5. 视觉：实验台仪器风，无 emoji、无渐变光效；颜色只表语义（绿=已确认，黄=待确认，红=错误，蓝=探针）。
6. 引脚约定：E/G `pins=[out+,out-,ctrl+,ctrl-]`；H/F `pins=[out+,out-]` 且 value 含 `sense=V1`；OPAMP `pins=[out,in+,in-]`；探针电流 pin1→pin2 为正。
7. 文案中文、克制，像实验指导书：现象 + 数值 + 依据。

### 命令与测试

```bash
npm test -- --run      # Vitest，目前 121 个单测（引擎 + 识别 + 错题本 + 给答案/τ），必须全绿
npx tsc --noEmit       # 类型检查必须干净
npm run build          # 产出 dist/index.html 单文件
```

无头截图验证（Windows）：
```powershell
& 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' --headless --disable-gpu `
  --window-size=1280,800 --screenshot=out.png --virtual-time-budget=9000 "http://localhost:5191/?img=3"
```

---

## 4. 当前进度

**本版本新增（合并 probe_app 分支能力，原功能零删改）**：给答案板块（双模型 + 双重验证）、弛豫时间 τ 卡片与 `relaxation.ts`、样本从 6 扩到 14（新增 RL 一阶、RLC 串联、RLC 并联）。详见 `合并说明.md`。

**已完成**：单一内核 CircuitJS1（DC/瞬态/探针/KCL/奇异诊断）；识别管线（VLM 接口/校验器/叠加层/待确认）；纯 SVG 电路图画布（标准符号、net 总线走线、BFS 自动布局 + 原图 bbox 排版、拖拽改线、探针读数卡）；手绘画板识别；属性面板改元件类型（识别把 L 认成 R 可一键修正）；单文件打包。

**进行中/待做**：见下方分工。

## 5. 四人分工计划（每人一个分支，接口已划清）

### A · 求解引擎扩展（非线性器件） — `engine/`
- 加牛顿-拉夫逊迭代：二极管（指数模型 `Is·(exp(v/Vt)-1)`）、NPN/PNP 三极管（Ebers-Moll 简化），DC 工作点求解
- `ComponentType` 增加 `"D" | "NPN" | "PNP"`（**新增字段允许，已有字段名不改**）；value 语法如 `Is=1e-14 n=1` / `beta=100`
- 验收：新增 ≥6 单测（二极管钳位、LED 压降、三极管放大区/饱和区、整流半波），与手算误差 <1%；不收敛时显式报「不收敛 + 初始点建议」，禁止静默
- 交付：`engine/nonlinear.ts` + 单测；不碰 UI

### B · 识别扩展（复杂模拟电路） — `recognition/`
- vlm.ts system prompt 增加二极管/三极管/电解电容规则（type 白名单同步）；sketch.ts 增加符号：二极管（三角+竖线）、三极管（圆内三线/简化符号）
- validate.ts 增加规则：三极管三引脚必须三个不同 net；二极管极性标注
- 新增 3 张样本图（含二极管整流、三极管放大）进 sampleImages.ts（**必须配教材答案**）
- 验收：样本图载入后校验器 0 错误；手绘二极管可被识别；识别错误样本必须落 uncertain 而不是猜

### C · 错题本 + 第三拍（扫参/导出/分享） — `store/` + `components/`
- 错题本（P2）：`store/history.ts`（MistakeEvent/Problem，字段名照抄追加提示词）+ IndexedDB(idb-keyval) + dhash 感知哈希同题/同类提醒 + 顶部「实验台/错题本(N)」页签 + 统计列 + 再做一次（mastery 更新）+ 导出/导入 JSON，上限 200 题
- 第三拍（P3）：扫参滑块（0.1×–3×，Web Worker 算 60 点）、双探针 A/B 差分、导出 .cir(ngspice 兼容)/SVG/PNG/打印报告页、lz-string 分享链接 `#c=`
- 验收：刷新后题库仍在；同图再传出现「这道题你做过」；滑块拖动不卡（performance.now 实测均帧 <16ms）；.cir 在 ngspice 跑通并贴输出

### D · 产品化打磨与质量（走向"成熟产品"） — 全栈
- P4：单位符号统一（kΩ/µF/mA）+ 解析失败给「可能是 10 kΩ?」建议；状态条三态合一（绿/琥珀/红）；节点命名保留原图标注，地面板只显示「地」；KCL <1e-9 显示 ✔；左栏折叠成「载入题目/我建电路」；Ctrl+Z/Ctrl+Shift+Z ≥20 步；键盘操作（←→调值、Tab 跳元件、Esc 取消）；空状态/错误态文案
- 质量：20 张真实作业照片实测识别准确率并出报告；端到端截图回归（1280/390 两档）；README 持续更新；90 秒演示录屏脚本
- 验收：P4 清单逐条自查；所有测试 + tsc 全绿后才许合并

### 合并规则
- 每人只动自己目录（公共文件 types.ts / App.tsx 改动需在群里先说）
- 合并前必须：`npm test` 全绿 + `npx tsc --noEmit` 干净 + 5 行以内说明（做了什么/没做什么/怎么验）

## 6. 已知限制（诚实清单）

- 弛豫时间 τ 只支持单 C、单 L、单 L 单 C（多储能元件拓扑暂不给 τ，仅给波形）
- **受控源 E / G / H / F 暂不可解**：CircuitJS1 里它们是“芯片式”四端符号，适配层还没接成四端语义；自研 MNA 移除后不再有回退
- 手绘识别仍只覆盖 R/L/C/V/地/导线，运放与三极管需手动建
- 真实 VLM 识别准确率未经大量实测 → D 的 20 图实测
- 机构接口、报告云端同步、账号体系：不做（纯前端定位）
