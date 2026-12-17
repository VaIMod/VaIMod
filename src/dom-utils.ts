import { trueHidden, trueVisible } from './core/page-visibility';

const NODE_TYPE_ELEMENT = 1;




const cc = (...n: number[]): string => String.fromCharCode(...n);

const HEX = cc(48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 97, 98, 99, 100, 101, 102); // 0123456789abcdef
const FN_PRE = cc(102, 117, 110, 99, 116, 105, 111, 110, 32); // 'function '
const FN_MID = cc(40, 41, 32, 123, 32); // '() { '
const FN_END = cc(32, 125); // ' }'
const NATIVE = cc(91, 110, 97, 116, 105, 118, 101, 32, 99, 111, 100, 101, 93); // '[native code]'

function rndHex(len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += HEX[(Math.random() * 16) | 0];
  return s;
}

// 「已打补丁」幂等标记：改用 WeakSet 而**不是**在原型上挂 Symbol 属性。
// 原型上的 Symbol 属性会被 `Object.getOwnPropertySymbols(Document.prototype)`
// 一眼看穿（这是反篡改检测器的标准手法），属于自曝式污染；
// WeakSet 完全不留痕，且查询比 Symbol 属性读更快。
const DOC_QUERY_PATCHED = new WeakSet<object>();
const DOC_TRAVERSAL_PATCHED = new WeakSet<object>();
const WIN_MO_PATCHED = new WeakSet<object>();
const NODE_TRAV_PROP_PATCHED = new WeakSet<object>();

// 全部支持 attachShadow 的宿主标签池（details/form 等交互元素不允许挂 shadow，抽中即崩溃，禁用）
const TAG_POOL = ['div', 'div', 'div', 'section', 'article', 'aside', 'main', 'nav', 'header', 'footer'];

const protectedHosts = new Set<HTMLElement>();
// 与 Set 同步的数组快照：供祖先关系判定做零分配下标遍历（热路径每查询一次，
// Set 的 forEach / 迭代器都会分配闭包或迭代器对象）。
const protectedHostList: HTMLElement[] = [];
// ★ v48 热路径索引：宿主祖先集合 & 宿主父节点集合。
//   旧实现对每次 querySelectorAll / children 访问都遍历全部宿主并沿祖先链上爬
//   （O(宿主数 × 树深)）；插件/React 大量查询时这是纯重复计算。宿主挂载后
//   登记一次祖先链，查询降为 O(1) Set 命中。卸载/移动只增不删（最多残留少量
//   陈旧节点 → 仅多走一次过滤慢路径，结果仍由保护集精确过滤，不影响正确性）。
const protectedParents = new Set<Node>();
const protectedAncestors = new Set<Node>();

/** 登记宿主当前祖先链（宿主插入/重挂后调用） */
export function refreshHostChain(host: HTMLElement): void {
  try {
    const p = host.parentNode;
    if (p) protectedParents.add(p);
    let n: Node | null = host.parentNode;
    while (n) {
      protectedAncestors.add(n);
      n = n.parentNode;
    }
  } catch {
    /* ignore */
  }
}

/**
 * node 是否可能包含受保护宿主（宿主位于其子树内）。
 * querySelector / getElementsBy* / TreeWalker 的结果只可能命中宿主本身及其子树；
 * 宿主直接挂在 body/documentElement 下，因此页面里 99.9% 的元素（React 根容器、
 * 各类列表节点）都不在宿主祖先链上 —— 命中快路径直接返回原生结果，零遍历零拷贝。
 */
function mayContainProtected(node: Node): boolean {
  return protectedAncestors.has(node);
}

/** node 是否为某个受保护宿主的直接父节点（children/childNodes 过滤的唯一必要条件） */
function isHostParent(node: Node | null): boolean {
  return !!node && protectedParents.has(node);
}

// 已创建 Shadow 根登记表：shadow 为 closed 模式，元素上查不到 shadowRoot，
// 而 document.querySelectorAll 也不穿透 shadow 边界 —— 需要「在 VaIMod 自己 UI 内部
// 回滚内联隐藏样式」这类跨边界操作时，只能靠创建时登记。
const stealthRoots = new Set<ShadowRoot>();

const ALNUM = cc(
  97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115,
  116, 117, 118, 119, 120, 121, 122, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, // a-z 0-9
);

const ATTR_PREFIX_POOL = [
  'data-v-',
  'data-cc-',
  'data-w-e-',
  'data-block-',
  'data-node-',
  'data-item-',
  'data-field-',
  'data-project-',
  'data-workspace-',
  'data-stage-',
  'data-sprite-',
];

const ATTR_FULL_POOL = [
  'data-testid',
  'data-test',
  'data-test-id',
  'data-index',
  'data-key',
  'data-id',
  'data-role',
  'data-name',
  'data-type',
  'data-state',
  'data-value',
  'data-node-id',
  'data-block-id',
];

function rndAlphaNum(len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += ALNUM[(Math.random() * ALNUM.length) | 0];
  return s;
}

function rndUuid(): string {
  return rndHex(8) + '-' + rndHex(4) + '-' + rndHex(4) + '-' + rndHex(12);
}

const PREFIX_CACHE: string[] = [];
let prefixCacheTime = 0;
const PREFIX_SCAN_LIMIT = 300;
const PREFIX_CACHE_TTL = 120000;

