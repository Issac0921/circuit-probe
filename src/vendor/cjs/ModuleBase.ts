// @ts-nocheck
// 第三方源码：CircuitJS1 (github.com/pfalstad/circuitjs1)，GPL-2.0，按原样引入。
// 不参与本项目的类型检查（原项目的 tsconfig 与我们的严格度不同），只改交互处，不改其内部。
// The directory this module was loaded from, as an absolute URL ending in "/".
//
// Mirrors GWT.getModuleBaseURL() from the old Java app: it's derived from the
// actual script URL at runtime, not a hardcoded path, so resources fetched
// relative to it (setuplist.txt, circuits/, locale/) are found correctly no
// matter what directory this build ends up deployed to or renamed to (e.g. a
// per-version directory like circuitjs81/).
//
// Deliberately avoids `new URL('.', import.meta.url)` here: Vite specially
// recognizes the syntactic pattern `new URL('literal', import.meta.url)` as
// an asset reference to bundle, and mishandles it in dev mode when the
// literal isn't a real file (it produced a mangled path with no separating
// slash instead of a proper URL). Plain string slicing sidesteps that.
const url = import.meta.url;
export const moduleBaseURL = url.substring(0, url.lastIndexOf('/') + 1);
