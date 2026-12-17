import { markNative } from '../dom-utils';
import { trueHidden } from './page-visibility';

// ===== 扩展注册咽喉 + vm 常驻扫描（两套反制共用的补漏层） =====
//
// `window.Scratch.extensions.register` 只覆盖「官方注册通道」；ccw / TurboWarp 系宿主
// 加载项目内嵌扩展走 extensionManager（loadExtensionId / _registerInternalExtension 等），
// 实例不经过 register 参数 —— 在这些方法外再包一层，注册完成后立即重扫 runtime.extensions，
// 保证「项目加载后才注册的反作弊扩展」也能在它第一次 _checkEnv / _halt 之前被接管净化。
//
// 三层补漏（幂等，可从多个反制模块同时调用）：
//   hookExtensionManager(vm, onAfter) —— 包住 extensionManager 的 register/load/install 族方法，
//                                        同步返回后与 Promise 决议后各触发一次 onAfter
//   trackVm(vm)                       —— 把 vm 放进常驻扫描池（去重，弱引用优先）
//   onVmTick(cb)                      —— 每 2s 对扫描池内全部 vm 调用一次 cb（各反制自查补接）

type WeakishRef = { deref(): object | undefined };

/** ES2021 WeakRef（tsconfig lib 未包含，从 globalThis 取）；运行时缺失则退化为强引用
 *  （vm 本就随页面常驻，强引用不产生额外泄漏） */
const WeakRefImpl: (new (t: object) => WeakishRef) | undefined = (() => {
  try {
    const w = (globalThis as unknown as { WeakRef?: new (t: object) => WeakishRef }).WeakRef;
    return typeof w === 'function' ? w : undefined;
  } catch {
    return undefined;
  }
})();

const vmRefs: WeakishRef[] = [];
const vmCallbacks = new Set<(vm: object) => void>();
// 已挂钩子的原型 → 该原型上的回调表（多个反制模块共用一份钩子，回调全部保留）。
// ★ v48：以「注册键」索引（key ?? 回调函数本身）——巡检每 2s 重新注册闭包时
//   必须按固定 key 覆盖旧条目，否则旧实现在 Set 里每拍累加一个新闭包，
//   每次扩展加载/注入都 O(分钟) 回调，长时间运行后直接卡死标签页。
const hookedProtos = new WeakMap<object, Map<unknown, () => void>>();
let vmTicker: ReturnType<typeof setInterval> | null = null;
let visBound = false;

/** 页面是否在后台（标签页不可见）。非 DOM 环境（极少数宿主）按可见处理。 */
function pageHidden(): boolean {
  // 必须走真值口：visibilityState 已被 vm-antidetect 伪装恒 visible，
  // 直读会让后台扫描门控失效（后台 2s tick 照常消耗主线程）
  try {
    return trueHidden();
  } catch {
    return false;
  }
}

/**
 * 一趟巡检：回收失活引用 → 依次喂给全部回调。
 *
 * 后台标签页直接跳过（真机实测：隐藏状态下每 8s 仍全量遍历变量表 8 圈、
 * 主线程被占用 1.5%）。巡检做的事——变量名守卫复检、导出 API 复检、UI 复检——
 * 全是「界面可见才有意义」的防御性复核，人不在屏幕前跑它纯属空转。
 * 定时器本身照常滴答（成本≈0，也不会让「页面是不是活的」产生可观测差异），
 * 回到前台由 visibilitychange 立刻补跑一趟，后台期间错过的检查不会丢。
 */
function runTick(): void {
  if (pageHidden()) return;
  for (let i = vmRefs.length - 1; i >= 0; i--) {
    if (vmRefs[i].deref() === undefined) vmRefs.splice(i, 1);
  }
  if (vmRefs.length === 0) return;
  for (const cb of [...vmCallbacks]) {
    for (const ref of vmRefs) {
      const vm = ref.deref();
      if (!vm) continue;
      try {
        cb(vm);
      } catch {
        /* ignore */
      }
    }
  }
}