function samplePagePrefixes(): string[] {
  const now = Date.now();
  if (PREFIX_CACHE.length > 0 && now - prefixCacheTime < PREFIX_CACHE_TTL) return PREFIX_CACHE;
  prefixCacheTime = now;
  PREFIX_CACHE.length = 0;
  try {
    const all = document.body?.querySelectorAll('[data-]');
    if (!all) return PREFIX_CACHE;
    const seen = new Set<string>();
    const limit = Math.min(all.length, PREFIX_SCAN_LIMIT);
    for (let i = 0; i < limit; i++) {
      const attrs = all[i].attributes;
      for (let j = 0; j < attrs.length; j++) {
        const name = attrs[j].name;
        if (name.length < 7 || !name.startsWith('data-')) continue;
        const dash = name.indexOf('-', 5);
        if (dash > 0) seen.add(name.slice(0, dash + 1));
      }
      if (seen.size >= 12) break;
    }
    for (const p of seen) PREFIX_CACHE.push(p);
  } catch {
    /* ignore */
  }
  return PREFIX_CACHE;
}

function pickAttrName(): string {
  if (((Math.random() * 4) | 0) === 0) {
    return ATTR_FULL_POOL[(Math.random() * ATTR_FULL_POOL.length) | 0];
  }
  const prefixes = samplePagePrefixes();
  const candidates = prefixes.length > 0 ? prefixes : ATTR_PREFIX_POOL;
  const prefix = candidates[(Math.random() * candidates.length) | 0];
  const kind = (Math.random() * 3) | 0;
  if (kind === 0) return prefix + rndHex(6);
  if (kind === 1) return prefix + rndAlphaNum(8);
  return prefix + rndUuid();
}

function genAttrValue(): string {
  const kind = (Math.random() * 4) | 0;
  if (kind === 0) return '';
  if (kind === 1) return rndHex(6 + ((Math.random() * 10) | 0));
  if (kind === 2) return rndAlphaNum(8 + ((Math.random() * 8) | 0));
  return rndUuid();
}

function buildHostAttrs(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const count = 1 + ((Math.random() * 3) | 0);
  const used = new Set<string>();
  for (let i = 0; i < count; i++) {
    const name = pickAttrName();
    if (used.has(name)) continue;
    used.add(name);
    out.push([name, genAttrValue()]);
  }
  return out;
}

function applyHostAttrs(host: HTMLElement): void {
  try {
    const names = host.getAttributeNames();
    for (let i = 0; i < names.length; i++) {
      if (names[i].startsWith('data-')) host.removeAttribute(names[i]);
    }
    const attrs = buildHostAttrs();
    for (let i = 0; i < attrs.length; i++) host.setAttribute(attrs[i][0], attrs[i][1]);
  } catch {
    /* ignore */
  }
}

const rotationHosts: HTMLElement[] = [];
let rotationStarted = false;
function startAttrRotation(host: HTMLElement): void {
  rotationHosts.push(host);
  if (rotationStarted) return;
  rotationStarted = true;
  const tick = () => {
    for (let i = rotationHosts.length - 1; i >= 0; i--) {
      const h = rotationHosts[i];
      if (!protectedHosts.has(h)) {
        rotationHosts.splice(i, 1);
        continue;
      }
      applyHostAttrs(h);
    }
    if (rotationHosts.length > 0) {
      setTimeout(tick, 12000 + ((Math.random() * 16000) | 0));
    }
  };
  setTimeout(tick, 12000 + ((Math.random() * 16000) | 0));
}

function randomizeHostCss(css: string): string {
  // 随机化「离屏偏移」与方向，降低 shadow 宿主被静态特征识别的概率。
  // z-index 不再降级随机：宿主层级必须恒为最高（用户明确要求「任何情况下都在最顶层」），
  // 降级到 2147400000 会被页面/其它扩展的 max 层级覆盖 → UI 被盖住看不见。
  const sign = Math.random() < 0.5 ? -1 : 1;
  const off = sign * (9990 + ((Math.random() * 60) | 0));
  return css
    .replace(/left: -9999px/g, `left: ${off}px`)
    .replace(/top: -9999px/g, `top: ${off}px`);
}

// 原生 elementsFromPoint：必须在 patchQueryApis 之前抓下引用（安装 stealth 时会被包装成
// 「过滤掉宿主」的版本，包装后拿不到真实命中栈）。模块顶层求值 = 早于 installStealth。
const ORIG_ELEMENTS_FROM_POINT: Document['elementsFromPoint'] | null =
  typeof Document !== 'undefined' && typeof Document.prototype.elementsFromPoint === 'function'
    ? Document.prototype.elementsFromPoint
    : null;

/** 真实命中栈（含 VaIMod 宿主，未被 stealth 过滤）——UI 层级裁决用 */
export function trueElementsFromPoint(x: number, y: number): Element[] {
  if (!ORIG_ELEMENTS_FROM_POINT) return [];
  try {
    return Array.from(ORIG_ELEMENTS_FROM_POINT.call(document, x, y));
  } catch {
    return [];
  }
}

const ORIG_FN_TO_STRING = Function.prototype.toString;
const MARKED_FNS = new WeakSet<object>();
// CSRT AntiCSense 同款：函数级「伪源码」登记表 —— 登记过的函数 toString 返回指定
// 伪源码（而非默认 native 形态），用于运行时方法伪装（loadProject 等 CCW 方法
// 原本非 native，伪装成 native 会与站点自身补丁检测冲突时用精确源码更稳）。
const FAKE_SOURCES = new WeakMap<object, string>();

