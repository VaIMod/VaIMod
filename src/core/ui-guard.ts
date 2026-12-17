// ===== UI 防篡改 + 恒定最顶层（document-start 安装） =====
// 威胁模型：作品内部代码 / 页面脚本 / 其它扩展只要拿到 light DOM，就能对 VaIMod 的
// **宿主元素**动手（面板与悬浮球本体在 closed Shadow DOM 里拿不到，唯一入口就是宿主）：
//   ① 移除 / 搬走宿主（remove / removeChild / replaceChild / appendChild / innerHTML 洗地）
//   ② 用内联样式把它藏起来（display / visibility / opacity）
//   ③ 用更高层级或更靠后的 DOM 顺序把它盖住（z-index 平级时后者胜）
// 对应三条硬约束：不可移除、不可隐藏、恒定最顶层。
//
// 与 secure-guard 的分工：那边负责「删掉敌扩展注入的隐藏 <style>」+ 回滚
// display:none!important；这边负责**结构层**（拿不走）与**层级层**（盖不住），
// 外加 visibility/opacity 这两条它没覆盖的隐藏路径。

import {
  getStealthRoots,
  getProtectedHosts,
  forEachProtectedHost,
  isProtectedHost,
  isProtected,
  markNative,
  refreshHostChain,
  trueElementsFromPoint,
} from '../dom-utils';
import { trueHidden, trueVisible } from './page-visibility';
import { moveHookState } from './move-hook-state';

/** 视口最大层级（宿主恒在此层） */
const TOP_Z = 2147483647;
/** 争用判定阈值：页面元素 computed z-index 达到它，说明对方也在顶格抢层级 */
const CONTEST_Z = 2147483640;

let installed = false;
let structureGuarded = false;
let tamperCount = 0;
let levelFixCount = 0;
let patrolTimer: number | null = null;
let visBound = false;

export interface UiGuardReport {
  installed: boolean;
  tamper: number;
  levelFix: number;
  hosts: number;
  topZ: number;
}

export function uiGuardReport(): UiGuardReport {
  return {
    installed,
    tamper: tamperCount,
    levelFix: levelFixCount,
    hosts: allHosts().length,
    topZ: TOP_Z,
  };
}

function allHosts(): HTMLElement[] {
  const out = getProtectedHosts();
  if (out.length > 0) return out;
  // 兜底：宿主登记表为空时按 shadow 根反查（closed 模式下唯一可行的另一条路）
  try {
    for (const r of getStealthRoots()) {
      const h = r?.host as HTMLElement | undefined;
      if (h) out.push(h);
    }
  } catch {
    /* ignore */
  }
  return out;
}

/**
 * 宿主搬运检查（appendChild/insertBefore 热路径单行判定）。
 * 【v38 合并】由 csp-guard 的单层直插包装内联调用——原来 ui-guard 自己包装
 * appendChild/insertBefore 时内联的同一段逻辑抽出来共用，语义逐字一致：
 * 宿主已挂载且被搬到别的已连接父节点下 = 篡改，报告并拒绝该次插入。
 */
export function uiMoveBlocked(node: Node, parent: Node): boolean {
  if (isProtectedHost(node)) {
    const p = node.parentNode;
    if (p && p.isConnected && p !== parent) {
      reportTamper();
      return true;
    }
  }
  return false;
}

function reportTamper(): void {
  tamperCount++;
}

/** 宿主当前挂载点：body 优先，回退 documentElement */
function mountPoint(): Node | null {
  try {
    return document.body ?? document.documentElement ?? null;
  } catch {
    return null;
  }
}

/**
 * 把宿主放回文档并抬到层级顶格。
 * `last=true` 时移动到父节点末尾——z-index 平级时 DOM 顺序决定胜负，
 * 只在检测到「有人也在顶格抢层级」时才用，平时保持随机插入位置（不破坏 stealth）。
 */
/** 「非末位子节点」连续计数（按宿主元素）：防拉锯去抖。
 *  某些站点脚本会把自己的浮层也 append 到同一父节点末尾——若我们每拍看到
 *  「自己不是最后一个」就立即 appendChild 抢回去，双方就形成每秒一次的
 *  DOM 挪动拉锯，用户看到面板/浮层反复抖动（鬼畜）。要求**连续两拍**
 *  都不在末位才动手：单拍的顺序扰动（对方刚 append 完、下一拍我们自然
 *  会被顶下去又顶回来）不再触发任何 DOM 写入。 */
