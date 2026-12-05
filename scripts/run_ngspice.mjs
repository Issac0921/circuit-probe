// 用 ngspice(WASM, eecircuit-engine) 跑一份 .cir 网表，打印 .op 结果
// 用法：
//   npm i eecircuit-engine          # 只在跑这个脚本时需要，不进前端依赖
//   node scripts/run_ngspice.mjs ../probe.cir
// 说明：从应用右栏「导出 SPICE 网表 .cir」拿到文件后，可以直接用这个脚本对答案。
import { readFileSync } from "node:fs";
import { Simulation } from "eecircuit-engine";

const file = process.argv[2];
if (!file) {
  console.error("用法: node scripts/run_ngspice.mjs <file.cir>");
  process.exit(1);
}

// ngspice 的 raw 解析对非 ASCII 标题不友好：注释行只保留 ASCII
const raw = readFileSync(file, "utf8");
const netlist = raw
  .split("\n")
  .map((l) => (l.trimStart().startsWith("*") ? l.replace(/[^\x20-\x7E]/g, "") : l))
  .join("\n");

const sim = new Simulation();
await sim.start();
await new Promise((r) => setTimeout(r, 300)); // 等仿真循环停在“等下一条网表”
sim.setNetList(netlist);

let res = null;
for (let i = 0; i < 3 && !res; i++) {
  res = await Promise.race([sim.runSim(), new Promise((r) => setTimeout(() => r(null), 8000))]);
}
if (!res) {
  console.error("没有拿到结果；ngspice 输出：", sim.getInfo().slice(-800));
  process.exit(2);
}

console.log(`# ${file}  (points=${res.numPoints})`);
for (const d of res.data) {
  const v = d.values[0];
  const n = typeof v === "number" ? v : v?.real;
  console.log(`${d.name} = ${Number(n).toPrecision(6)}`);
}
process.exit(0);