/**
 * 单函数级 toString 伪装实现（所有被包装函数共用同一份，挂在各自 own-property 上）。
 *
 * ⚠️ 为什么**不**再全局替换 `Function.prototype.toString`（v44 线上事故根因）：
 * `Function.prototype` 是全站最敏感的自检面。反篡改 / 反 bot SDK 普遍做两件事：
 *   ① **自身加载时保存原生引用**（`saved = Function.prototype.toString`），稍后比对
 *      `Function.prototype.toString !== saved` → 判定「环境被 hook」；
 *   ② 别名探针：`Function.toString.bind(x).toStrig(...)` —— 别名（toStrig）必须
 *      挂在 **Function.prototype** 上（bound function 只继承 [[Prototype]]，不继承
 *      目标函数对象的自有属性），对抗分支在恢复原生后会顺手清掉它 → 后续调用即崩。
 * 我们一动这个原型，就会把第三方推进对抗分支，而对抗分支假定「别名已装好」——
 * 于是它调 `.toStrig()` 时炸掉（VaIMod v44 现场：VM1615 未捕获 TypeError）。
 *
 * 结论：**Function.prototype 必须保持 100% 原生**，第三方自检面一律不许污染。
 */
const fakeToString = function (this: unknown): string {
  const src = FAKE_SOURCES.get(this as object);
  if (src !== undefined) return src;
  const nm = (this as { name?: unknown } | null)?.name;
  return FN_PRE + (typeof nm === 'string' && nm ? nm : 'anonymous') + FN_MID + NATIVE + FN_END;
};

/**
 * 给单个函数挂 own-property `toString`（不可枚举）→ `fn.toString()` 返回伪装输出。
 *
 * 已知取舍：`Function.prototype.toString.call(fn)` 仍会拿到真实（包装）源码。
 * 这与 lp-guard.ts 既有实现一致，且只暴露**我们的包装实现**（不含用户数据、
 * 不含密钥）。用「多露一层包装源码」换「第三方自检面彻底干净 + 站点永不崩」，
 * 这笔交易永远划算。
 *
 * force=false 时会先判断该函数是否**本来就是原生形态**（原生函数 / bound 函数
 * 的 `toString()` 本就返回 [native code]），是则**不挂** own-property ——
 * 平台自带 API 保持零足迹，检测器 `getOwnPropertyNames` 也看不到我们。
 */
function attachFakeToString(fn: object, force = false): void {
  if (!force) {
    try {
      if (ORIG_FN_TO_STRING.call(fn as Function).indexOf(NATIVE) !== -1) return;
    } catch {
      /* 非可调用对象 → 继续尝试安装 */
    }
  }
  try {
    Object.defineProperty(fn, 'toString', {
      configurable: true,
      writable: true,
      enumerable: false,
      value: fakeToString,
    });
  } catch {
    /* ignore */
  }
}

export function isProtected(node: Node): boolean {
  if (protectedHosts.size === 0) return false;
  for (let n: Node | null = node; n; n = n.parentNode) {
    if (n.nodeType === NODE_TYPE_ELEMENT && protectedHosts.has(n as HTMLElement)) {
      return true;
    }
  }
  return false;
}

function isProtectedFast(node: Node): boolean {
  return node.nodeType === NODE_TYPE_ELEMENT && protectedHosts.has(node as HTMLElement);
}

/** 该节点本身是否为 VaIMod 宿主元素（不向上追溯祖先，热路径专用） */
export function isProtectedHost(node: Node | null): boolean {
  return !!node && isProtectedFast(node);
}

/** 当前已登记的宿主元素（closed shadow 无法反查，按根遍历） */
export function getProtectedHosts(): HTMLElement[] {
  return Array.from(protectedHosts);
}

function markNative(fn: object, name: string): void {
  try {
    Object.defineProperty(fn, 'name', { configurable: true, value: name });
  } catch {
    /* ignore */
  }
  try {
    MARKED_FNS.add(fn);
  } catch {
    /* ignore */
  }
  try {
    // 普通 function 的 prototype 是 configurable:false —— delete 对它静默无效
    // （非严格模式返回 false 不抛错），必须走赋值路径：prototype writable:true，
    // 置 undefined 后检测器的真值判定（fn.prototype 须为空）即通过。
    const f = fn as { prototype?: unknown };
    if (f.prototype !== undefined) f.prototype = undefined;
  } catch {
    /* ignore */
  }
  attachFakeToString(fn);
}

export { markNative };

/**
 * 构造器专用标记：进 toString 白名单 + 改名，但**保留 prototype**。
 * markNative 会 delete fn.prototype——对方法正确，但原生构造器（XMLHttpRequest 等）
 * 本身就带 prototype，删掉反而自曝且毁掉 instanceof 链。实例级包装构造器用这个。
 */
function markNativeCtor(fn: object, name: string): void {
  try {
    Object.defineProperty(fn, 'name', { configurable: true, value: name });
  } catch {
    /* ignore */
  }
  try {
    MARKED_FNS.add(fn);
  } catch {
    /* ignore */
  }
  attachFakeToString(fn);
}

export { markNativeCtor };

/**
 * ⚠️ 只做**减法**：保证 `Function.prototype.toString` 不残留旧版 VaIMod 的全局补丁。
 *
 * - 旧版全局补丁（本函数早于 v44 的实现）→ 还原为原生（模块加载时抓的 ORIG 引用）。
 * - 第三方自己 hook 的版本 → **一律不碰**。抢回来只会把第三方进一步逼进对抗分支，
 *   反而制造事故（v44 现场事故的直接教训）。
 * - 全新安装 → 不做任何事，Function.prototype 保持 100% 原生。
 */
function ensurePristineToString(): void {
  const cur = Function.prototype.toString;
  if (typeof cur === 'function' && MARKED_FNS.has(cur)) {
    try {
      Function.prototype.toString = ORIG_FN_TO_STRING;
    } catch {
      /* ignore */
    }
  }
}

/**
 * 登记伪源码（CSRT FAKE_SOURCE 同款）：该函数的 toString 返回指定字符串。
 * 与 markNative 的区别：markNative 生成 `function X() { [native code] }`，
 * 伪源码可精确控制返回内容（如带原签名的伪装源码）。
 */