const notLastStrikes = new WeakMap<HTMLElement, number>();

function healHost(host: HTMLElement, last: boolean): void {
  if (!host) return;
  if (!host.isConnected) {
    const parent = mountPoint();
    if (parent) {
      try {
        parent.appendChild(host);
        refreshHostChain(host);
        reportTamper();
      } catch {
        /* ignore */
      }
    }
  } else if (last) {
    const parent = host.parentNode;
    if (parent && parent.lastChild !== host) {
      const strikes = (notLastStrikes.get(host) ?? 0) + 1;
      // 连续两拍都不在末位才回抢：把单拍扰动从「立刻挪 DOM」降级为「忍一拍」
      if (strikes >= 2) {
        notLastStrikes.set(host, 0);
        try {
          parent.appendChild(host);
          refreshHostChain(host);
        } catch {
          /* ignore */
        }
      } else {
        notLastStrikes.set(host, strikes);
      }
    } else {
      notLastStrikes.delete(host);
    }
  }
  try {
    if (host.style.zIndex !== String(TOP_Z)) {
      host.style.zIndex = String(TOP_Z);
      levelFixCount++;
    }
  } catch {
    /* ignore */
  }
}

/** 内联隐藏回滚（display / visibility / opacity；VaIMod 从不写这三个 inline） */
function revertInlineHide(host: HTMLElement): void {
  const s = host.style;
  if (!s) return;
  try {
    if (s.getPropertyValue('display') === 'none') s.removeProperty('display');
    if (s.getPropertyValue('visibility') === 'hidden') s.removeProperty('visibility');
    const op = s.getPropertyValue('opacity');
    if (op && Number(op) === 0) s.removeProperty('opacity');
  } catch {
    /* ignore */
  }
}

/**
 * 采样点：悬浮球中心 +（面板可见时）面板中心。
 * 取「真实命中栈」顶部元素（未被 stealth 过滤），其 computed z-index 达到 CONTEST_Z
 * 即认为存在层级争用 → 需要把宿主挪到 DOM 末尾抢顺序。
 */
function detectContest(): boolean {
  try {
    const pts: Array<[number, number]> = [];
    for (const r of getStealthRoots()) {
      if (!r) continue;
      const pick = (sel: string): void => {
        try {
          const el = r.querySelector(sel) as HTMLElement | null;
          if (!el) return;
          if (el.classList.contains('svp-fab-hidden') || el.classList.contains('svp-panel-hidden')) return;
          const rect = el.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) return;
          pts.push([rect.left + rect.width / 2, rect.top + rect.height / 2]);
        } catch {
          /* ignore */
        }
      };
      pick('.svp-fab');
      pick('.svp-panel');
    }
    for (const [x, y] of pts) {
      const stack = trueElementsFromPoint(x, y);
      for (const el of stack) {
        if (isProtected(el)) return false; // 命中栈里已有 VaIMod 且在最前 → 我们已在最上
        const z = Number.parseInt(getComputedStyle(el).zIndex, 10);
        if (Number.isFinite(z) && z >= CONTEST_Z) return true;
      }
      // 只裁决第一个有效采样点：点位之间相互独立，避免反复摆动
      return false;
    }
  } catch {
    /* ignore */
  }
  return false;
}

/** 幂等：回滚隐藏、保证在文档里、抬到顶格。可高频调用 */
export function assertUiTop(): void {
  const hosts = allHosts();
  if (hosts.length === 0) return;
  // 性能：detectContest 里的 getBoundingClientRect / elementsFromPoint /
  // getComputedStyle 全是强制 layout 的操作（作品运行时舞台 DOM 每帧都在变，
  // 每秒强制一次 layout 会持续打断渲染管线）。采样裁决本身容忍秒级滞后
  // （层级争用是慢变量），限到 3s 一拍；revertInlineHide / healHost 只读
  // inline style（不触发 layout），保持每拍执行，即时回滚语义不变。
  const now = Date.now();
  const contest = now - lastContestProbe >= 3000 ? ((lastContestProbe = now), detectContest()) : lastContest;
  lastContest = contest;
  for (const host of hosts) {
    if (!host) continue;
    revertInlineHide(host);
    healHost(host, contest);
  }
}
let lastContestProbe = -Infinity;
let lastContest = false;

