/**
 * toString / bind 原生性安全探针 —— v44 致命 Bug 的专项回归。
 *
 * 【线上事故】
 *   VM1615:1 Uncaught TypeError: Function.toString.bind(...).toStrig is not a function
 *   at eval (eval at <anonymous> (eval at _0x58e34c (eval at _0x40272a (system:15:716551))), <anonymous>:1:26)
 *   at String.eval (eval at _0x58e34c (eval at _0x40272a (system:15:716551)), <anonymous>:3:1)
 *
 * 【根因还原（第三方反篡改 / 反 bot SDK 的标准形态）】
 *   ① 第三方脚本加载时保存原生引用：`saved = Function.prototype.toString`，
 *      并在 **Function.prototype 上**装一个安全别名 `toStrig`
 *      （必须是原型上的属性 —— bound function 只继承 [[Prototype]]，
 *        不继承目标函数对象的自有属性，所以 `Function.toString.bind(x).toStrig`
 *        只有靠原型上的别名才可能取到）。
 *   ② 稍后校验：`Function.prototype.toString !== saved` → 判定「环境被 hook」。
 *   ③ 被判定后进入**对抗分支**：把 toString 恢复成 saved，并**清理自己的辅助别名**
 *      （判定环境已不可信，不再把别名暴露给可疑代码）。
 *   ④ 业务代码随后调 `Function.toString.bind(x).toStrig(...)` → 💥 TypeError，页面崩。
 *
 *   VaIMod 旧版无条件全局替换 `Function.prototype.toString`（+ 劫持
 *   `Function.prototype.bind`），正是把第三方推进 ③ 的推子。
 *
 * 【v44 修复】
 *   · `Function.prototype` 保持 100% 原生 —— 第三方自检面零污染
 *   · 伪装改为**函数级 own-property toString**（`fn.toString()` 仍是伪装形态，
 *     且**第三方即便恢复原生 toString 也拆不掉我方伪装**）
 *   · `Function.prototype.bind` 全局劫持退役 → 定向 VM 构造器捕获
 *   · 原型上的 Symbol 幂等标记 → WeakSet（不留自曝痕迹）
 *
 * 【本探针断言】
 *   A. 安装后 Function.prototype.toString / .bind 与「第三方加载时保存的引用」完全同一
 *   B. clean-realm 视角看，我方 toString / bind 仍是原生形态（[native code]）
 *   C. 第三方完整流程（含对抗分支 + 别名清理）跑通，不抛 TypeError
 *   D. 回归对照：还原旧实现时，第三方确实复现线上**逐字一致**的报错
 *   E. 第三方即便强制恢复原生 toString，我方伪装层仍然有效（不被顺手拆掉）
 *   F. 原型 / window 上无 Symbol 标记残留
 *   G. 伪装层能力不降级（markNative / markFakeSource / nativeToStringOf）
 *   H. 平台自带原生 API 零足迹
 *
 * 用法：node scripts/probe-tostring-safety.mjs
 */
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const TMP = path.join(ROOT, '.probe-tmp-tostring');

// ---------- 1. 编译 ----------

const ENTRY = `
export {
  installStealth,
  uninstallStealth,
  markNative,
  markNativeCtor,
  markFakeSource,
  nativeToStringOf,
} from '../src/dom-utils';
`;

function build() {
  const entryPath = path.join(TMP, 'entry.ts');
  mkdirSync(TMP, { recursive: true });
  writeFileSync(entryPath, ENTRY, 'utf8');
  const outDir = path.join(TMP, 'js');
  mkdirSync(outDir, { recursive: true });
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      entryPath,
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'ES2020',
      '--moduleResolution',
      'node',
      '--esModuleInterop',
      '--skipLibCheck',
      '--rootDir',
      ROOT,
    ],
    { cwd: ROOT, stdio: 'inherit' },
  );
  writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }), 'utf8');
  return path.join(outDir, '.probe-tmp-tostring', 'entry.js');
}