function ensureTicker(): void {
  if (vmTicker !== null) return;
  if (!visBound) {
    visBound = true;
    try {
      document.addEventListener('visibilitychange', () => {
        if (!pageHidden()) runTick();
      });
    } catch {
      /* ignore */
    }
  }
  vmTicker = setInterval(runTick, 2000);
}

/** 把 vm 加入常驻扫描池（幂等；上限 8 个，超出丢最旧 —— 同页 vm 数量级就是个位数） */
export function trackVm(vm: object): void {
  for (const ref of vmRefs) {
    if (ref.deref() === vm) return;
  }
  if (vmRefs.length >= 8) vmRefs.shift();
  vmRefs.push(WeakRefImpl ? new WeakRefImpl(vm) : { deref: () => vm });
  ensureTicker();
}

// ─────────── 独立 vm 探测器（不依赖 UI 桥接） ───────────
//
// 【缺陷修复】反制巡检池此前只有一条入口：secureGuard.init(vm) → trackVm(vm)，
// 而 init(vm) 由 scratch-vm.ts 的桥接连接流程调用 —— **桥接需要用户手动点击面板连接**。
// 后果：用户不点连接，通用扩展反制层（ext-sanitize 的枚举面 + primitives 层锁）
//       整个不运行 —— 敌扩展的检测布尔仍返回 true、跳转/摧毁积木仍可执行。
// 这与「守护必须在用户任何操作之前生效」的硬约束冲突。
//
// 修法：front 安装时独立探测 vm 并直接 trackVm，与 UI 是否连接完全解耦。
// 探测口径与平台形态对齐：window.Scratch.vm / window.vm / window._vm，
// 判定用 isVMLike 同样的形状要求（setVariableValue/getVariableValue + runtime.targets）。
//
// 探测成本：一次属性读 + 一次形状判定，单拍可忽略；节流 400ms 一拍，
// 60 拍后转 2s 慢档（与巡检周期对齐），命中即停。

const VM_PROBE_MAX_TICKS = 60;

