// @ts-nocheck
// 第三方源码：CircuitJS1 (github.com/pfalstad/circuitjs1)，GPL-2.0，按原样引入。
// 不参与本项目的类型检查（原项目的 tsconfig 与我们的严格度不同），只改交互处，不改其内部。
import { Color } from "./Color";
import { Point } from "./Point";

const c = new Color(100, 150, 200);
console.log(c.getHexValue());
console.log(Color.red.toString());
console.log(new Color(Color.black, Color.white, 0.5).getHexValue());

const p = new Point(10, 20);
p.move(1, 5);
console.log(p);

