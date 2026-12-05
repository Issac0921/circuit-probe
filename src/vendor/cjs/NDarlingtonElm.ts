// @ts-nocheck
// 第三方源码：CircuitJS1 (github.com/pfalstad/circuitjs1)，GPL-2.0，按原样引入。
// 不参与本项目的类型检查（原项目的 tsconfig 与我们的严格度不同），只改交互处，不改其内部。
import { DarlingtonElm } from "./DarlingtonElm";

export class NDarlingtonElm extends DarlingtonElm {
    constructor(xx: number, yy: number) { super(xx, yy, false); }
    getDumpClass(): Function { return DarlingtonElm; }
}