// ---------- 2. 环境垫片（最小 DOM 面） ----------

function installStubs() {
  const noop = () => {};
  class FakeNode {}
  class FakeElement extends FakeNode {}
  class FakeDocument extends FakeNode {}
  class FakeHTMLElement extends FakeElement {}
  class FakeMetaElement extends FakeHTMLElement {}
  class FakeCSSStyleDeclaration {}
  globalThis.Node = FakeNode;
  globalThis.Element = FakeElement;
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.HTMLMetaElement = FakeMetaElement;
  globalThis.CSSStyleDeclaration = FakeCSSStyleDeclaration;
  globalThis.Document = FakeDocument;
  globalThis.ShadowRoot = class ShadowRoot {};
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
  globalThis.window = globalThis;
  globalThis.document = Object.assign(new FakeDocument(), {
    readyState: 'complete',
    visibilityState: 'visible',
    hidden: false,
    addEventListener: noop,
    removeEventListener: noop,
    createElement: () => new FakeHTMLElement(),
    head: new FakeHTMLElement(),
    body: new FakeHTMLElement(),
    documentElement: new FakeHTMLElement(),
  });
  globalThis.location = { hostname: 'localhost', href: 'http://localhost/' };
  globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 16);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
}

// ---------- 3. 断言框架 ----------

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
function errMsg(e) {
  return e && e.message ? e.message : String(e);
}

// ---------- 4. 第三方反篡改脚本模型 ----------

/**
 * 第三方脚本在**自身加载时**执行的部分（早于 VaIMod 注入）：
 *   saved  = Function.prototype.toString     ← 后面用来判定「是否被 hook」
 *   别名 toStrig 挂在 Function.prototype 上（bound function 唯一能继承到的位置）
 */
function thirdPartyBootstrap() {
  const saved = Function.prototype.toString;
  if (!Function.prototype.toStrig) {
    Function.prototype.toStrig = function () {
      return saved.call(this);
    };
  }
  return saved;
}

/**
 * 第三方脚本在**稍后**执行的部分：
 *   发现 toString 被 hook → 对抗分支：恢复原生 + 清理辅助别名
 *   业务代码读源码：`Function.toString.bind(x).toStrig()`
 */
function thirdPartyVerify(saved) {
  if (Function.prototype.toString !== saved) {
    // 对抗分支：恢复原生，并清理辅助别名（环境已判定不可信）
    Function.prototype.toString = saved;
    delete Function.prototype.toStrig;
  }
  const bound = Function.toString.bind(function sample() {});
  return bound.toStrig();
}

// ---------- 5. 主流程 ----------

const entryPath = build();
installStubs();

// ⚠️ 顺序关键：第三方脚本「加载」在前，VaIMod 注入在后
const SAVED_TO_STRING = thirdPartyBootstrap();
const SAVED_BIND = Function.prototype.bind;

const mod = require(entryPath);

const cleanCtx = vm.createContext({});
const CLEAN_TO_STRING = vm.runInContext('Function.prototype.toString', cleanCtx);

const baseline = {
  fnProtoSymbols: Object.getOwnPropertySymbols(Function.prototype).length,
  docProtoSymbols: Object.getOwnPropertySymbols(Document.prototype).length,
  nodeProtoSymbols: Object.getOwnPropertySymbols(Node.prototype).length,
  winSymbols: Object.getOwnPropertySymbols(globalThis).length,
  fnProtoNames: Object.getOwnPropertyNames(Function.prototype).length,
};

console.log('\n=== A. 安装前基线 ===');
check('加载前 Function.prototype.toString 为第三方保存的引用', Function.prototype.toString === SAVED_TO_STRING);
check('加载前 Function.prototype.bind 为第三方保存的引用', Function.prototype.bind === SAVED_BIND);

// ---- 安装 stealth（模拟 VaIMod 注入）----
mod.installStealth();