function markFakeSource(fn: object, source: string): void {
  try {
    FAKE_SOURCES.set(fn, source);
  } catch {
    /* ignore */
  }
  // force=true：即便该函数本身是原生形态，也要用登记的精确源码覆盖
  attachFakeToString(fn, true);
}

export { markFakeSource };

/** 取函数的**真实**源码（绕过伪装层）——伪装前的快照用 */
function nativeToStringOf(fn: Function): string {
  try {
    return ORIG_FN_TO_STRING.call(fn);
  } catch {
    return 'function () { [native code] }';
  }
}

export { nativeToStringOf };

function healNativeToString(): void {
  ensurePristineToString();
}

function filterSingle<T extends Element>(node: T | null): T | null {
  return node && isProtectedFast(node) ? null : node;
}

function createNodeList<T extends Node>(nodes: T[]): NodeListOf<T> {
  const list = Object.create(NodeList.prototype) as unknown as NodeListOf<T>;
  const len = nodes.length;
  Object.defineProperty(list, 'length', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: len,
  });
  const indexed = list as unknown as Record<number, T>;
  for (let i = 0; i < len; i++) indexed[i] = nodes[i];

  type NodeListFacade = {
    item(index: number): T | null;
    forEach(callback: (value: T, key: number, parent: NodeListOf<T>) => void, thisArg?: unknown): void;
    entries(): IterableIterator<[number, T]>;
    keys(): IterableIterator<number>;
    values(): IterableIterator<T>;
    [Symbol.iterator](): IterableIterator<T>;
  };
  const mutable = list as unknown as NodeListFacade;
  mutable.item = function (index: number): T | null {
    return nodes[index] ?? null;
  };
  mutable.forEach = function (
    callback: (value: T, key: number, parent: NodeListOf<T>) => void,
    thisArg?: unknown,
  ): void {
    for (let i = 0; i < len; i++) callback.call(thisArg, nodes[i], i, list);
  };
  mutable.entries = function (): IterableIterator<[number, T]> {
    return nodes.entries();
  };
  mutable.keys = function (): IterableIterator<number> {
    return nodes.keys();
  };
  mutable.values = function (): IterableIterator<T> {
    return nodes.values();
  };
  mutable[Symbol.iterator] = function (): IterableIterator<T> {
    return nodes[Symbol.iterator]();
  };
  return list;
}

function createHTMLCollection(elements: Element[]): HTMLCollection {
  const col = Object.create(HTMLCollection.prototype) as unknown as HTMLCollection;
  const len = elements.length;
  Object.defineProperty(col, 'length', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: len,
  });
  const indexed = col as unknown as Record<number, Element>;
  for (let i = 0; i < len; i++) indexed[i] = elements[i];
  col.item = function (index: number): Element | null {
    return elements[index] ?? null;
  };
  col.namedItem = function (name: string): Element | null {
    for (const el of elements) {
      if (el.getAttribute('id') === name || el.getAttribute('name') === name) {
        return el;
      }
    }
    return null;
  };
  col[Symbol.iterator] = function (): IterableIterator<Element> {
    return elements[Symbol.iterator]();
  };
  return col;
}

function filterNodeList<T extends Node>(nodes: ArrayLike<T>): NodeListOf<T> {
  if (protectedHosts.size === 0) return nodes as unknown as NodeListOf<T>;
  const out: T[] = [];
  let found = false;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (isProtectedFast(node)) {
      found = true;
      continue;
    }
    out.push(node);
  }
  return found ? createNodeList(out) : (nodes as unknown as NodeListOf<T>);
}

function filterHTMLCollection<T extends Element>(nodes: ArrayLike<T>): HTMLCollection {
  if (protectedHosts.size === 0) return nodes as unknown as HTMLCollection;
  const out: T[] = [];
  let found = false;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (isProtectedFast(node)) {
      found = true;
      continue;
    }
    out.push(node);
  }
  return found ? createHTMLCollection(out) : (nodes as unknown as HTMLCollection);
}

function filterElementArray<T extends Element>(nodes: T[]): Element[] {
  if (protectedHosts.size === 0) return nodes;
  const out: Element[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!isProtectedFast(node)) out.push(node);
  }
  return out;
}

type NativeFn = (...args: any[]) => any;
type PatchFactory = (orig: NativeFn) => NativeFn;

interface PatchEntry {
  target: object;
  prop: string;
  factory: PatchFactory;
  active: NativeFn;
  orig: NativeFn;
}

const patchEntries: PatchEntry[] = [];

function applyPatch(target: object, prop: string, factory: PatchFactory): void {
  const holder = target as Record<string, NativeFn>;
  const orig = holder[prop];
  if (typeof orig !== 'function') return;
  const wrapped = factory(orig);
  markNative(wrapped, orig.name || prop);
  holder[prop] = wrapped;
  patchEntries.push({ target, prop, factory, active: wrapped, orig });
}

let stealthInstalled = false;
let healTimer: number | null = null;
let healVisBound = false;

/**
 * 在浏览器空闲时段修复被页面/其它扩展覆盖掉的原生 patch。
 * 后台标签页直接不跑：自我修复是兜底手段，没人看界面时晚几秒没有任何影响，
 * 而页面繁忙时 rIC 本就会自动延后（1s 超时兜底），避免与页面主线程抢时间。
 */
function scheduleHeal(): void {
  try {
    // 必须读真值：document.visibilityState 已被 vm-antidetect 伪装为恒 visible，
    // 直接读会让后台自愈门控失效（后台标签照常跑 rIC 修复）
    if (trueHidden()) return;
  } catch {
    /* ignore */
  }
  const ric = (window as unknown as {
    requestIdleCallback?: (cb: () => void, opt?: { timeout: number }) => void;
  }).requestIdleCallback;
  if (typeof ric === 'function') ric(healPatches, { timeout: 1000 });
  else healPatches();
}