function schedulePatrol(): void {
  try {
    // 读真值：visibilityState 已被 vm-antidetect 伪装恒 visible，直读门控失效
    if (trueHidden()) return;
  } catch {
    /* ignore */
  }
  assertUiTop();
}

// ---------- DOM 结构层守卫 ----------
type AnyFn = (...args: unknown[]) => unknown;

/**
 * 同帧接回被摘出文档的宿主。
 * 结构层钩子在「放行原生调用」之后必须调它——否则宿主从被摘到下一次巡检之间
 * 有最长 1s 的不可见窗口（innerHTML 洗地 / replaceChildren / replaceWith 都是这条路）。
 */
function reattachDetachedHosts(): void {
  // v48：零分配遍历（旧实现每次 replaceChildren/innerHTML 都 Array.from 复制宿主表）
  forEachProtectedHost((host) => {
    if (!host.isConnected) healHost(host, false);
  });
}

function wrapNative<T extends AnyFn>(orig: T, impl: (orig: T) => T): T {
  const wrapped = impl(orig) as unknown as { name?: string };
  try {
    Object.defineProperty(wrapped, 'name', { configurable: true, value: (orig as { name?: string }).name || '' });
  } catch {
    /* ignore */
  }
  // toString 伪装（YinSecurity 对 set/方法源码逐一探测）：不进白名单的包装层
  // 会以混淆源码形态暴露，必须与 csp-guard 同口径。
  markNative(wrapped as unknown as object, (orig as { name?: string }).name || '');
  return wrapped as unknown as T;
}