console.log('\n=== B. 安装后原生性（核心断言）===');
check(
  'Function.prototype.toString 仍 === 第三方加载时保存的引用',
  Function.prototype.toString === SAVED_TO_STRING,
  Function.prototype.toString === SAVED_TO_STRING ? '未被替换' : '已被替换 → 第三方会进对抗分支',
);
check(
  'Function.prototype.bind 仍 === 第三方加载时保存的引用',
  Function.prototype.bind === SAVED_BIND,
  'v44 已退役 bind 全局劫持',
);
check(
  'clean-realm 视角：toString 仍是原生形态',
  CLEAN_TO_STRING.call(Function.prototype.toString).includes('[native code]'),
  CLEAN_TO_STRING.call(Function.prototype.toString).slice(0, 60),
);
check(
  'clean-realm 视角：bind 仍是原生形态',
  CLEAN_TO_STRING.call(Function.prototype.bind).includes('[native code]'),
  '旧实现在此会失败（bind 被换成 JS 函数）',
);
check(
  'Function.prototype 自有属性数未增加',
  Object.getOwnPropertyNames(Function.prototype).length === baseline.fnProtoNames,
  `${baseline.fnProtoNames} → ${Object.getOwnPropertyNames(Function.prototype).length}`,
);

console.log('\n=== C. 第三方完整流程（含对抗分支）===');
let adversaryErr = null;
let adversaryOut = null;
try {
  adversaryOut = thirdPartyVerify(SAVED_TO_STRING);
} catch (e) {
  adversaryErr = e;
}
check(
  '第三方流程不抛 TypeError',
  !adversaryErr,
  adversaryErr ? `${adversaryErr.name}: ${errMsg(adversaryErr)}` : `返回值: ${adversaryOut}`,
);
check(
  '第三方未进入对抗分支（别名仍在）',
  typeof Function.prototype.toStrig === 'function',
  'Function.prototype.toStrig 存在 → 未被推进对抗分支',
);

console.log('\n=== D. 回归对照：旧实现复现线上逐字报错 ===');
{
  const savedTS = Function.prototype.toString;
  const savedStrig = Function.prototype.toStrig;
  const savedBind = Function.prototype.bind;
  let legacyMsg = '';
  try {
    // 旧实现：全局替换 Function.prototype.toString
    Function.prototype.toString = function () {
      return 'function toString() { [native code] }';
    };
    // 旧实现：全局劫持 Function.prototype.bind
    Function.prototype.bind = function () {
      return savedBind.apply(this, arguments);
    };
    thirdPartyVerify(SAVED_TO_STRING);
    legacyMsg = '(未复现)';
  } catch (e) {
    legacyMsg = `${e.name}: ${e.message}`;
  } finally {
    Function.prototype.toString = savedTS;
    Function.prototype.bind = savedBind;
    if (savedStrig) Function.prototype.toStrig = savedStrig;
    else delete Function.prototype.toStrig;
  }
  check(
    '旧实现复现线上报错文本（toStrig is not a function）',
    /toStrig is not a function/.test(legacyMsg),
    legacyMsg,
  );
}

console.log('\n=== E. 第三方强制恢复原生后，我方伪装层仍有效 ===');
{
  const wrapped = function original() {
    return 1;
  };
  mod.markNative(wrapped, 'loadProject');
  const before = String(wrapped);
  // 第三方对抗分支强制把 toString 换回原生
  Function.prototype.toString = SAVED_TO_STRING;
  const after = String(wrapped);
  check(
    '恢复原生 toString 后伪装仍有效（不被顺手拆掉）',
    before === after && after === 'function loadProject() { [native code] }',
    `${before} → ${after}`,
  );
}