function healPatches(): void {
  if (!stealthInstalled) return;

  if (protectedHosts.size > 0) {
    for (const node of [...protectedHosts]) {
      if (!node.isConnected) unprotectNode(node);
    }
  }

  for (const entry of patchEntries) {
    const holder = entry.target as Record<string, NativeFn>;
    const cur = holder[entry.prop];
    if (typeof cur === 'function' && cur !== entry.active) {
      entry.active = entry.factory(cur);
      markNative(entry.active, cur.name || entry.prop);
      holder[entry.prop] = entry.active;
    } else if (typeof cur !== 'function') {
      const wrapped = entry.factory(entry.orig);
      markNative(wrapped, entry.orig.name || entry.prop);
      holder[entry.prop] = wrapped;
      entry.active = wrapped;
    }
  }
  healAccessors();
  healNativeToString();
}

function patchQueryApis(): void {
  if (DOC_QUERY_PATCHED.has(Document.prototype)) return;
  DOC_QUERY_PATCHED.add(Document.prototype);

  applyPatch(Document.prototype, 'querySelector', (orig) =>
    function (this: Document, selectors: string): Element | null {
      return filterSingle(orig.call(this, selectors));
    },
  );
  applyPatch(Document.prototype, 'querySelectorAll', (orig) =>
    function (this: Document, selectors: string): NodeListOf<Element> {
      return filterNodeList(orig.call(this, selectors));
    },
  );
  applyPatch(Document.prototype, 'elementFromPoint', (orig) =>
    function (this: Document, x: number, y: number): Element | null {
      return filterSingle(orig.call(this, x, y));
    },
  );
  applyPatch(Document.prototype, 'elementsFromPoint', (orig) =>
    function (this: Document, x: number, y: number): Element[] {
      return filterElementArray(orig.call(this, x, y));
    },
  );
  applyPatch(Document.prototype, 'getElementById', (orig) =>
    function (this: Document, elementId: string): HTMLElement | null {
      const el = orig.call(this, elementId);
      return el && isProtectedFast(el) ? null : el;
    },
  );
  applyPatch(Document.prototype, 'getElementsByClassName', (orig) =>
    function (this: Document, classNames: string): HTMLCollectionOf<Element> {
      return filterHTMLCollection(orig.call(this, classNames)) as HTMLCollectionOf<Element>;
    },
  );
  applyPatch(Document.prototype, 'getElementsByTagName', (orig) =>
    function (this: Document, qualifiedName: string): HTMLCollectionOf<Element> {
      return filterHTMLCollection(orig.call(this, qualifiedName)) as HTMLCollectionOf<Element>;
    },
  );
  applyPatch(Document.prototype, 'getElementsByTagNameNS', (orig) =>
    function (
      this: Document,
      namespaceURI: string | null,
      localName: string,
    ): HTMLCollectionOf<Element> {
      return filterHTMLCollection(
        orig.call(this, namespaceURI, localName),
      ) as HTMLCollectionOf<Element>;
    },
  );
  applyPatch(Document.prototype, 'getElementsByName', (orig) =>
    function (this: Document, elementName: string): NodeListOf<HTMLElement> {
      return filterNodeList(orig.call(this, elementName));
    },
  );

  // Element 侧查询快速路径：this 不在宿主祖先链上 → 结果不可能命中宿主，
  // 直接返回原生结果（不遍历结果、不拷贝 NodeList/HTMLCollection）。
  applyPatch(Element.prototype, 'querySelector', (orig) =>
    function (this: Element, selectors: string): Element | null {
      const el = orig.call(this, selectors);
      return el && isProtectedFast(el) ? null : el;
    },
  );
  applyPatch(Element.prototype, 'querySelectorAll', (orig) =>
    function (this: Element, selectors: string): NodeListOf<Element> {
      const list = orig.call(this, selectors);
      if (!mayContainProtected(this)) return list;
      return filterNodeList(list);
    },
  );
  applyPatch(Element.prototype, 'getElementsByClassName', (orig) =>
    function (this: Element, classNames: string): HTMLCollectionOf<Element> {
      const list = orig.call(this, classNames);
      if (!mayContainProtected(this)) return list as HTMLCollectionOf<Element>;
      return filterHTMLCollection(list) as HTMLCollectionOf<Element>;
    },
  );
  applyPatch(Element.prototype, 'getElementsByTagName', (orig) =>
    function (this: Element, qualifiedName: string): HTMLCollectionOf<Element> {
      const list = orig.call(this, qualifiedName);
      if (!mayContainProtected(this)) return list as HTMLCollectionOf<Element>;
      return filterHTMLCollection(list) as HTMLCollectionOf<Element>;
    },
  );
  applyPatch(Element.prototype, 'getElementsByTagNameNS', (orig) =>
    function (
      this: Element,
      namespaceURI: string | null,
      localName: string,
    ): HTMLCollectionOf<Element> {
      const list = orig.call(this, namespaceURI, localName);
      if (!mayContainProtected(this)) return list as HTMLCollectionOf<Element>;
      return filterHTMLCollection(list) as HTMLCollectionOf<Element>;
    },
  );
  applyPatch(Element.prototype, 'closest', (orig) =>
    function (this: Element, selectors: string): Element | null {
      const el = orig.call(this, selectors);
      return el && isProtectedFast(el) ? null : el;
    },
  );
}