function installStructureGuard(): void {
  // 一次性：原生方法只包裹一层。uninstall 不会还原原生（包裹层是幂等守卫），
  // 二次 install 再包一次会让每次调用被计数两次、放大开销。
  if (structureGuarded) return;
  structureGuarded = true;
  const NP = Node.prototype as unknown as Record<string, AnyFn>;
  const EP = Element.prototype as unknown as Record<string, AnyFn>;

  // ① 不允许把宿主从文档里摘掉
  if (typeof NP.removeChild === 'function') {
    NP.removeChild = wrapNative(NP.removeChild, (orig) =>
      function (this: Node, child: Node) {
        if (isProtectedHost(child)) {
          reportTamper();
          healHost(child as HTMLElement, false);
          return child;
        }
        return orig.call(this, child);
      } as unknown as AnyFn,
    );
  }
  if (typeof NP.replaceChild === 'function') {
    NP.replaceChild = wrapNative(NP.replaceChild, (orig) =>
      function (this: Node, newNode: Node, oldNode: Node) {
        if (isProtectedHost(oldNode)) {
          reportTamper();
          healHost(oldNode as HTMLElement, false);
          return oldNode;
        }
        if (isProtectedHost(newNode)) {
          // 拿宿主当替换物：把待替换节点删掉就好，宿主位置不动
          reportTamper();
          try {
            orig.call(this, newNode, oldNode);
          } catch {
            /* ignore */
          }
          return newNode;
        }
        return orig.call(this, newNode, oldNode);
      } as unknown as AnyFn,
    );
  }

  // ② 不允许把已挂载的宿主搬到别处（首次插入 parent 为空，放行）
  // 【v38 合并】csp-guard 的单层直插包装已内联本检查（moveHookState.cspMerged
  // 为 true 时），这里跳过二次包装——appendChild/insertBefore 每次调用的包装层
  // 从两层减到一层。csp 未装成功（cspMerged=false）时照旧自包，语义不丢。
  const guardMove = (name: 'appendChild' | 'insertBefore'): void => {
    if (moveHookState.cspMerged) return;
    if (typeof NP[name] !== 'function') return;
    NP[name] = wrapNative(NP[name], (orig) =>
      function (this: Node, node: Node, ...rest: unknown[]) {
        if (isProtectedHost(node)) {
          const parent = node.parentNode;
          if (parent && parent.isConnected && parent !== this) {
            reportTamper();
            return node;
          }
        }
        return (orig as unknown as (...a: unknown[]) => unknown).call(this, node, ...rest);
      } as unknown as AnyFn,
    );
  };
  guardMove('appendChild');
  guardMove('insertBefore');

  // ③ remove() / replaceWith() / before() / after()：宿主一律不许被摘/被替
  if (typeof EP.remove === 'function') {
    EP.remove = wrapNative(EP.remove, (orig) =>
      function (this: Element) {
        if (isProtectedHost(this)) {
          reportTamper();
          healHost(this as HTMLElement, false);
          return;
        }
        return orig.call(this);
      } as unknown as AnyFn,
    );
  }
  for (const name of ['replaceWith', 'before', 'after'] as const) {
    if (typeof EP[name] !== 'function') continue;
    EP[name] = wrapNative(EP[name], (orig) =>
      function (this: Element, ...args: unknown[]) {
        const kept = args.filter((a) => !isProtectedHost(a as Node));
        if (kept.length !== args.length) reportTamper();
        if (isProtectedHost(this)) {
          reportTamper();
          healHost(this as HTMLElement, false);
          // replaceWith 语义是「用新节点替换自身」——对宿主而言这一步会把宿主摘出文档。
          // 不能直接放行（巡检要等 1s 才接回 → 最长 1s 不可见窗口），
          // 所以照常调用后立刻复查：谁掉了就同帧接回（零不可见窗口）。
          if (name === 'replaceWith') {
            if (kept.length === 0) return;
            const res = (orig as unknown as (...a: unknown[]) => unknown).call(this, ...kept);
            reattachDetachedHosts();
            return res;
          }
          if (kept.length === 0) return;
        }
        return (orig as unknown as (...a: unknown[]) => unknown).call(this, ...kept);
      } as unknown as AnyFn,
    );
  }

  // ④ replaceChildren / innerHTML 洗地：跑完立刻把宿主接回文档
  if (typeof EP.replaceChildren === 'function') {
    EP.replaceChildren = wrapNative(EP.replaceChildren, (orig) =>
      function (this: Element, ...nodes: unknown[]) {
        const res = (orig as unknown as (...a: unknown[]) => unknown).apply(this, nodes);
        reattachDetachedHosts();
        return res;
      } as unknown as AnyFn,
    );
  }

  const innerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  const setter = innerHtmlDesc?.set;
  if (typeof setter === 'function') {
    try {
      const guardedInnerSet = function (this: Element, value: string) {
        const html = String(value ?? '');
        // 宿主自己不许被 innerHTML 覆盖（那会连 closed shadow 一起丢掉）
        if (isProtectedHost(this)) {
          reportTamper();
          return;
        }
        const res = setter.call(this, html);
        reattachDetachedHosts();
        return res;
      };
      markNative(guardedInnerSet as unknown as object, 'set');
      Object.defineProperty(Element.prototype, 'innerHTML', {
        configurable: true,
        enumerable: innerHtmlDesc?.enumerable ?? false,
        get: innerHtmlDesc?.get,
        set: guardedInnerSet,
      });
    } catch {
      /* ignore */
    }
  }

  const outerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'outerHTML');
  const outerSetter = outerHtmlDesc?.set;
  if (typeof outerSetter === 'function') {
    try {
      const guardedOuterSet = function (this: Element, value: string) {
        if (isProtectedHost(this)) {
          reportTamper();
          return;
        }
        return outerSetter.call(this, String(value ?? ''));
      };
      markNative(guardedOuterSet as unknown as object, 'set');
      Object.defineProperty(Element.prototype, 'outerHTML', {
        configurable: true,
        enumerable: outerHtmlDesc?.enumerable ?? false,
        get: outerHtmlDesc?.get,
        set: guardedOuterSet,
      });
    } catch {
      /* ignore */
    }
  }

  // ⑤ 属性层：宿主上的 style / class / hidden 只允许「不隐藏」的写入
  const SP = Element.prototype as unknown as Record<string, AnyFn>;
  if (typeof SP.setAttribute === 'function') {
    SP.setAttribute = wrapNative(SP.setAttribute, (orig) =>
      function (this: Element, name: string, value: string) {
        if ((name === 'style' || name === 'class' || name === 'hidden') && isProtectedHost(this)) {
          // style：写入后立刻回滚隐藏声明（保留其它声明，站点可能给宿主加合法样式）
          if (name === 'style') {
            const res = orig.call(this, name, value);
            revertInlineHide(this as HTMLElement);
            return res;
          }
          if (name === 'hidden') {
            reportTamper();
            return;
          }
        }
        return orig.call(this, name, value);
      } as unknown as AnyFn,
    );
  }
  if (typeof SP.toggleAttribute === 'function') {
    SP.toggleAttribute = wrapNative(SP.toggleAttribute, (orig) =>
      function (this: Element, name: string, force?: boolean) {
        if (name === 'hidden' && isProtectedHost(this)) {
          reportTamper();
          return false;
        }
        return (orig as unknown as (...a: unknown[]) => unknown).call(this, name, force);
      } as unknown as AnyFn,
    );
  }
}