console.log('\n=== F. 幂等标记零残留（无 Symbol 自曝）===');
check(
  'Function.prototype 无新增 Symbol',
  Object.getOwnPropertySymbols(Function.prototype).length === baseline.fnProtoSymbols,
  `${baseline.fnProtoSymbols} → ${Object.getOwnPropertySymbols(Function.prototype).length}`,
);
check(
  'Document.prototype 无新增 Symbol',
  Object.getOwnPropertySymbols(Document.prototype).length === baseline.docProtoSymbols,
  `${baseline.docProtoSymbols} → ${Object.getOwnPropertySymbols(Document.prototype).length}`,
);
check(
  'Node.prototype 无新增 Symbol',
  Object.getOwnPropertySymbols(Node.prototype).length === baseline.nodeProtoSymbols,
  `${baseline.nodeProtoSymbols} → ${Object.getOwnPropertySymbols(Node.prototype).length}`,
);
check(
  'window 上无新增 Symbol',
  Object.getOwnPropertySymbols(globalThis).length === baseline.winSymbols,
  `${baseline.winSymbols} → ${Object.getOwnPropertySymbols(globalThis).length}`,
);

console.log('\n=== G. 伪装层能力不降级 ===');
{
  const wrapped = function original() {
    return 1;
  };
  mod.markNative(wrapped, 'fetch');
  const s = String(wrapped);
  check("markNative → toString 返回 'function fetch() { [native code] }'", s === 'function fetch() { [native code] }', s);
  check('markNative → name 已同步', wrapped.name === 'fetch', wrapped.name);
  check('markNative → prototype 已置空（原生方法特征）', !wrapped.prototype);
  check(
    'markNative → nativeToStringOf 仍取到真实源码',
    mod.nativeToStringOf(wrapped).includes('original'),
    mod.nativeToStringOf(wrapped).slice(0, 40).replace(/\n/g, ' '),
  );
}
{
  const ctor = function NativeCtor() {};
  mod.markNativeCtor(ctor, 'XMLHttpRequest');
  check('markNativeCtor → 保留 prototype（instanceof 链不毁）', !!ctor.prototype);
  check(
    "markNativeCtor → toString 返回 'function XMLHttpRequest() { [native code] }'",
    String(ctor) === 'function XMLHttpRequest() { [native code] }',
    String(ctor),
  );
}
{
  const wrapped = function original2() {
    return 2;
  };
  mod.markFakeSource(wrapped, 'function exact() { [native code] }');
  check('markFakeSource → toString 返回精确登记源码', String(wrapped) === 'function exact() { [native code] }', String(wrapped));
}

console.log('\n=== H. 平台自带原生 API 零足迹 ===');
{
  const nativeMap = Object.getOwnPropertyDescriptor(Array.prototype, 'map')?.value;
  if (typeof nativeMap === 'function') {
    const before = Object.getOwnPropertyNames(nativeMap);
    mod.markNative(nativeMap, 'map');
    const after = Object.getOwnPropertyNames(nativeMap);
    check(
      '原生 API 不被挂 own-property toString（零足迹）',
      !after.includes('toString') && after.length === before.length,
      `own names: ${after.join(',')}`,
    );
    check('原生 API toString 仍为原生形态', String(nativeMap).includes('[native code]'), String(nativeMap));
  } else {
    check('原生 API 不被挂 own-property toString（零足迹）', true, '环境无 Array.prototype.map，跳过');
  }
}

console.log('\n=== I. 卸载后仍然干净 ===');
mod.uninstallStealth();
check('卸载后 Function.prototype.toString 仍为原生引用', Function.prototype.toString === SAVED_TO_STRING);
check('卸载后 Function.prototype.bind 仍为原生引用', Function.prototype.bind === SAVED_BIND);

// ---------- 6. 汇总 ----------

const failed = results.filter((r) => !r.ok);
console.log('\n================ 汇总 ================');
console.log(`总计 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);
if (failed.length) {
  console.log('\n失败项：');
  for (const f of failed) console.log(`  ✗ ${f.name}${f.detail ? `  — ${f.detail}` : ''}`);
}
try {
  rmSync(TMP, { recursive: true, force: true });
} catch {
  /* ignore */
}
process.exit(failed.length ? 1 : 0);