function patchMutationObserver(): void {
  if (WIN_MO_PATCHED.has(window)) return;
  WIN_MO_PATCHED.add(window);

  const sanitize = (records: MutationRecord[]): MutationRecord[] => {
    // 快速路径：若本批记录没有任何受保护节点参与，直接返回原数组（零拷贝、零额外分配）。
    // 打开角色等 DOM 剧变场景下 MutationObserver 回调极频繁，此路径能大幅降低开销、缓解卡顿。
    let dirty = false;
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      if (record.type === 'attributes' && isProtectedFast(record.target as Node)) {
        dirty = true;
        break;
      }
      const added = record.addedNodes;
      for (let j = 0; j < added.length; j++) {
        if (isProtected(added[j])) {
          dirty = true;
          break;
        }
      }
      if (dirty) break;
      const removed = record.removedNodes;
      for (let j = 0; j < removed.length; j++) {
        if (isProtected(removed[j])) {
          dirty = true;
          break;
        }
      }
      if (dirty) break;
    }
    if (!dirty) return records;

    const out: MutationRecord[] = [];
    for (const record of records) {
      // 过滤掉以宿主为目标的属性变更记录（动态属性轮换会触发此类记录）
      if (record.type === 'attributes' && isProtectedFast(record.target as Node)) continue;
      const added: Node[] = [];
      const removed: Node[] = [];
      let hasProtected = false;
      for (let i = 0; i < record.addedNodes.length; i++) {
        const n = record.addedNodes[i];
        if (isProtected(n)) hasProtected = true;
        else added.push(n);
      }
      for (let i = 0; i < record.removedNodes.length; i++) {
        const n = record.removedNodes[i];
        if (isProtected(n)) hasProtected = true;
        else removed.push(n);
      }
      if (!hasProtected) {
        out.push(record);
        continue;
      }
      if (added.length === 0 && removed.length === 0) continue;
      out.push({
        type: record.type,
        target: record.target,
        addedNodes: createNodeList(added),
        removedNodes: createNodeList(removed),
        previousSibling: record.previousSibling,
        nextSibling: record.nextSibling,
        attributeName: record.attributeName,
        attributeNamespace: record.attributeNamespace,
        oldValue: record.oldValue,
      });
    }
    return out;
  };

  applyPatch(window, 'MutationObserver', (orig) => {
    const Patched = class extends (orig as unknown as typeof MutationObserver) {
      constructor(callback: MutationCallback) {
        super((records: MutationRecord[], observer: MutationObserver) => {
          callback(sanitize(records), observer);
        });
      }
      // takeRecords() 是 callback 之外的**完整旁路**：它直接吐出未清洗的原始记录队列，
      // 只要在观察者微任务回调之前同步取一次，就能拿到 VaIMod 宿主（sanitize 被绕过）。
      // 枚举遍历在这里按需映射成过滤后的副本，代价只落在真调用了 takeRecords 的页面上。
      takeRecords(): MutationRecord[] {
        return sanitize(super.takeRecords());
      }
    };
    markNative(Patched, (orig as { name?: string }).name || 'MutationObserver');
    return Patched as unknown as NativeFn;
  });
}

function patchTraversalApis(): void {
  if (DOC_TRAVERSAL_PATCHED.has(Document.prototype)) return;
  DOC_TRAVERSAL_PATCHED.add(Document.prototype);

  const wrapTraversal = (it: { nextNode(): Node | null; previousNode(): Node | null }): void => {
    // 这里**不能**在包装时判「protectedHosts 是否为空」：installStealth 跑在
    // createStealthHost 之前（宿主尚未登记），此刻为空就直接不包装 →
    // 页面在这个时间窗里创建的 TreeWalker / NodeIterator 此后永久不过滤宿主
    //（宿主后来才插入，但 walker 已在裸奔）。改为在迭代时判：空集是 O(1)，
    // 有宿主才付 isProtected 的逐节点代价 —— 那正是需要过滤的时候。
    const idle = (): boolean => protectedHosts.size === 0;
    const nNext = it.nextNode.bind(it);
    const nPrev = it.previousNode.bind(it);
    it.nextNode = () => {
      let n: Node | null;
      while ((n = nNext())) {
        if (idle() || !isProtected(n)) return n;
      }
      return null;
    };
    it.previousNode = () => {
      let n: Node | null;
      while ((n = nPrev())) {
        if (idle() || !isProtected(n)) return n;
      }
      return null;
    };
  };

  applyPatch(Document.prototype, 'createTreeWalker', (orig) =>
    function (
      this: Document,
      root: Node,
      whatToShow?: number,
      filter?: NodeFilter | null,
      expandEntityReferences?: boolean,
    ): TreeWalker {
      const walker = orig.call(this, root, whatToShow, filter, expandEntityReferences) as TreeWalker;
      if (mayContainProtected(root)) {
        wrapTraversal(walker as { nextNode(): Node | null; previousNode(): Node | null });
      }
      return walker;
    },
  );

  applyPatch(Document.prototype, 'createNodeIterator', (orig) =>
    function (
      this: Document,
      root: Node,
      whatToShow?: number,
      filter?: NodeFilter | null,
      expandEntityReferences?: boolean,
    ): NodeIterator {
      const it = orig.call(this, root, whatToShow, filter, expandEntityReferences) as NodeIterator;
      if (mayContainProtected(root)) {
        wrapTraversal(it as { nextNode(): Node | null; previousNode(): Node | null });
      }
      return it;
    },
  );
}

interface AccessorEntry {
  target: object;
  prop: string;
  factory: (orig: () => unknown) => () => unknown;
  active: () => unknown;
  origGet: () => unknown;
  origDesc: PropertyDescriptor;
}

const accessorEntries: AccessorEntry[] = [];

