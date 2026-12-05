// @ts-nocheck
// 第三方源码：CircuitJS1 (github.com/pfalstad/circuitjs1)，GPL-2.0，按原样引入。
// 不参与本项目的类型检查（原项目的 tsconfig 与我们的严格度不同），只改交互处，不改其内部。
/*
    Copyright (C) Paul Falstad and Iain Sharp

    This file is part of CircuitJS1.

    CircuitJS1 is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 2 of the License, or
    (at your option) any later version.

    CircuitJS1 is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with CircuitJS1.  If not, see <http://www.gnu.org/licenses/>.
*/

import { CirSim } from "./CirSim";

export class MyCommand {
    menu: string;
    className: string;
    constructor(menu: string, className: string) {
        this.menu = menu;
        this.className = className;
    }
    execute(): void {
        CirSim.theApp.commands.menuPerformed(this.menu, this.className);
    }
    getMenuName(): string { return this.menu; }
    getItemName(): string { return this.className; }
    setItemName(name: string): void { this.className = name; }
}