/** 从宿主全局探测 vm（返回 null 表示还没就绪） */
function probeVmFromGlobals(): object | null {
  try {
    const w = globalThis as unknown as {
      vm?: unknown;
      _vm?: unknown;
      Scratch?: { vm?: unknown; extensionManager?: unknown };
    };
    const cands = [w.vm, w._vm, w.Scratch?.vm];
    for (const c of cands) {
      if (!c || typeof c !== 'object') continue;
      const vm = c as { setVariableValue?: unknown; getVariableValue?: unknown; runtime?: { targets?: unknown } };
      // 与 core/utils.ts 的 isVMLike 同口径（不 import，避免模块环）
      if (typeof vm.setVariableValue !== 'function' || typeof vm.getVariableValue !== 'function') continue;
      if (!vm.runtime || typeof vm.runtime.targets === 'undefined') continue;
      return c as object;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * 启动独立 vm 探测（幂等）。
 * 探测到即 trackVm → 反制巡检池立刻有货 → 反制层无需等待 UI 连接。
 */
export function startVmProbe(): void {
  if (vmProbeStarted) return;
  vmProbeStarted = true;
  let ticks = 0;
  const probe = (): void => {
    ticks++;
    const vm = probeVmFromGlobals();
    if (vm) {
      trackVm(vm);
      return; // 命中即停（后续 vm 变更由桥接侧的 trackVm 兜底）
    }
    if (ticks >= VM_PROBE_MAX_TICKS) {
      // 慢档兜底：前 60 拍（400ms × 60 ≈ 24s）没命中，转 2s 一拍长期守候
      setTimeout(probe, 2000);
      return;
    }
    setTimeout(probe, 400);
  };
  // 立即探一次（宿主已就绪的场合零延迟）
  probe();
}

let vmProbeStarted = false;

/** 注册每 2s 一次的 vm 巡检回调（幂等集合，多次注册同一 cb 只保留一份） */
export function onVmTick(cb: (vm: object) => void): void {
  vmCallbacks.add(cb);
  ensureTicker();
}

/**
 * extensionManager 上「可能产出扩展实例」的方法名匹配。
 *
 * 真实 CCW VM 的扩展加载链路（逐行核对平台 vendor chunk）：
 *   ?ext= 参数 → window.tempExt → injectExtensions → extensionManager.injectExtension(id, Class)
 *     → builtinExtensions[id] = () => Class
 *   → loadExtensionIdSync(id) → registerExtension(id, Class)
 *     → _registerInternalExtension → compilerRegisterExtension(id, instance)
 *     → runtime.ext_${id} = instance   ← 实例真身
 *
 * 旧正则 `/register|load|install/i` **漏掉了 `injectExtension`** ——
 * 而它正是「外部注入扩展」路径的第一站（敌扩展多经此进入）。
 * 补上 inject/injectExtension 覆盖该入口。
 */
const EM_HOOK_METHOD_RE = /register|load|install|inject/i;

/**
 * 包住 extensionManager 的 register/load/install/inject 族方法（幂等，按原型去重）。
 * onAfter 在每次调用后触发（同步立即 + Promise 决议后各一次），
 * 调用方在里面重扫真实枚举面并 adopt 新出现的敌意实例。
 */
export function hookExtensionManager(vm: unknown, onAfter: () => void, key?: string): void {
  try {
    if (!vm || typeof vm !== 'object') return;
    const em = (vm as { extensionManager?: unknown }).extensionManager;
    if (!em || typeof em !== 'object') return;
    // 方法大多挂在类原型上；实例自有方法也要盖到（优先原型，一份钩子覆盖全部实例）
    const proto = Object.getPrototypeOf(em);
    const target =
      proto && typeof proto === 'object' ? (proto as Record<string, unknown>) : (em as Record<string, unknown>);
    const cbKey: unknown = key ?? onAfter;
    if (hookedProtos.has(target)) {
      // 同一原型已被别的反制模块包过：把回调并入同一个钩子表（按 key 覆盖，幂等）。
      // 旧实现直接 return 会把后注册一方的回调丢掉（secure-guard 先注册后，
      // sig-guard 的注册咽喉就静默失效了，只剩 2s 巡检兜底）。
      hookedProtos.get(target)?.set(cbKey, onAfter);
      return;
    }
    const callbacks = new Map<unknown, () => void>([[cbKey, onAfter]]);
    hookedProtos.set(target, callbacks);
    for (const key of Object.getOwnPropertyNames(target)) {
      if (!EM_HOOK_METHOD_RE.test(key)) continue;
      const desc = Object.getOwnPropertyDescriptor(target, key);
      const fn = desc?.value;
      if (typeof fn !== 'function') continue;
      const orig = fn as (this: unknown, ...a: unknown[]) => unknown;
      const wrapped = function (this: unknown, ...args: unknown[]): unknown {
        const r = orig.apply(this, args);
        const fire = (): void => {
          // 快照遍历：回调里可能再注册新回调，避免边遍历边改集合
          for (const cb of [...callbacks.values()]) {
            try {
              cb();
            } catch {
              /* ignore */
            }
          }
        };
        fire();
        // 异步注册（loadExtensionId 等返回 Promise）：实例在决议后才进入 runtime.extensions
        if (r && typeof (r as Promise<unknown>).then === 'function') {
          (r as Promise<unknown>).then(fire, fire);
        }
        return r;
      };
      try {
        Object.defineProperty(wrapped, 'name', { value: key, configurable: true });
      } catch {
        /* ignore */
      }
      // toString 伪装（审计扩展 YinSecurity 实测会 fn.toString 探测 hook）：
      // 不伪装的话 register/load 的源码直接暴露包装器本体
      markNative(wrapped, key);
      Object.defineProperty(target, key, {
        ...desc,
        value: wrapped,
      });
    }
  } catch {
    /* ignore */
  }
}