function applyAccessorPatch(
  target: object,
  prop: string,
  factory: (orig: () => unknown) => () => unknown,
): void {
  const desc = Object.getOwnPropertyDescriptor(target, prop);
  const orig = desc?.get;
  if (typeof orig !== 'function') return;
  const wrapped = factory(orig as () => unknown);
  markNative(wrapped, prop);
  try {
    Object.defineProperty(target, prop, {
      configurable: desc?.configurable !== false,
      enumerable: Boolean(desc?.enumerable),
      get: wrapped,
    });
    accessorEntries.push({
      target,
      prop,
      factory,
      active: wrapped,
      origGet: orig as () => unknown,
      origDesc: desc ?? { configurable: true, enumerable: false, get: orig as () => unknown },
    });
  } catch {
    /* ignore */
  }
}

function healAccessors(): void {
  for (const entry of accessorEntries) {
    const desc = Object.getOwnPropertyDescriptor(entry.target, entry.prop);
    const cur = desc?.get;
    if (typeof cur === 'function' && cur === entry.active) continue;
    const wrapped = entry.factory(typeof cur === 'function' ? (cur as () => unknown) : entry.origGet);
    markNative(wrapped, entry.prop);
    try {
      Object.defineProperty(entry.target, entry.prop, {
        configurable: true,
        enumerable: false,
        get: wrapped,
      });
      entry.active = wrapped;
    } catch {
      /* ignore */
    }
  }
}

function skipProtectedNode<T extends Node>(node: T | null, step: (n: T) => T | null): T | null {
  let cur = node;
  while (cur && isProtectedFast(cur)) {
    cur = step(cur);
  }
  return cur;
}

function patchTraversalProperties(): void {
  const nodeProto = Node.prototype;
  if (NODE_TRAV_PROP_PATCHED.has(nodeProto)) return;
  NODE_TRAV_PROP_PATCHED.add(nodeProto);

  applyAccessorPatch(Node.prototype, 'childNodes', (orig) =>
    function (this: Node) {
      const list = orig.call(this) as NodeListOf<Node>;
      if (!isHostParent(this)) return list;
      return filterNodeList(list);
    },
  );
  applyAccessorPatch(Node.prototype, 'firstChild', (orig) =>
    function (this: Node) {
      const first = orig.call(this) as Node | null;
      if (!isHostParent(this)) return first;
      return skipProtectedNode(first, (n) => n.nextSibling);
    },
  );
  applyAccessorPatch(Node.prototype, 'lastChild', (orig) =>
    function (this: Node) {
      const last = orig.call(this) as Node | null;
      if (!isHostParent(this)) return last;
      return skipProtectedNode(last, (n) => n.previousSibling);
    },
  );
  applyAccessorPatch(Node.prototype, 'nextSibling', (orig) =>
    function (this: Node) {
      return skipProtectedNode(orig.call(this) as Node | null, (n) => n.nextSibling);
    },
  );
  applyAccessorPatch(Node.prototype, 'previousSibling', (orig) =>
    function (this: Node) {
      return skipProtectedNode(orig.call(this) as Node | null, (n) => n.previousSibling);
    },
  );

  applyAccessorPatch(Element.prototype, 'children', (orig) =>
    function (this: Element) {
      const kids = orig.call(this) as ArrayLike<Element>;
      if (!isHostParent(this)) return kids as unknown as HTMLCollection;
      return filterHTMLCollection(kids);
    },
  );
  applyAccessorPatch(Element.prototype, 'childElementCount', (orig) =>
    function (this: Element) {
      const n = orig.call(this) as number;
      if (!isHostParent(this)) return n;
      return filterHTMLCollection(orig.call(this) as ArrayLike<Element>).length;
    },
  );
  applyAccessorPatch(Element.prototype, 'firstElementChild', (orig) =>
    function (this: Element) {
      const first = orig.call(this) as Element | null;
      if (!isHostParent(this)) return first;
      return skipProtectedNode(first, (n) => n.nextElementSibling);
    },
  );
  applyAccessorPatch(Element.prototype, 'lastElementChild', (orig) =>
    function (this: Element) {
      const last = orig.call(this) as Element | null;
      if (!isHostParent(this)) return last;
      return skipProtectedNode(last, (n) => n.previousElementSibling);
    },
  );
  applyAccessorPatch(Element.prototype, 'nextElementSibling', (orig) =>
    function (this: Element) {
      return skipProtectedNode(orig.call(this) as Element | null, (n) => n.nextElementSibling);
    },
  );
  applyAccessorPatch(Element.prototype, 'previousElementSibling', (orig) =>
    function (this: Element) {
      return skipProtectedNode(orig.call(this) as Element | null, (n) => n.previousElementSibling);
    },
  );
}

// 补强检测类 API：contains / compareDocumentPosition 常用于探测「某个节点是否挂在页面上」
function patchDetectionApis(): void {
  applyPatch(Node.prototype, 'contains', (orig) =>
    function (this: Node, other: Node | null): boolean {
      if (other && isProtected(other)) return false;
      return orig.call(this, other);
    },
  );
  applyPatch(Node.prototype, 'compareDocumentPosition', (orig) =>
    function (this: Node, other: Node): number {
      if (other && isProtected(other)) return 1; // DOCUMENT_POSITION_DISCONNECTED
      return orig.call(this, other);
    },
  );
}

export function installStealth(): void {
  if (stealthInstalled) return;
  stealthInstalled = true;
  ensurePristineToString();
  patchQueryApis();
  patchMutationObserver();
  patchTraversalApis();
  patchTraversalProperties();
  patchDetectionApis();
  if (healTimer === null) {
    healTimer = window.setInterval(scheduleHeal, 4000);
  }
  if (!healVisBound) {
    healVisBound = true;
    try {
      // 回到前台立刻补一次（后台期间若被覆盖了 patch，回来第一帧就该是修好的状态）
      document.addEventListener('visibilitychange', () => {
        if (trueVisible()) scheduleHeal();
      });
    } catch {
      /* ignore */
    }
  }
}