/** 宿主上的 style 属性观察器：即时回滚隐藏，不等巡检 */
const styleWatched = new WeakSet<Element>();
function watchHostStyle(host: HTMLElement): void {
  if (styleWatched.has(host)) return;
  styleWatched.add(host);
  try {
    if (typeof MutationObserver !== 'function') return;
    const mo = new MutationObserver(() => {
      revertInlineHide(host);
      healHost(host, false);
    });
    mo.observe(host, { attributes: true, attributeFilter: ['style', 'hidden', 'class'] });
  } catch {
    /* ignore */
  }
}

export function installUiGuard(): void {
  if (installed) return;
  installed = true;
  try {
    installStructureGuard();
  } catch {
    /* ignore */
  }

  // 宿主可能晚于本函数创建（createStealthHost 在 boot 里）→ 巡检时补挂观察器
  const tick = (): void => {
    // 后台门控走真值：1s 巡检在后台标签零开销（visibilityState 被伪装恒 visible，
    // 直读会让 1s patrol 在后台照常跑 elementsFromPoint + 结构巡检）
    if (trueHidden()) return;
    for (const host of allHosts()) watchHostStyle(host);
    schedulePatrol();
  };

  // 高频事件合并：滚动/缩放会成串触发（一次滚动可上百个事件），每个都走
  // 「elementsFromPoint 命中测试 + getComputedStyle 逐元素 + 布局查询」太重。
  const COALESCE_MS = 80;
  let lastTick = 0;
  let trailTimer: number | null = null;
  const tickCoalesced = (): void => {
    const now = Date.now();
    const gap = now - lastTick;
    if (gap >= COALESCE_MS) {
      lastTick = now;
      tick();
      return;
    }
    // 尾随兜底用 setTimeout 而不是 rAF：无头/后台环境 rAF 可能永不触发，
    // 一旦丢掉尾随调用，最后一次滚动就再也补不上（可见性守卫留缺口）。
    if (trailTimer === null) {
      trailTimer = window.setTimeout(() => {
        trailTimer = null;
        lastTick = Date.now();
        tick();
      }, COALESCE_MS - gap);
    }
  };

  try {
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', tickCoalesced, { passive: true });
      window.addEventListener('orientationchange', tickCoalesced, { passive: true });
      window.addEventListener('scroll', tickCoalesced, { passive: true, capture: true });
    }
    if (!visBound) {
      visBound = true;
      document.addEventListener('visibilitychange', () => {
        if (trueVisible()) tick();
      });
    }
  } catch {
    /* ignore */
  }

  if (patrolTimer === null) patrolTimer = window.setInterval(tick, 1000);
  // 首次 ASAP（宿主可能尚未插入 → 自己会重试）
  tick();
  setTimeout(tick, 250);
  setTimeout(tick, 1200);
}

export function uninstallUiGuard(): void {
  if (!installed) return;
  installed = false;
  if (patrolTimer !== null) {
    window.clearInterval(patrolTimer);
    patrolTimer = null;
  }
}