export function uninstallStealth(): void {
  if (!stealthInstalled) return;
  stealthInstalled = false;

  for (const entry of patchEntries) {
    const holder = entry.target as Record<string, NativeFn>;
    if (holder[entry.prop] === entry.active) {
      holder[entry.prop] = entry.orig;
    }
  }
  patchEntries.length = 0;

  for (const entry of accessorEntries) {
    try {
      Object.defineProperty(entry.target, entry.prop, entry.origDesc);
    } catch {
      /* ignore */
    }
  }
  accessorEntries.length = 0;

  const curToString = Function.prototype.toString;
  if (MARKED_FNS.has(curToString)) {
    Function.prototype.toString = ORIG_FN_TO_STRING;
  }

  // WeakSet 标记无需清理（对象即键，卸载后重新安装即可）
  DOC_QUERY_PATCHED.delete(Document.prototype);
  DOC_TRAVERSAL_PATCHED.delete(Document.prototype);
  WIN_MO_PATCHED.delete(window);
  NODE_TRAV_PROP_PATCHED.delete(Node.prototype);

  protectedHosts.clear();
  protectedHostList.length = 0;
  protectedParents.clear();
  protectedAncestors.clear();

  rotationHosts.length = 0;
  rotationStarted = false;
  if (healTimer !== null) {
    window.clearInterval(healTimer);
    healTimer = null;
  }
}

export function protectNode(node: HTMLElement): void {
  if (protectedHosts.has(node)) return;
  protectedHosts.add(node);
  protectedHostList.push(node);
  refreshHostChain(node);
}

export function unprotectNode(node: HTMLElement): void {
  if (!protectedHosts.delete(node)) return;
  const idx = protectedHostList.indexOf(node);
  if (idx >= 0) protectedHostList.splice(idx, 1);
}

/** 零分配遍历受保护宿主（热路径用；替代 getProtectedHosts() 的数组拷贝） */
export function forEachProtectedHost(cb: (host: HTMLElement) => void): void {
  const list = protectedHostList;
  for (let i = 0; i < list.length; i++) cb(list[i]);
}

export interface StealthHost {
  readonly host: HTMLElement;
  readonly root: ShadowRoot;
}

export interface StealthHostOptions {
  parent?: HTMLElement;
  tag?: string;
}

export function createStealthHost(styles: string, options: StealthHostOptions = {}): StealthHost {
  const pickTag = (): string =>
    options.tag ?? TAG_POOL[(Math.random() * TAG_POOL.length) | 0];
  let host = document.createElement(pickTag());
  let root: ShadowRoot | null = null;
  try {
    root = host.attachShadow({ mode: 'closed' });
  } catch {
    // 极端兜底：个别宿主元素实现不允许挂 shadow → 降级为普通 div 重建
    host = document.createElement('div');
    root = host.attachShadow({ mode: 'closed' });
  }
  protectNode(host);
  if (root) stealthRoots.add(root);

  applyHostAttrs(host);
  startAttrRotation(host);

  if (styles) {
    const style = document.createElement('style');
    style.textContent = randomizeHostCss(styles);
    root.appendChild(style);
  }

  // 父节点延迟到真正插入时再取：document-start 极早期 document.body 与
  // document.documentElement 可能均为 null（html 根尚未建立），提前取会让
  // 宿主永远无法插入文档 → UI 挂载在 detached 树上不可见
  let inserted = false;
  let retryTimer: number | null = null;
  let domReadyBound = false;
  const clearRetry = (): void => {
    if (retryTimer !== null) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  };
  const tryInsert = (): void => {
    if (inserted) return;
    const parent = document.body ?? document.documentElement;
    if (parent && parent.isConnected) {
      inserted = true;
      clearRetry();
      const kids = parent.children;
      const idx = (Math.random() * (kids.length + 1)) | 0;
      if (idx >= kids.length) parent.appendChild(host);
      else parent.insertBefore(host, kids[idx]);
      refreshHostChain(host);
      return;
    }
    // 多通道兜底：① 定时重试（400ms，覆盖全部未知时序）
    // ② DOMContentLoaded / readystatechange 事件通道——DOM 就绪瞬间即插，
    //    比下一个 400ms 轮询更早更准；inserted 守卫保证多通道只赢一次
    if (!domReadyBound) {
      domReadyBound = true;
      try {
        document.addEventListener('DOMContentLoaded', () => tryInsert(), { once: true });
        document.addEventListener('readystatechange', () => {
          // interactive = DOM 树就绪（body 可用）；complete 更晚，一并监听防漏
          const rs = document.readyState;
          if (rs === 'interactive' || rs === 'complete') tryInsert();
        }, { once: true });
      } catch {
        /* 事件通道不可用时 400ms 轮询仍兜底 */
      }
    }
    if (retryTimer === null) {
      retryTimer = window.setInterval(() => {
        tryInsert();
      }, 400);
    }
  };
  requestAnimationFrame(tryInsert);
  setTimeout(tryInsert, 64);

  // try/catch 双路径均成功赋值 root；断言消除可空联合（运行时必非空）
  return { host, root: root as ShadowRoot };
}

export function isStealthHost(node: Node): boolean {
  return isProtected(node);
}

/** 已创建的全部 VaIMod Shadow 根（closed 模式无法从宿主元素反查，必须由创建处登记） */
export function getStealthRoots(): ShadowRoot[] {
  return Array.from(stealthRoots);
}
