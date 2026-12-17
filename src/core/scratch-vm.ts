import {
  BridgeStatus,
  type BridgeOptions,
  type NameLockOptions,
  type ScratchValue,
  type ScratchVariable,
  type VariableLockInfo,
  type VariableValue,
} from './types';
import { findVmViaFiber, findVmViaRedux, isVMLike, normalizeValue, sleep, stringToListValue } from './utils';
import { trueHidden } from './vm-antidetect';
import { ccwDataStore } from './ccwdata';
import { installLoadProjectTap } from './lp-guard';
import { getSecureGuard, SECURE_PREFIX } from './secure-guard';
import { getSigGuard } from './sig-guard';
import { VpnChannel } from './vpn';

import { auditInbound, auditOutbound } from './vpn-audit';
import { ztna } from './ztna';
import {
  captureFromLoadInput,
  exportProjectSb3 as exportSb3Impl,
  exportSpriteSb3 as exportSpriteImpl,
  exportSpritesZip as exportSpritesZipImpl,
  listSprites as listSpritesImpl,
} from './project-export';
import {
  earlyWrapped,
  markBridgeWrapped,
  markEarlyHarvested,
  onEarlyCaptured,
  setEarlyCaptureEnabled,
  takeEarlyEntries,
} from './capture-early';
import type { SecureVariableSnapshot } from './secure-vm';
import {
  clearClones as clearClonesImpl,
  insertSprite as insertSpriteImpl,
  listSceneTargets,
  listTargetScripts,
  listTargetVariables,
  removeClone as removeCloneImpl,
  repairTargetBlocks as repairTargetBlocksImpl,
  runTargetScript as runTargetScriptImpl,
  updateSceneTarget as updateSceneTargetImpl,
  type SceneActionOk,
  type SceneInsertResult,
  type SceneTargetInfo,
  type SceneTargetPatch,
  type SceneVariableInfo,
  type SceneVmLike,
  type TargetScriptsInfo,
} from './scene-audit';

/**
 * 已装代理的 VM 构造器登记表（避免重复包装 / 重复替换命名空间属性）。
 * 用 WeakSet 而不是在构造器上挂标记属性 —— 后者会被
 * `Object.getOwnPropertyNames(Scratch.VM)` 一眼看穿（自曝式污染）。
 */
const TRAPPED_VM_CTORS = new WeakSet<object>();

interface LockEntry {
  targetId: string;
  value: ScratchValue;
  interval: number;
  lastWrite: number;
}

interface VarLike {
  name?: unknown;
  value?: unknown;
  isCloud?: unknown;
}

/**
 * 访问器级变量锁状态（butterAny f41 同款）：对 variable.value 上 defineProperty
 * 访问器，冻结期外部写入直接被拒（无竞态窗口），解锁恢复原 descriptor（可逆）。
 * 与轮询写回叠加：写回负责面板显示语义，访问器负责真正的值钉死。
 * accessorSet 保存自家 setter 引用：巡检比对 descriptor.set 是否仍为自家函数，
 * 外部 delete / defineProperty 绕锁时立即重新上锁（防绕过自愈）。
 */
interface FrozenVarState {
  variable: Record<string, unknown>;
  variableId: string;
  entry: LockEntry;
  origDesc: PropertyDescriptor | null;
  accessorSet: (nv: unknown) => void;
}

export type BridgeEvent =
  | { type: 'status'; payload: { status: BridgeStatus; info?: string } }
  | { type: 'variables'; payload: ScratchVariable[] }
  | { type: 'error'; payload: Error };

export type BridgeListener = (event: BridgeEvent) => void;

/** 轮询发现通道 id（bind 为事件驱动兜底通道，不在此列） */
type VmChannelId = 'redux' | 'fiber' | 'globals' | 'eureka' | 'iframe' | 'globalscan';

/** 通道评分统计（自动选择的数据源） */
interface ChannelStat {
  /** 命中次数 */
  wins: number;
  /** 被调用次数（含未命中轮） */
  tries: number;
  /** 命中耗时累计（ms，用于速度因子） */
  latencySum: number;
  /** 最近一次命中时间戳 */
  lastWin: number;
}

/**
 * v46 变量发射增量缓存条目（每个原生 variable 对象一条，跨 tick 复用）。
 * 目的：把「判重扫描 + 重建整表」两次全量遍历合并为一次遍历 + 零分配复用——
 * 只有真正变化的变量才构造新 ScratchVariable 对象，未变化的直接复用旧引用，
 * Svelte keyed each 因此跳过整行更新；同时避免 6000 变量判重字符串的逐 tick 分配。
 */
interface VarCacheEntry {
  obj: ScratchVariable;
  rawRef: unknown;
  clean: ScratchValue;
  name: string;
  targetName: string;
  isCloud: boolean;
  locked: boolean;
  isList: boolean;
  lockSnapshot: ScratchValue | null;
  stamp: number;
  idx: number;
}

interface VarCacheBucket {
  map: Map<string, VarCacheEntry>;
}

export class ScratchVM {
  readonly options: Required<Pick<BridgeOptions, 'pollInterval' | 'connectTimeout'>> &
    Omit<BridgeOptions, 'pollInterval' | 'connectTimeout'>;

  private status: BridgeStatus = BridgeStatus.Disconnected;
  private statusInfo = '';
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollWorker: Worker | null = null;
  private tickUrl: string | null = null;
  private listeners = new Set<BridgeListener>();

  private locks = new Map<string, LockEntry>();
  // 访问器级锁登记表（键 = variable 对象）：解锁按对象恢复 descriptor，不依赖 vm 引用
  private frozenVars = new WeakMap<object, FrozenVarState>();
  // 反向索引（variableId → variable 对象）：WeakMap 不可枚举，按 id 解锁/全清要靠它
  private frozenIndex = new Map<string, object>();
  // 上一轮下发的变量对象缓存（按 target 对象 → 变量 id 增量复用，见 collectVariables）
  private varCacheByTarget = new WeakMap<object, VarCacheBucket>();
  private varCacheTargets: unknown[] = [];
  private varStamp = 0;
  private lastSecureKey = '';
  private lastSecureList: ScratchVariable[] | null = null;
  // 项目原始值基线（键 = targetId:id）：连接后首次读取时快照一次
  private originValues = new Map<string, ScratchValue>();
  private originCaptured = false;
  // 独立 VPN 通道：vm 引用只存于通道实例内，页面无法触及；可动态重建、多实例并行
  private channel: VpnChannel = VpnChannel.create();
  // 安全变量扩展对抗：白名单标记 + 防 VM 泄露检测 + 安全变量可读写
  private secureGuard = getSecureGuard();
  // v44：原「Function.prototype.bind 全局劫持」已退役（见 installVmCtorTrap 注释）。
  // 改为定向的 VM 构造器捕获，污染面从「全站共享原型」缩到「单个命名空间属性」。
  private ctorTrapInstalled = false;

  // ---- VM 劫持安全加固（防检查/防删除/防修改 + 看门狗自愈） ----
  // 第 8 通道（window.vm/_vm/Scratch.vm 赋值陷阱）v38 已退役，占位防通道号漂移
  private vmTrapsInstalled = false;
  // vm 引用健康看门狗定时器（连接后每 3s 验证，失效自动重建通道）
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  // 上次通道重建时间戳（防风暴：两次重建至少间隔 5s）
  private lastRebuild = 0;
  // 发现循环计数（诊断：waitForVM 每轮 +1，验证重连循环是否存活）
  private discoverTries = 0;
  // ---- 通道自动选择（评分制）：每轮发现前按得分动态排名 ----
  private channelStats = new Map<VmChannelId, ChannelStat>();
  // 最近一次命中的通道（诊断展示；真正决定尝试顺序的是 rankChannels()）
  private lastWinner: VmChannelId | null = null;

  // ---- 作品捕获（loadProject 包装，环形缓冲，纯内存、无持久化） ----
  private captureEnabled = true;
  private captureSeq = 0;
  private captured: Array<{ id: number; time: number; size: number; name: string; blob: Blob }> = [];
  private captureListeners = new Set<(e: { id: number; time: number; size: number; name: string }) => void>();
  private captureWrapped = new WeakSet<object>();
  private earlyHarvestDone = false;
  private static readonly CAPTURE_CAP = 8;

  private static readonly LOCK_FALLBACK_MS = 100;
  private static readonly EMIT_MIN_INTERVAL = 100;

  private suppressWriteback = new Set<string>();
  private lockTickerTimer: ReturnType<typeof setTimeout> | null = null;
  private vmChangeHookInstalled = false;
  private paused = false;
  private emitScheduled = false;
  private lastEmitAttempt = 0;
  private connectInFlight: Promise<void> | null = null;

  constructor(options: BridgeOptions = {}) {
    this.options = {
      pollInterval: 1200,
      connectTimeout: 60_000,
      ...options,
    };
    // 零信任隔离回调：连续验证失败触发隔离时，把连接状态打回未连接（UI 可重连）
    ztna.onIsolate(() => this.handleZtnaIsolate());
    // 早期捕获盯梢**不在这里停**：构造时 vm 多半还没出现，此时停掉轮询，
    // 「vm 出现 → 极快 loadProject（缓存命中秒载）」会落在空窗里丢初始捕获。
    // 真正的停点在 installProjectCapture：桥接给 vm 挂上 tap 后 markBridgeWrapped()。
  }

  // 零信任隔离处理：停止轮询/锁定、销毁通道、清快照、状态回 Disconnected
  private handleZtnaIsolate(): void {
    try {
      this.stopPolling();
      this.stopLockTicker();
      this.clearAllLocks();
      this.channel.destroy();
      this.channel = VpnChannel.create();
      this.resetVariableCache();
      this.setStatus(BridgeStatus.Disconnected, '安全边界异常，请重新连接');
    } catch {
      /* ignore */
    }
  }

  get connected(): boolean {
    return this.status === BridgeStatus.Connected;
  }

  getStatus(): BridgeStatus {
    return this.status;
  }

  getStatusInfo(): string {
    return this.statusInfo;
  }

  get rawVM(): unknown {
    return this.channel.getVm();
  }

  /**
   * VM 沙盒面（防逃逸）：只读 + 方法 bound 的受限视图，规则同安全遮罩与 VaIModVPN。
   * 供「沙盒到项目」的对外交互使用；页面/其它脚本拿到也无法绕过 VaIMod 控制。
   */
  get sandboxedVM(): unknown {
    // SDP 不可见性：未通过验证时不暴露沙盒面存在性（返回 null 而非抛错，防探测）
    if (!ztna.verify('sandbox')) return null;
    return this.channel.getSandboxedVm();
  }

  /** 沙盒安全快照（调试 / 健康检查）：结构感知 + 入站清洗后的纯数据变量列表 */
  getSecureSnapshot(): SecureVariableSnapshot[] {
    return this.channel.getSecureVm()?.snapshotVariables() ?? [];
  }

  /** 沙盒调用审计计数（经沙盒面的 vm 方法调用次数） */
  getSandboxCalls(): number {
    return this.channel.getSecureVm()?.callCount ?? 0;
  }

  subscribe(listener: BridgeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 连接（幂等 + 并发合并）。
   * 错误态连点「重新获取」，或零信任隔离的自动重连与用户点击同时触发时，
   * 两条 connect 会各建一条 VPN 通道 —— 后建的覆盖 this.channel，旧通道永不
   * destroy（残留在静态实例池里），bindVM / ztna.issue 也会重复执行。
   * 因此进行中的连接只保留一条 promise，重复调用直接复用它。
   */
  async connect(): Promise<void> {
    if (this.connected) return;
    if (this.connectInFlight) return this.connectInFlight;
    const p = this.doConnect();
    this.connectInFlight = p;
    try {
      await p;
    } finally {
      if (this.connectInFlight === p) this.connectInFlight = null;
    }
  }

  private async doConnect(): Promise<void> {
    this.setStatus(BridgeStatus.Connecting, '等待获取vm');
    try {
      const vm = await this.waitForVM();
      // 每次连接重建 VPN 通道（随机新建/销毁、动态调用）
      this.channel = VpnChannel.create();
      this.channel.bind(vm);
      this.startPolling();
      this.bindVM();
      // 安装云数据 hook（csense 运行时拦截算法，按作品/用户分库，无需开发者验证）
      ccwDataStore.install(vm);
      this.setStatus(BridgeStatus.Connected, '已获取vm');
      this.secureGuard.init(vm);
      // 数字签名扩展反制：实例净化 + 双注册咽喉 + 变量名保护。
      // 注意：不做 vm.loadProject 实例级伪装（会吞掉站点对 loadProject 的合法
      // 赋值导致 Cave 等无法运行，见 sig-guard.ts 头部注释）。
      getSigGuard().init(vm);
      const sg = getSigGuard();
      const found = sg.find(vm);
      if (found) sg.adopt(found);
      // SDP 单包授权：连接建立后颁发一次性访问凭证（此后所有访问须持续验证）
      ztna.issue();
      // vm 引用健康看门狗：连接期间持续验证，失效自动重建通道（vm 自愈闭环）
      this.startVmWatchdog();
      window.addEventListener('visibilitychange', this.onVisibilityChange);
      this.emitVariables();
    } catch (err) {
      this.channel.destroy();
      this.emit({ type: 'error', payload: err instanceof Error ? err : new Error(String(err)) });
      this.setStatus(BridgeStatus.Error, err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  disconnect(): void {
    window.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.stopVmWatchdog();
    this.unbindVM();
    this.stopPolling();
    this.stopLockTicker();
    this.clearAllLocks();
    ccwDataStore.reset();
    this.channel.destroy();
    // 换作品 / 断连：原始值基线与对象缓存都失去意义，清掉以便下次连接重新记录
    this.originValues.clear();
    this.originCaptured = false;
    this.resetVariableCache();
    // 吊销 SDP 凭证：断开后所有访问一律拒绝（零信任）
    ztna.reset();
    this.setStatus(BridgeStatus.Disconnected);
  }

  /** 清空变量增量缓存（断连 / 隔离 / 换作品时） */
  private resetVariableCache(): void {
    this.varCacheByTarget = new WeakMap<object, VarCacheBucket>();
    this.varCacheTargets = [];
    this.lastSecureKey = '';
    this.lastSecureList = null;
  }

  /**
   * 变量增量采集（getVariables / 变量轮询共用，单次遍历 vm.targets）：
   *  - 直接读 vm.runtime.targets，经 normalizeValue + auditInbound 清洗（与原
   *    SecureVm.snapshotVariables 语义一致：标量原样、非法列表项剔除、空值转 ''）；
   *  - 与上一轮缓存逐项比对：未变化的变量复用旧 ScratchVariable 引用（Svelte
   *    keyed each 直接跳过整行），只有变化的变量才新建对象；
   *  - 返回 changed = 是否有任何可见变化（值 / 名称 / 目标名 / 云标记 / 锁定 /
   *    增删 / 顺序 / 安全变量），供轮询判重，省掉旧版 scanVariablesKey 的整表
   *    字符串拼接（每 tick 一次大分配）与二次全量快照。
   */
  private collectVariables(): { list: ScratchVariable[]; changed: boolean } {
    const out: ScratchVariable[] = [];
    // 零信任持续验证：凭证失效/隔离态直接拒绝（不泄露数据）
    if (!ztna.verify('read')) return { list: out, changed: false };
    const secureVm = this.channel.getSecureVm();
    if (!secureVm) return { list: out, changed: false };
    const vm = secureVm.raw as {
      runtime?: {
        targets?: Array<{
          id?: string;
          getName?: () => string;
          variables?: Map<string, VarLike> | Record<string, VarLike>;
        }>;
      };
    } | null;
    const targets = vm?.runtime?.targets;
    if (!targets) return { list: out, changed: false };

    const stamp = ++this.varStamp;
    let changed = false;
    let idx = 0;

    // 目标增删 / 顺序变化检测（与原整表摘要语义一致：目标顺序变化也属可见变化）
    const prevTargets = this.varCacheTargets;
    let targetsDirty = prevTargets.length !== targets.length;
    for (let i = 0; i < targets.length; i++) {
      if (prevTargets[i] !== targets[i]) {
        targetsDirty = true;
        break;
      }
    }
    if (targetsDirty) {
      changed = true;
      this.varCacheTargets = targets.slice();
    }

    let bucket: VarCacheBucket | null = null;
    let targetId = '';
    let targetName = '';
    let seen = 0;

    const consider = (id: string, variable: VarLike | undefined): void => {
      if (!variable || typeof variable.name !== 'string' || !bucket) return;
      const name = variable.name;
      const isCloud = Boolean(variable.isCloud);
      const lock = this.locks.get(id);
      const locked = lock !== undefined;
      const raw = variable.value;
      const prev = bucket.map.get(id);
      const entryIdx = idx++;

      if (
        prev &&
        prev.name === name &&
        prev.targetName === targetName &&
        prev.isCloud === isCloud &&
        prev.locked === locked
      ) {
        // 值未变快速通道：
        //  解锁态：标量按引用恒等（原始值不可变）；列表按内容比对（原始数组可能被就地改）
        //  锁定态：展示值 = lock.value，比内容；列表种类按原始值类型确认
        if (locked) {
          const lv = lock!.value;
          if (
            prev.isList === Array.isArray(raw) &&
            prev.lockSnapshot !== null &&
            ScratchVM.sameValue(prev.lockSnapshot, lv)
          ) {
            if (prev.idx !== entryIdx) changed = true;
            prev.stamp = stamp;
            prev.idx = entryIdx;
            out.push(prev.obj);
            seen++;
            return;
          }
        } else if (!Array.isArray(raw) && (raw === null || typeof raw !== 'object') && raw === prev.rawRef) {
          if (prev.idx !== entryIdx) changed = true;
          prev.stamp = stamp;
          prev.idx = entryIdx;
          out.push(prev.obj);
          seen++;
          return;
        } else if (
          Array.isArray(raw) &&
          Array.isArray(prev.clean) &&
          ScratchVM.sameValue(raw, prev.clean)
        ) {
          if (prev.idx !== entryIdx) changed = true;
          prev.stamp = stamp;
          prev.idx = entryIdx;
          out.push(prev.obj);
          seen++;
          return;
        }
      }

      // 值/元信息有变化（或首次出现）：走与 SecureVm 相同的清洗口径
      const clean = auditInbound(normalizeValue(raw));
      const isList = Array.isArray(clean);
      const value: ScratchValue = locked ? lock!.value : clean;
      const shownTarget = targetName || '舞台';
      let entry = prev;
      if (
        entry &&
        ScratchVM.sameValue(entry.obj.value, value) &&
        entry.isList === isList &&
        entry.locked === locked &&
        (!locked || !Array.isArray(value) || (entry.lockSnapshot !== null && ScratchVM.sameValue(entry.lockSnapshot, value)))
      ) {
        // 清洗后展示值不变（如 String(obj) 等值变换）：复用旧对象，仅刷新原始引用缓存
        if (entry.idx !== entryIdx) changed = true;
        entry.rawRef = raw;
        entry.clean = clean;
        entry.name = name;
        entry.targetName = targetName;
        entry.isCloud = isCloud;
        entry.lockSnapshot = locked && Array.isArray(value) ? (value.slice() as ScratchValue) : locked ? value : null;
        entry.stamp = stamp;
        entry.idx = entryIdx;
        out.push(entry.obj);
        seen++;
        return;
      }
      const fresh: ScratchVariable = {
        id,
        name,
        kind: isList ? 'list' : 'variable',
        value,
        isCloud,
        targetId,
        targetName: shownTarget,
        isLocked: locked,
      };
      if (entry) {
        entry.obj = fresh;
        entry.rawRef = raw;
        entry.clean = clean;
        entry.name = name;
        entry.targetName = targetName;
        entry.isCloud = isCloud;
        entry.locked = locked;
        entry.isList = isList;
        entry.lockSnapshot = locked && Array.isArray(value) ? (value.slice() as ScratchValue) : locked ? value : null;
        if (entry.idx !== entryIdx) changed = true;
        entry.stamp = stamp;
        entry.idx = entryIdx;
      } else {
        bucket.map.set(id, {
          obj: fresh,
          rawRef: raw,
          clean,
          name,
          targetName,
          isCloud,
          locked,
          isList,
          lockSnapshot: locked && Array.isArray(value) ? (value.slice() as ScratchValue) : locked ? value : null,
          stamp,
          idx: entryIdx,
        });
      }
      changed = true;
      out.push(fresh);
      seen++;
    };

    for (let ti = 0; ti < targets.length; ti++) {
      const target = targets[ti];
      if (!target || !target.variables) continue;
      targetId = target.id ?? '';
      try {
        targetName = target.getName?.() ?? '';
      } catch {
        targetName = '';
      }
      let b = this.varCacheByTarget.get(target);
      if (!b) {
        b = { map: new Map<string, VarCacheEntry>() };
        this.varCacheByTarget.set(target, b);
      }
      bucket = b;
      seen = 0;
      const vars = target.variables;
      if (vars instanceof Map) {
        for (const [id, variable] of vars) consider(id, variable);
      } else {
        for (const id in vars) consider(id, vars[id]);
      }
      // 删除检测：本轮未触及的旧条目 = 变量被移除
      if (bucket.map.size !== seen) {
        for (const [k, e] of bucket.map) {
          if (e.stamp !== stamp) bucket.map.delete(k);
        }
        changed = true;
      }
    }
    bucket = null;

    // 合并安全变量（安全扩展的加密存储，解密后展示，可直接修改）
    if (this.secureGuard.size > 0) {
      const sk = this.secureGuard.key();
      if (sk !== this.lastSecureKey) {
        this.lastSecureKey = sk;
        this.lastSecureList = this.secureGuard.list();
        changed = true;
      }
      const sec = this.lastSecureList ?? this.secureGuard.list();
      if (!this.lastSecureList) this.lastSecureList = sec;
      for (let i = 0; i < sec.length; i++) out.push(sec[i]);
    } else if (this.lastSecureKey !== '') {
      this.lastSecureKey = '';
      this.lastSecureList = null;
      changed = true;
    }

    // 记录项目原始值基线（仅首次，见 captureOrigin 说明）
    if (!this.originCaptured && out.length > 0) this.captureOrigin(out);
    return { list: out, changed };
  }

  // 变量读取：返回明文（遮罩层加解密只发生在真正的传输边界 veil-chain 出网封包）。
  getVariables(): ScratchVariable[] {
    const res = this.collectVariables();
    // 首次调用（即使空表）记录基线起点，与原 getVariables 行为一致
    if (!this.originCaptured) this.captureOrigin(res.list);
    return res.list;
  }

  setVariable(variableId: string, value: ScratchValue, targetId: string): boolean {
    // 安全变量：走安全扩展加密存储（不写入 vm 普通变量）
    if (typeof variableId === 'string' && variableId.startsWith(SECURE_PREFIX)) {
      const ok = this.secureGuard.set(variableId, value);
      if (ok) this.scheduleEmit();
      return ok;
    }
    const ok = this.writeVariable(variableId, value, targetId);
    if (!ok) {
      this.emit({
        type: 'error',
        payload: new Error(`设置变量失败：${variableId}`),
      });
    }
    return ok;
  }

  /**
   * 重命名变量（Scratch 积木按 id 引用变量，改名不影响脚本执行）。
   * 违规名（含 #BVM# 或等于 #VMDBS#）返回 false；安全变量不支持改名。
   */
  renameVariable(variableId: string, newName: string, targetId: string): boolean {
    if (typeof variableId === 'string' && variableId.startsWith(SECURE_PREFIX)) return false;
    // 零信任：改名属写类操作
    if (!ztna.verify('write')) return false;
    const name = String(newName).trim();
    if (!name || name.includes('\x23BVM\x23') || name === '\x23VMDBS\x23') return false;
    const vm = this.channel.getVm() as {
      runtime?: {
        getTargetById?: (tid: string) =>
          | {
              variables?:
                | Map<string, { name?: string }>
                | Record<string, { name?: string }>;
            }
          | undefined;
        requestUpdate?: () => void;
      };
    } | null;
    if (!vm) return false;
    try {
      const target = vm.runtime?.getTargetById?.(targetId);
      const variables = target?.variables;
      if (!variables) return false;
      const variable =
        variables instanceof Map
          ? variables.get(variableId)
          : (variables as Record<string, { name?: string }>)[variableId];
      if (!variable) return false;
      variable.name = name;
      vm.runtime?.requestUpdate?.();
      this.scheduleEmit();
      return true;
    } catch {
      return false;
    }
  }

  lockVariable(
    variableId: string,
    value: ScratchValue,
    targetId: string,
    interval = 0,
  ): boolean {
    // 安全变量不支持锁定（存储不在 vm 内）
    if (typeof variableId === 'string' && variableId.startsWith(SECURE_PREFIX)) return false;
    // 零信任：锁定为写类操作，须通过持续验证
    if (!ztna.verify('lock')) return false;
    if (!this.channel.getVm() || !targetId) return false;
    this.unlockVariable(variableId);
    const entry: LockEntry = {
      targetId,
      value: this.snapshotValue(value),
      interval: Math.max(0, interval),
      lastWrite: 0,
    };
    this.locks.set(variableId, entry);
    this.installVariableChangeHook();
    this.freezeVariableAccessor(variableId, entry);
    this.writeLockValue(variableId, entry);
    this.startLockTicker();
    this.scheduleEmit();
    return true;
  }

  unlockVariable(variableId: string): void {
    if (!this.locks.delete(variableId)) return;
    this.thawVariable(variableId);
    this.scheduleEmit();
  }

  clearAllLocks(): void {
    if (this.locks.size === 0) return;
    this.locks.clear();
    this.thawAllVariables();
    this.scheduleEmit();
  }

  isVariableLocked(variableId: string): boolean {
    return this.locks.has(variableId);
  }

  getLockedVariableIds(): string[] {
    return [...this.locks.keys()];
  }

  getLockedVariables(): VariableLockInfo[] {
    return [...this.locks.entries()].map(([variableId, e]) => ({
      variableId,
      targetId: e.targetId,
      value: e.value,
      interval: e.interval,
    }));
  }

  updateLockedVariableValue(variableId: string, value: ScratchValue): void {
    const entry = this.locks.get(variableId);
    if (entry) entry.value = this.snapshotValue(value);
  }

  lockVariablesByName(options: NameLockOptions): number {
    const { names, value, interval = 30 } = options;
    const nameSet = new Set(names);
    let count = 0;
    for (const v of this.getVariables()) {
      if (!nameSet.has(v.name) || this.locks.has(v.id)) continue;
      if (this.lockVariable(v.id, value, v.targetId, interval)) count++;
    }
    return count;
  }

  unlockVariablesByIds(ids: string[]): void {
    for (const id of ids) this.unlockVariable(id);
  }

  private writeVariable(variableId: string, value: ScratchValue, targetId: string): boolean {
    // 零信任持续验证：凭证失效/隔离态拒绝写入（不泄露通道存在性）
    if (!ztna.verify('write')) {
      this.emit({
        type: 'error',
        payload: new Error('通道验证失败，写入被拒绝'),
      });
      return false;
    }
    // VPN 审核系统：写往 vm 的数据必须通过安全审核（类型/长度/防逃逸对象），失败即拦截
    const audit = auditOutbound(value);
    if (!audit.ok) {
      this.emit({
        type: 'error',
        payload: new Error('VPN 审核拦截：' + audit.reason),
      });
      return false;
    }
    const vm = this.channel.getVm() as {
      setVariableValue?: (targetId: string, variableId: string, value: ScratchValue) => boolean | void;
      runtime?: {
        getTargetById?: (tid: string) =>
          | {
              variables?: Map<string, { value: unknown }> | Record<string, { value: unknown }>;
            }
          | undefined;
        requestUpdate?: () => void;
      };
    } | null;
    if (!vm) return false;

    if (typeof vm.setVariableValue === 'function') {
      try {
        if (vm.setVariableValue(targetId, variableId, value) !== false) {
          return true;
        }
      } catch {}

    }

    try {
      const target = vm.runtime?.getTargetById?.(targetId);
      const variables = target?.variables;
      if (variables) {
        const variable =
          variables instanceof Map ? variables.get(variableId) : variables[variableId];
        if (variable) {
          variable.value = value;
          vm.runtime?.requestUpdate?.();
          return true;
        }
      }
    } catch {}
    return false;
  }

  /**
   * 记录「项目原始值」基线：连接后**首次**读到变量时快照一次，之后不再更新。
   *
   * 用途：导出配置时回答「哪些变量被本工具改过、原值是什么」，从而支持按变量还原。
   * 必须只在首次记录 —— 若每次读取都刷新，用户改完值再读一次，基线就被改后的值
   * 覆盖，差异永远算不出来（等于没记）。
   */
  private captureOrigin(vars: ScratchVariable[]): void {
    if (this.originCaptured) return;
    this.originCaptured = true;
    for (const v of vars) {
      this.originValues.set(
        v.targetId + ':' + v.id,
        Array.isArray(v.value) ? (v.value.slice() as VariableValue[]) : v.value,
      );
    }
  }

  /** 项目原始值基线（键 = `targetId:id`）；未连接 / 未记录时返回空表 */
  getOriginValues(): ReadonlyMap<string, ScratchValue> {
    return this.originValues;
  }

  /**
   * 变量值等价判定（引用复用专用）：标量走严格相等；列表逐项比对内容
   * —— 快照每次都会 clone 数组，列表只能比内容。列表数量远少于标量，成本可接受。
   */
  private static sameValue(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  private snapshotValue(value: ScratchValue): ScratchValue {
    return Array.isArray(value) ? (value.slice() as VariableValue[]) : value;
  }

  private writeLockValue(variableId: string, entry: LockEntry): boolean {
    return this.writeVariable(variableId, this.snapshotValue(entry.value), entry.targetId);
  }

  /** 解析 vm 内的 variable 对象（Map / Record 双形态） */
  private getVariableObject(variableId: string, targetId: string): Record<string, unknown> | null {
    try {
      const vm = this.channel.getVm() as {
        runtime?: {
          getTargetById?: (tid: string) =>
            | { variables?: Map<string, unknown> | Record<string, unknown> }
            | undefined;
        };
      } | null;
      if (!vm) return null;
      const target = vm.runtime?.getTargetById?.(targetId);
      const variables = target?.variables;
      if (!variables) return null;
      const v = variables instanceof Map ? variables.get(variableId) : variables[variableId];
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  /**
   * 上访问器锁（butterAny f41 同款，可逆）：冻结期 setter 只放行「与锁定值相等」
   * 的写入（自家写回 / 编辑锁定值后的写回恰好命中），其余写入静默拒绝——
   * 相比纯轮询写回，彻底消除两次写回之间的竞态窗口。
   */
  private freezeVariableAccessor(variableId: string, entry: LockEntry): void {
    const variable = this.getVariableObject(variableId, entry.targetId);
    if (!variable) return;
    const existing = this.frozenVars.get(variable);
    if (existing) {
      existing.entry = entry;
      this.frozenIndex.set(variableId, variable);
      return;
    }
    let cur = variable.value;
    const self = this;
    // setter 引用留存：巡检比对 descriptor.set 判定访问器是否被外部绕过
    const accessorSet = (nv: unknown): void => {
      const st = self.frozenVars.get(variable);
      if (!st) {
        cur = nv; // 状态已清理（防御：descriptor 残留），放行恢复原语义
        return;
      }
      if (self.valuesEqual(nv, st.entry.value)) {
        cur = nv; // 自家写回 / 同值写入放行
      }
      // 其余写入：冻结，拒绝（值保持锁定值）
    };
    const state: FrozenVarState = {
      variable,
      variableId,
      entry,
      origDesc: Object.getOwnPropertyDescriptor(variable, 'value') ?? null,
      accessorSet,
    };
    try {
      Object.defineProperty(variable, 'value', {
        configurable: true,
        enumerable: state.origDesc ? state.origDesc.enumerable !== false : true,
        get: () => cur,
        set: accessorSet,
      });
      this.frozenVars.set(variable, state);
      this.frozenIndex.set(variableId, variable);
    } catch {
      /* 个别宿主对象不可重定义 → 退化为纯轮询写回 */
    }
  }

  /** 解除访问器锁：恢复原 descriptor（butterAny 同款可逆还原） */
  private thawVariable(variableId: string): void {
    // WeakMap 不可枚举 → 登记时同步维护一份反向索引
    const obj = this.frozenIndex.get(variableId);
    if (!obj) return;
    this.frozenIndex.delete(variableId);
    const state = this.frozenVars.get(obj);
    if (!state) return;
    this.frozenVars.delete(obj);
    try {
      if (state.origDesc) Object.defineProperty(obj, 'value', state.origDesc);
      else delete (obj as Record<string, unknown>).value;
    } catch {
      /* ignore */
    }
  }

  private thawAllVariables(): void {
    for (const variableId of [...this.frozenIndex.keys()]) {
      this.thawVariable(variableId);
    }
  }

  private peekVariable(variableId: string, targetId: string): unknown {
    try {
      const vm = this.channel.getVm() as {
        getVariableValue?: (targetId: string, variableId: string) => unknown;
        runtime?: {
          getTargetById?: (
            tid: string,
          ) =>
            | {
                variables?:
                  | Map<string, { value: unknown }>
                  | Record<string, { value: unknown }>;
              }
            | undefined;
        };
      } | null;
      if (!vm) return undefined;
      if (typeof vm.getVariableValue === 'function') {
        return vm.getVariableValue(targetId, variableId);
      }
      const target = vm.runtime?.getTargetById?.(targetId);
      const variables = target?.variables;
      if (variables) {
        const variable =
          variables instanceof Map ? variables.get(variableId) : variables[variableId];
        return variable?.value;
      }
    } catch {}
    return undefined;
  }

  private valuesEqual(a: unknown, b: unknown): boolean {
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    }
    return a === b;
  }

  private startLockTicker(): void {
    if (this.lockTickerTimer !== null) return;
    this.lockTickerTimer = setTimeout(this.tickLocks, ScratchVM.LOCK_FALLBACK_MS);
  }

  private stopLockTicker(): void {
    if (this.lockTickerTimer !== null) {
      clearTimeout(this.lockTickerTimer);
      this.lockTickerTimer = null;
    }
  }

  private tickLocks = (): void => {
    this.lockTickerTimer = null;
    if (this.locks.size === 0) return;
    // 访问器锁防绕过自愈：外部 delete / defineProperty 覆盖访问器是唯一的绕锁路径
    // （configurable:true 是可逆还原的必要代价），每拍校验 + 即时重装，绕锁窗口 ≤ 一拍
    if (this.frozenIndex.size > 0) this.repairAccessorLocks();
    const now = Date.now();
    for (const [id, entry] of this.locks) {
      if (entry.interval > 0 && now - entry.lastWrite < entry.interval) continue;
      const current = this.peekVariable(id, entry.targetId);
      if (!this.valuesEqual(current, entry.value)) {
        this.suppressWriteback.add(id);
        try {
          this.writeLockValue(id, entry);
        } finally {
          this.suppressWriteback.delete(id);
        }
      }
      entry.lastWrite = now;
    }
    this.lockTickerTimer = setTimeout(this.tickLocks, ScratchVM.LOCK_FALLBACK_MS);
  };

  private onVariableChange = (variable?: unknown): void => {
    const v = variable as { id?: unknown } | null;
    if (!v || typeof v.id !== 'string') return;
    if (this.suppressWriteback.has(v.id)) return;
    const entry = this.locks.get(v.id);
    if (!entry || entry.interval > 0) return;
    this.suppressWriteback.add(v.id);
    try {
      this.writeLockValue(v.id, entry);
    } finally {
      this.suppressWriteback.delete(v.id);
    }
  };

  private installVariableChangeHook(): void {
    if (this.vmChangeHookInstalled) return;
    const vm = this.channel.getVm() as { on?: (event: string, cb: (variable?: unknown) => void) => void };
    vm.on?.('variableChange', this.onVariableChange);
    this.vmChangeHookInstalled = true;
  }

  private removeVariableChangeHook(): void {
    if (!this.vmChangeHookInstalled) return;
    const vm = this.channel.getVm() as { off?: (event: string, cb: (variable?: unknown) => void) => void };
    vm.off?.('variableChange', this.onVariableChange);
    this.vmChangeHookInstalled = false;
  }

  private scheduleEmit(): void {
    if (this.status !== BridgeStatus.Connected || this.emitScheduled) return;
    this.emitScheduled = true;
    queueMicrotask(() => {
      this.emitScheduled = false;
      this.emitVariablesList('urgent');
    });
  }

  private emit(event: BridgeEvent): void {
    for (const listener of this.listeners) listener(event);
    if (event.type === 'status') {
      this.options.onStatusChange?.(event.payload.status, event.payload.info);
    } else if (event.type === 'variables') {
      this.options.onVariablesChange?.(event.payload);
    } else {
      this.options.onError?.(event.payload);
    }
  }

  private setStatus(status: BridgeStatus, info = ''): void {
    this.status = status;
    this.statusInfo = info;
    this.emit({ type: 'status', payload: { status, info } });
  }

  private async waitForVM(): Promise<unknown> {
    // 【v38】第 8 通道（赋值陷阱）已退役——访问器形态差分是检测确认面，
    // 捕获全部由下方发现循环承担（轻通道每拍都读 window.vm/_vm/Scratch.vm）
    this.installVmSetterTraps();
    // 【v44】VM 构造器捕获：事件驱动等价物，取代已退役的 bind 全局劫持。
    this.installVmCtorTrap();
    // 不设超时：持续等待直到真正发现 vm（用户要求「直到获取到 vm 才隐藏」）。
    // 分档退避（v34 性能治理实测：恒速轮询是「作品加载特别卡」的最大单一来源，
    // 一项 +1.2s/3.5s 窗口）：VM 发现靠事件驱动通道（VM 构造器捕获）兜底后，
    // 轮询只是保底——晚到几拍毫无代价，CPU 却省出给页面加载。
    //   0-2s: 100ms（站点正常路径，vm 几秒内就位）
    //   2-15s: 300ms（慢网络/大项目）
    //   15-60s: 1s（长加载）
    //   60s+: 3s（非编辑器页面长驻——纯烧 CPU 毫无收益）
    const startedAt = Date.now();
    for (;;) {
      this.discoverTries++;
      const chained = this.channel.getVm();
      if (chained) return chained;
      const vm = this.discoverVM();
      if (vm) return vm;
      const elapsed = Date.now() - startedAt;
      const gap = elapsed < 2000 ? 100 : elapsed < 15000 ? 300 : elapsed < 60000 ? 1000 : 3000;
      await sleep(gap);
    }
  }

  // 重通道限频（v34）：fiber（DOM 五策略走查）/ globalscan（300 键全扫）/ iframe
  // 是单拍成本大户——发现循环 100ms 节拍下每拍全跑就是持续烧 CPU（实测挂载增量
  // 1.5s+ 的主要构成）。限到 ≥1s 一次：轻通道（redux / window.vm 读 / eureka）
  // 每拍照跑，重通道保底延迟 ≤1s 完全可接受（事件驱动通道先到）。
  private static readonly HEAVY_CHANNELS: ReadonlySet<VmChannelId> = new Set([
    'fiber',
    'globalscan',
    'iframe',
  ]);
  private lastHeavyScanAt = 0;

  private discoverVM(): unknown {
    // 通道优先级基线：redux store → React fiber → window.vm（三全局）
    // → Eureka → iframe → 全局扫描。VM 构造器捕获为事件驱动兜底（见
    // waitForVM / installVmCtorTrap），不在轮询链内。
    // 自动选择（评分制）：每轮发现前按「成功率 × 速度 × 新鲜度」实时重排名，
    // 当前环境表现最好的通道自动排到最前；环境变化（站点重建走别的挂载路径）
    // 时旧通道连续扑空 → 分数衰减 → 新优胜通道自动上位，无需任何手动指定。
    const cycleStart = Date.now();
    const order = this.rankChannels();
    const now = Date.now();
    const heavyAllowed = now - this.lastHeavyScanAt >= 1000;
    for (const id of order) {
      if (ScratchVM.HEAVY_CHANNELS.has(id)) {
        if (!heavyAllowed) continue;
      }
      const t0 = Date.now();
      const vm = this.runChannel(id);
      this.markChannelTried(id);
      if (ScratchVM.HEAVY_CHANNELS.has(id)) this.lastHeavyScanAt = Date.now();
      if (isVMLike(vm)) {
        this.markChannelWin(id, Date.now() - t0);
        return vm;
      }
      if (Date.now() - cycleStart > 1500) break; // 单轮发现预算：超时保底下轮再来
    }
    return null;
  }

  // ---- 通道自动选择：评分制排名（成功率 × 速度 × 新鲜度） ----

  private channelStat(id: VmChannelId): ChannelStat {
    let st = this.channelStats.get(id);
    if (!st) {
      st = { wins: 0, tries: 0, latencySum: 0, lastWin: 0 };
      this.channelStats.set(id, st);
    }
    return st;
  }

  private markChannelTried(id: VmChannelId): void {
    this.channelStat(id).tries++;
  }

  private markChannelWin(id: VmChannelId, latency: number): void {
    const st = this.channelStat(id);
    st.wins++;
    st.latencySum += latency;
    st.lastWin = Date.now();
    this.lastWinner = id;
  }

  /** 通道得分：Laplace 平滑成功率 × 速度因子 × 新鲜度因子 */
  private scoreOf(st: ChannelStat): number {
    const rate = (st.wins + 1) / (st.tries + 2);
    const avg = st.wins > 0 ? st.latencySum / st.wins : Number.POSITIVE_INFINITY;
    // 速度：50ms 为参考量级（本地属性读取远快于 iframe 递归），越快分越高
    const speed = Number.isFinite(avg) ? 1 / (1 + avg / 50) : 1;
    // 新鲜度：10 分钟没赢过开始衰减（长会话中环境切换后旧冠军自然让位）
    const age = Date.now() - st.lastWin;
    const recency = st.lastWin > 0 ? 1 / (1 + age / 600_000) : 1;
    return rate * speed * recency;
  }

  /**
   * 通道排名：有战果的通道按得分降序在前；从没赢过的按固定基线居中；
   * 试过但从未命中的垫底（仍是兜底，只是排最后）。每轮发现前重算。
   */
  private rankChannels(): VmChannelId[] {
    const base: VmChannelId[] = ['redux', 'fiber', 'globals', 'eureka', 'iframe', 'globalscan'];
    const proven = base
      .filter((id) => (this.channelStats.get(id)?.wins ?? 0) > 0)
      .sort(
        (a, b) =>
          this.scoreOf(this.channelStat(b)) - this.scoreOf(this.channelStat(a)) ||
          base.indexOf(a) - base.indexOf(b),
      );
    const dead = base.filter((id) => {
      const st = this.channelStats.get(id);
      return !!st && st.wins === 0 && st.tries > 0;
    });
    const rest = base.filter((id) => !proven.includes(id) && !dead.includes(id));
    return [...proven, ...rest, ...dead];
  }

  /** 单通道执行（统一异常隔离：任一通道抛错只损失该通道，不断发现链） */
  private runChannel(id: VmChannelId): unknown {
    try {
      switch (id) {
        case 'redux':
          return findVmViaRedux();
        case 'fiber':
          return findVmViaFiber();
        case 'globals': {
          // window.vm / window._vm / window.Scratch?.vm（butterAny 三全局同款）
          const w = window as unknown as { vm?: unknown; _vm?: unknown; Scratch?: { vm?: unknown } };
          if (isVMLike(w.vm)) return w.vm;
          if (isVMLike(w._vm)) return w._vm;
          return w.Scratch?.vm;
        }
        case 'eureka':
          return this.findVMEureka();
        case 'iframe':
          return this.findVMInIframes();
        case 'globalscan':
          return this.findVMInGlobals();
      }
    } catch {
      /* 单通道异常按无处理 */
    }
    return null;
  }

  /**
   * 【隐身纪律 v38】第 8 通道（window.vm/_vm/Scratch.vm 访问器陷阱）**整体退役**：
   * 把已存在的键重定义为 get/set 访问器有两个不可接受的暴露面——
   * ① 站点数据属性（`window.vm = vm`）被换成访问器后，gopd(win,'vm') 的
   *    descriptor 形态与原生页差分确认「页面被改过」（YinSecurity 全套 gopd 扫描）；
   * ② 站点已有访问器时，旧实现用 `get: () => cur`（cur=undefined）**覆盖站点原
   *    getter**——既破坏宿主功能又自断捕获。
   * 捕获完全由发现循环（redux/fiber/轮询/bind 劫持）承担：通道③轻通道每拍都扫
   * window.vm，晚到一拍（≤400ms 慢档）毫无代价，特征却是永久暴露面。
   */
  private installVmSetterTraps(): void {
    if (this.vmTrapsInstalled) return;
    this.vmTrapsInstalled = true;
  }

  /** vm 引用是否健康（isVMLike + runtime.targets 可达）——看门狗/加固巡检共用 */
  vmRefHealthy(): boolean {
    try {
      const vm = this.channel.getVm();
      if (!isVMLike(vm)) return false;
      const targets = (vm as { runtime?: { targets?: unknown } }).runtime?.targets;
      return targets !== undefined && targets !== null;
    } catch {
      return false;
    }
  }

  /** VM 钩子通道状态报告（调试通道 / 加固巡检用，只读） */
  hookReport(): {
    setterTrapsInstalled: boolean;
    /** v44：VM 构造器捕获是否已安装（取代已退役的 bind 全局劫持） */
    ctorTrapInstalled: boolean;
    watchdogActive: boolean;
    connected: boolean;
    vmHealthy: boolean;
    lockedVars: number;
    status: string;
    statusInfo: string;
    discoverTries: number;
    /** 自动选择：最近一次命中的通道 */
    activeChannel: VmChannelId | null;
    /** 自动选择：当前得分最高的通道（下一轮发现将最先尝试它） */
    bestChannel: VmChannelId | null;
    /** 各通道累计命中次数（channelScores 的便捷视图） */
    channelWins: Record<string, number>;
    /** 通道评分明细：wins / tries / score / avgLatency */
    channelScores: Record<string, { wins: number; tries: number; score: number; avgLatency: number }>;
  } {
    return {
      setterTrapsInstalled: this.vmTrapsInstalled,
      ctorTrapInstalled: this.ctorTrapInstalled,
      watchdogActive: this.watchdogTimer !== null,
      connected: this.connected,
      vmHealthy: this.vmRefHealthy(),
      lockedVars: this.locks.size,
      status: String(this.status),
      statusInfo: this.statusInfo,
      discoverTries: this.discoverTries,
      activeChannel: this.lastWinner,
      bestChannel: this.rankChannels()[0] ?? null,
      channelWins: Object.fromEntries(
        [...this.channelStats].filter(([, s]) => s.wins > 0).map(([id, s]) => [id, s.wins]),
      ),
      channelScores: Object.fromEntries(
        [...this.channelStats].map(([id, s]) => [
          id,
          {
            wins: s.wins,
            tries: s.tries,
            score: Math.round(this.scoreOf(s) * 1000) / 1000,
            avgLatency: s.wins > 0 ? Math.round(s.latencySum / s.wins) : -1,
          },
        ]),
      ),
    };
  }

  /**
   * VM 引用健康看门狗：连接期间每 3s 验证通道里的 vm 仍可达。
   * 站点重建 vm（重开作品/切页导致旧实例被 GC）时旧引用静默失效——
   * 读链路会一直读旧实例的残留 targets（数据陈旧）或空列表。
   * 看门狗发现失效即自动重建通道（保留锁定：锁定按 variableId 继续在新 vm 上钉值）。
   */
  private startVmWatchdog(): void {
    if (this.watchdogTimer !== null) return;
    this.watchdogTimer = setInterval(() => {
      try {
        if (!this.connected) {
          this.stopVmWatchdog();
          return;
        }
        if (!this.vmRefHealthy()) this.rebuildChannel();
      } catch {
        /* ignore */
      }
    }, 3000);
  }

  private stopVmWatchdog(): void {
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  /**
   * 通道重建（vm 失效自愈）：销毁旧通道 → 新建 → 重新发现并绑定。
   * 保留锁定与原始值基线（variableId 在新 vm 上通常不变，锁定值继续钉）。
   * 防风暴：两次重建至少间隔 5s。
   */
  rebuildChannel(): void {
    const now = Date.now();
    if (now - this.lastRebuild < 5000) return;
    this.lastRebuild = now;
    try {
      this.stopPolling();
      this.unbindVM(); // 必须在 destroy 前：unregister 事件用的是旧 vm 引用
      this.channel.destroy();
    } catch {
      /* ignore */
    }
    this.channel = VpnChannel.create();
    this.setStatus(BridgeStatus.Connecting, 'VM 引用失效，自动重建通道');
    void this.connect().catch(() => {
      /* 重连失败：状态已是 Error，用户可手动重连；看门狗在连接态外不动作 */
    });
  }

  /** 访问器锁完整性：全部登记锁的 descriptor 仍是自家访问器（未被子外部覆盖/删除） */
  locksIntact(): boolean {
    for (const [, obj] of this.frozenIndex) {
      const st = this.frozenVars.get(obj);
      if (!st) continue;
      try {
        const desc = Object.getOwnPropertyDescriptor(obj, 'value');
        if (!desc || typeof desc.set !== 'function' || desc.set !== st.accessorSet) return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  /** 修复被绕过的访问器锁：重装全部失守锁（返回修复数） */
  repairAccessorLocks(): number {
    let repaired = 0;
    for (const [variableId, obj] of [...this.frozenIndex]) {
      const st = this.frozenVars.get(obj);
      if (!st) continue;
      let broken = false;
      try {
        const desc = Object.getOwnPropertyDescriptor(obj, 'value');
        broken = !desc || typeof desc.set !== 'function' || desc.set !== st.accessorSet;
      } catch {
        broken = true;
      }
      if (!broken) continue;
      const entry = this.locks.get(variableId);
      if (!entry) continue;
      // 清登记后重装（freezeVariableAccessor 对已登记对象只更新 entry，需先摘牌）
      this.frozenVars.delete(obj);
      this.frozenIndex.delete(variableId);
      this.freezeVariableAccessor(variableId, entry);
      this.writeLockValue(variableId, entry);
      repaired++;
    }
    return repaired;
  }

  /** 重新安装作品捕获 tap（加固巡检修复用；内部幂等） */
  reinstallProjectCapture(): void {
    this.installProjectCapture();
  }

  /** Eureka 引擎通道：eureka 对象及其 loader 上查找 vm（多通道并行发现的一路） */
  private findVMEureka(): unknown {
    try {
      const e = (window as unknown as Record<string, unknown>).eureka;
      if (!e || typeof e !== 'object') return null;
      if (isVMLike(e)) return e;
      const direct = (e as Record<string, unknown>).vm;
      if (isVMLike(direct)) return direct;
      const loader = (e as Record<string, unknown>).loader;
      if (loader && typeof loader === 'object') {
        const lvm = (loader as Record<string, unknown>).vm;
        if (isVMLike(lvm)) return lvm;
      }
      // 浅遍历一层：vm 常挂在 eureka 内部字段
      const probe = (obj: unknown): unknown => {
        if (!obj || typeof obj !== 'object') return null;
        for (const v of Object.values(obj as Record<string, unknown>)) {
          if (v && typeof v === 'object' && isVMLike(v)) return v;
        }
        return null;
      };
      const hit = probe(e);
      if (hit) return hit;
      return loader && typeof loader === 'object' ? probe(loader) : null;
    } catch {
      return null;
    }
  }

  /** 递归遍历同域 iframe（含嵌套），查找 window.vm */
  private findVMInIframes(): unknown {
    try {
      const seen = new Set<Window>();
      const scan = (win: Window): unknown => {
        if (seen.has(win)) return null;
        seen.add(win);
        try {
          const v = (win as unknown as { vm?: unknown }).vm;
          if (isVMLike(v)) return v;
        } catch {
          /* 跨域 iframe 访问抛错，忽略 */
        }
        try {
          for (let i = 0; i < win.frames.length; i++) {
            const r = scan(win.frames[i] as Window);
            if (r) return r;
          }
        } catch {
          /* ignore */
        }
        return null;
      };
      return scan(window);
    } catch {
      return null;
    }
  }

  /** 遍历 window 可枚举全局，找 vm-like 对象（预算限制，避免卡顿） */
  private findVMInGlobals(): unknown {
    try {
      let budget = 300;
      const w = window as unknown as Record<string, unknown>;
      for (const k of Object.keys(w)) {
        if (budget-- <= 0) break;
        if (k === 'vm' || k === 'parent' || k === 'frames' || k === 'top' || k === 'self' || k === 'window' || k === 'document') continue;
        try {
          const v = w[k];
          if (v && typeof v === 'object' && isVMLike(v)) return v;
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  /**
   * VM 构造器捕获（v44 取代「Function.prototype.bind 全局劫持」）。
   *
   * ⚠️ 为什么必须换掉 bind 劫持（v44 线上事故的直接相关项）：
   * ① **热路径**：bind 是全站共享原型上调用频率最高的方法（React / 事件系统
   *    每秒成千上万次）。旧实现让**每一次** `.bind()` 都过一遍 JS 钩子 +
   *    `getVm()` + `isVmShaped()`（读 o.start / o.loadProject / o.runtime /
   *    o.constructor.name）——页面主线程被持续占用，是「作品加载卡」的来源之一。
   * ② **可打断第三方代码**：形状判定读的是任意对象的属性；遇到带恶意 get
   *    陷阱的 Proxy 会**抛异常**，而异常发生在第三方调用的 bind 内部 → 打断
   *    第三方逻辑（第三方对 bind 做完整性校验时更会直接进入对抗分支）。
   * ③ **自曝式污染**：把一个原生方法换成了 JS 函数，反篡改检测器一查
   *    `Function.prototype.toString.call(Function.prototype.bind)` 即可判定环境
   *    被 hook。现场事故栈 `Function.toString.bind(...).toStrig is not a function`
   *    正好落在这条路径上。
   *
   * 新方案：只对**站点自己的 VM 构造器**（window.Scratch.VM 等）装一个 Proxy，
   * 在实例化瞬间捕获实例——事件驱动能力等价，污染面从「全站共享原型」缩到
   * 「单个命名空间上的单个属性」；装不上就退回既有轮询通道（永不阻断连接）。
   */
  private installVmCtorTrap(): void {
    if (this.ctorTrapInstalled) return;
    this.ctorTrapInstalled = true;
    const self = this;
    const win = window as unknown as Record<string, unknown>;
    for (const scopeKey of ['Scratch', 'Gandi', 'CCW', 'Blockly']) {
      let scope: Record<string, unknown> | null = null;
      try {
        const raw = win[scopeKey];
        scope = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
      } catch {
        scope = null;
      }
      if (!scope) continue;
      for (const ctorKey of ['VM', 'VirtualMachine']) {
        let ctor: unknown;
        try {
          ctor = scope[ctorKey];
        } catch {
          continue;
        }
        if (typeof ctor !== 'function') continue;
        if (TRAPPED_VM_CTORS.has(ctor as object)) continue;
        try {
          const proxied = new Proxy(ctor as new (...a: unknown[]) => object, {
            construct(target, args, newTarget) {
              const inst = Reflect.construct(target, args, newTarget);
              try {
                self.adoptVmCandidate(inst as object);
              } catch {
                /* ignore */
              }
              return inst;
            },
          });
          TRAPPED_VM_CTORS.add(proxied as object);
          scope[ctorKey] = proxied;
        } catch {
          /* ignore */
        }
      }
    }
  }

  /**
   * VM 形状判定（butterAny f96 同款四路，宽松口径只用于「要不要盯一下」）：
   * ① 完整 isVMLike ② start+loadProject 双函数 ③ own editingTarget+runtime 双属性
   * ④ constructor.name 含 'VM'。前三路有 runtime/方法对兜底，误报率可控。
   */
  private isVmShaped(o: object): boolean {
    if (isVMLike(o)) return true;
    const v = o as Record<string, unknown> & { constructor?: { name?: string } };
    if (typeof v.start === 'function' && typeof v.loadProject === 'function') return true;
    const hasOwn = (k: string): boolean => Object.prototype.hasOwnProperty.call(v, k);
    if (hasOwn('editingTarget') && hasOwn('runtime')) return true;
    return typeof v.constructor?.name === 'string' && v.constructor.name.includes('VM');
  }

  /**
   * 候选采纳：形状齐全直接入通道；只命中宽松形状（CCW 在构造期间 bind，runtime
   * 还没挂 targets）时短暂盯梢（40ms × 最多 5s），形状齐了再入通道。
   */
  private adoptVmCandidate(o: object): void {
    if (isVMLike(o)) {
      this.channel.bind(o);
      return;
    }
    if (this.adoptPolling) return;
    this.adoptPolling = true;
    const started = Date.now();
    const timer = setInterval(() => {
      if (this.channel.getVm() || Date.now() - started > 5000) {
        clearInterval(timer);
        this.adoptPolling = false;
        return;
      }
      if (isVMLike(o)) {
        clearInterval(timer);
        this.adoptPolling = false;
        this.channel.bind(o);
      }
    }, 40);
  }

  private adoptPolling = false;

  /** 暂停变量轮询（面板收起时调用，降低后台主线程占用，缓解卡顿） */
  pausePolling(): void {
    this.paused = true;
    this.stopPolling();
  }

  /**
   * 强制刷新并**返回刚重建的变量列表**（未连接 / vm 不可读时返回 null）。
   *
   * 之所以要返回列表：面板切页时原本是「forceRefresh() + getVariables()」两连击，
   * 而 forceRefresh 内部已经重建过一遍列表并 emit 了 —— 第二次纯属重复构建。
   * 6000 变量实测 getVariables≈18ms、forceRefresh≈20ms，合并后切页只跑一遍。
   * 返回 null 的语义：本轮没有可下发的新列表（未连接 / 无 vm targets），
   * 调用方应保留现有列表，**不要**用空数组覆盖（那比显示旧数据更糟）。
   */
  forceRefreshList(): ScratchVariable[] | null {
    if (!this.connected) return null;
    return this.emitVariablesList('force');
  }

  /**
   * 强制真实刷新：无视「摘要未变化」缓存，立即重扫 vm 状态并重发变量列表。
   * 面板刷新按钮 / 切回页面时调用——保证用户看到的一定是最新值，
   * 而不是上次轮询留下的快照（这是「刷新按钮只转圈不真刷新」的根因）。
   * 返回本次是否真的读到了 vm（未连接时返回 false，由调用方决定提示）。
   */
  forceRefresh(): boolean {
    return this.forceRefreshList() !== null;
  }

  /** 恢复变量轮询（面板展开时调用） */
  resumePolling(): void {
    if (!this.paused) return;
    this.paused = false;
    if (this.connected) this.startPolling();
  }

  private startPolling(): void {
    if (this.paused) return;
    this.stopPolling();
    const interval = this.options.pollInterval;
    // 优先用 Worker 独立线程节拍器：定时器在 Worker 线程运行，
    // 即使页面/主线程被长任务卡死，节拍依然准点，主线程一恢复立即补轮询；
    // 卡死期间面板动效走 CSS 合成层，不受影响。Worker 不可用（CSP 等）时降级 setInterval。
    const tw = ScratchVM.createTickWorker();
    if (tw) {
      this.tickUrl = tw.url;
      const worker = tw.worker;
      worker.onmessage = () => this.emitVariables();
      worker.postMessage('start:' + interval);
      this.pollWorker = worker;
      return;
    }
    this.pollTimer = setInterval(() => this.emitVariables(), interval);
  }

  private stopPolling(): void {
    if (this.pollWorker) {
      this.pollWorker.onmessage = null;
      try {
        this.pollWorker.postMessage('stop');
      } catch {
        /* ignore */
      }
      this.pollWorker.terminate();
      this.pollWorker = null;
    }
    // 释放节拍器 Worker 的 blob URL（每次 startPolling 新建，不及时 revoke 会累积泄漏）
    if (this.tickUrl !== null) {
      URL.revokeObjectURL(this.tickUrl);
      this.tickUrl = null;
    }
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  // （审核逻辑已并入 VPN 审核系统 vpn-audit.ts：类型/长度 + 防逃逸对象检测）

  // 创建独立线程节拍器：一个只跑 setInterval 的极简 Worker
  private static createTickWorker(): { worker: Worker; url: string } | null {
    try {
      const script =
        'self.onmessage=function(e){var m=String(e.data);if(m.indexOf("start:")===0){var ms=parseInt(m.slice(6),10)||500;if(self._t)clearInterval(self._t);self._t=setInterval(function(){self.postMessage("tick");},ms);}else if(m==="stop"){if(self._t){clearInterval(self._t);self._t=null;}}};';
      const blob = new Blob([script], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      worker.addEventListener(
        'error',
        () => {
          worker.terminate();
          URL.revokeObjectURL(url);
        },
        { once: true },
      );
      return { worker, url };
    } catch {
      return null;
    }
  }

  private bindVM(): void {
    const vm = this.channel.getVm() as { on?: (event: string, cb: () => void) => void };
    vm.on?.('targetsUpdate', this.emitVariables);
    vm.on?.('PROJECT_RUN_START', this.emitVariables);
    this.installVariableChangeHook();
    this.installProjectCapture(); // 捕获包装随 vm 绑定即时挂上
  }

  private unbindVM(): void {
    this.removeVariableChangeHook();
    const vm = this.channel.getVm() as { off?: (event: string, cb: () => void) => void };
    vm.off?.('targetsUpdate', this.emitVariables);
    vm.off?.('PROJECT_RUN_START', this.emitVariables);
  }

  // ==================== 作品导出（官方 VM API 优先） ====================

  /** 当前作品导出为 .sb3（vm.saveProjectSb3 原生可用直接用，否则 polyfill） */
  async exportProjectSb3(): Promise<Blob> {
    const vm = this.channel.getVm();
    if (!vm) throw new Error('VM 未连接');
    return exportSb3Impl(vm as Parameters<typeof exportSb3Impl>[0]);
  }

  /** 单个角色导出为 .sprite3 */
  async exportSpriteSb3(targetId: string): Promise<Blob> {
    const vm = this.channel.getVm();
    if (!vm) throw new Error('VM 未连接');
    return exportSpriteImpl(vm as Parameters<typeof exportSpriteImpl>[0], targetId);
  }

  /** 全部角色打包为 zip（每角色一个 .sprite3） */
  async exportSpritesZip(): Promise<Blob> {
    const vm = this.channel.getVm();
    if (!vm) throw new Error('VM 未连接');
    return exportSpritesZipImpl(vm as Parameters<typeof exportSpritesZipImpl>[0]);
  }

  /** 角色清单（id/名称/造型数/声音数，不触资产数据） */
  listSprites(): Array<{ id: string; name: string; costumeCount: number; soundCount: number }> {
    const vm = this.channel.getVm();
    return vm ? listSpritesImpl(vm as Parameters<typeof listSpritesImpl>[0]) : [];
  }

  // ==================== 场景 / 脚本检查（v47 升级） ====================
  //
  // 对应 zBridgeOfCracks v0.2.2 的高级能力，按 VaIMod 红线改造：
  //  · 场景清单 / 角色属性修改 / 克隆体删除 / .sprite3 插入 / 目标私有变量查看；
  //  · 顶层脚本树审计（ScratchBlocks 本地化标签）+ 单条脚本触发运行；
  //  · 修复被追加 `__disabled` 的积木（与 ext-antitamper 同口径，只还原能对上
  //    `_primitives` 真键的 opcode）。
  // 参考脚本的「禁用积木」与「排行榜提交」不移植：前者是 ext-antitamper 要还原的
  // 篡改指纹，后者属数据造假（AGENTS.md 硬性红线第 8 条）。
  // 读类走 ztna 'read'，写/触发类走 ztna 'write'；所有底层实现均 try/catch 兜底。

  /** 场景清单：舞台 / 角色 / 克隆体（只读） */
  getSceneTargets(): SceneTargetInfo[] {
    if (!ztna.verify('read')) return [];
    const vm = this.channel.getVm();
    return vm ? listSceneTargets(vm as SceneVmLike) : [];
  }

  /** 目标私有变量 / 列表（克隆体数据查看，只读） */
  getTargetVariables(targetId: string): SceneVariableInfo[] {
    if (!ztna.verify('read')) return [];
    const vm = this.channel.getVm();
    return vm ? listTargetVariables(vm as SceneVmLike, targetId) : [];
  }

  /** 修改角色 / 克隆体属性（坐标、方向、大小、可见、当前造型、角色改名） */
  updateSceneTarget(targetId: string, patch: SceneTargetPatch): SceneActionOk {
    if (!ztna.verify('write')) return { ok: false, error: '未授权或连接已失效' };
    const vm = this.channel.getVm();
    if (!vm) return { ok: false, error: 'VM 未连接' };
    const res = updateSceneTargetImpl(vm as SceneVmLike, targetId, patch);
    if (res.ok) this.scheduleEmit();
    return res;
  }

  /** 删除单个克隆体（只允许非原始且非舞台的目标） */
  removeClone(targetId: string): SceneActionOk {
    if (!ztna.verify('write')) return { ok: false, error: '未授权或连接已失效' };
    const vm = this.channel.getVm();
    if (!vm) return { ok: false, error: 'VM 未连接' };
    const res = removeCloneImpl(vm as SceneVmLike, targetId);
    if (res.ok) this.scheduleEmit();
    return res;
  }

  /** 清理全部克隆体，返回成功删除数 */
  clearClones(): number {
    if (!ztna.verify('write')) return 0;
    const vm = this.channel.getVm();
    if (!vm) return 0;
    const n = clearClonesImpl(vm as SceneVmLike);
    if (n > 0) this.scheduleEmit();
    return n;
  }

  /** 从 .sprite3 / .sprite2 文件字节插入角色（vm.addSprite 不可用时明确报错） */
  async insertSprite(bytes: ArrayBuffer | Uint8Array, fileName?: string): Promise<SceneInsertResult> {
    if (!ztna.verify('write')) return { ok: false, error: '未授权或连接已失效' };
    const vm = this.channel.getVm();
    if (!vm) return { ok: false, error: 'VM 未连接' };
    const res = await insertSpriteImpl(vm as SceneVmLike, bytes, fileName);
    if (res.ok) this.scheduleEmit();
    return res;
  }

  /** 指定目标的顶层脚本树（含本地化标签与 `__disabled` 篡改计数） */
  getTargetScripts(targetId: string, locale?: string): TargetScriptsInfo {
    const empty: TargetScriptsInfo = {
      targetId,
      targetName: '',
      isStage: false,
      isClone: false,
      scriptCount: 0,
      blockCount: 0,
      disabledCount: 0,
      scripts: [],
      error: 'VM 未连接',
    };
    if (!ztna.verify('read')) return { ...empty, error: '未授权或连接已失效' };
    const vm = this.channel.getVm();
    if (!vm) return empty;
    return listTargetScripts(vm as SceneVmLike, targetId, locale);
  }

  /** 手动触发运行一条顶层脚本（调试能力） */
  runTargetScript(targetId: string, blockId: string): SceneActionOk {
    if (!ztna.verify('write')) return { ok: false, error: '未授权或连接已失效' };
    const vm = this.channel.getVm();
    if (!vm) return { ok: false, error: 'VM 未连接' };
    return runTargetScriptImpl(vm as SceneVmLike, targetId, blockId);
  }

  /** 修复目标（省略=全部目标）被追加 `__disabled` 的积木 opcode，返回还原条数 */
  repairTargetBlocks(targetId?: string): number {
    if (!ztna.verify('write')) return 0;
    const vm = this.channel.getVm();
    if (!vm) return 0;
    const n = repairTargetBlocksImpl(vm as SceneVmLike, targetId);
    if (n > 0) this.scheduleEmit();
    return n;
  }

  // ==================== 作品捕获（loadProject 包装） ====================

  /**
   * 给 vm.loadProject 装捕获包装（幂等：WeakSet 防重复）。
   * 安装位置交给 lp-guard：挂 vm 的直接原型而不是实例 —— 实例包装（哪怕
   * defineProperty 非枚举）会被数字签名家的 _checkEnv 用 hasOwnProperty 判成
   * 「loadProject 被篡改」→ stopAll + while(true) 死循环。原型包装下实例无自有属性，
   * 且 vm.loadProject 恰等于原型链上第一个同名方法 → 环境判定恒为「未篡改」。
   * 伪装细节仍由 lp-guard 保证：非枚举 / name 保持 / toString 返回原源码。
   * 捕获本身零 UI、纯内存环形缓冲（cap 8），仅在启用时记录。
   */
  private installProjectCapture(): void {
    this.ensureEarlyHarvest();
    const vm = this.channel.getVm() as { loadProject?: unknown } | null;
    if (!vm || typeof vm !== 'object' || typeof vm.loadProject !== 'function' || this.captureWrapped.has(vm)) return;
    if (earlyWrapped(vm)) {
      // 早期盯梢（capture-early）已装 tap：不叠加第二个 tap，仅登记避免重复检查
      this.captureWrapped.add(vm);
      markBridgeWrapped(vm); // 早期轮询完成使命，停掉（防与 bridge 长期双跑）
      return;
    }
    if (installLoadProjectTap(vm, (input) => this.recordCapture(input))) {
      this.captureWrapped.add(vm);
      // 桥接 tap 就位：登记 + 停早期轮询。登记进 wrappedVms 后，早期轮询即使
      // 还在跑也不会对这个 vm 重复包装（wrapVmLoadProjectEarly 幂等拒绝）。
      markBridgeWrapped(vm);
    }
  }

  /**
   * 收割早期捕获（capture-early）：只做一次。
   * 存量条目合并进捕获列表（重排 id、保持时间序），之后订阅增量实时接续——
   * 站点初始 loadProject 发生在桥接轮询发现 vm 之前的那部分记录由这里补上。
   */
  private ensureEarlyHarvest(): void {
    if (this.earlyHarvestDone) return;
    this.earlyHarvestDone = true;
    try {
      for (const e of takeEarlyEntries()) {
        const id = ++this.captureSeq;
        this.captured.push({ id, time: e.time, size: e.size, name: e.name, blob: e.blob });
      }
      while (this.captured.length > ScratchVM.CAPTURE_CAP) this.captured.shift();
      markEarlyHarvested();
      onEarlyCaptured((e) => {
        if (!this.captureEnabled) return;
        const id = ++this.captureSeq;
        const entry = { id, time: e.time, size: e.size, name: e.name, blob: e.blob };
        this.captured.push(entry);
        while (this.captured.length > ScratchVM.CAPTURE_CAP) this.captured.shift();
        for (const l of [...this.captureListeners]) {
          try {
            l({ id: entry.id, time: entry.time, size: entry.size, name: entry.name });
          } catch {
            /* ignore */
          }
        }
      });
    } catch {
      /* ignore */
    }
  }

  private recordCapture(input: unknown): void {
    if (!this.captureEnabled) return;
    const made = captureFromLoadInput(input);
    if (!made || made.size <= 0) return;
    const id = ++this.captureSeq;
    const d = new Date();
    const pad = (n: number): string => String(n).padStart(2, '0');
    const name = `project-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.sb3`;
    const entry = { id, time: d.getTime(), size: made.size, name, blob: made.blob };
    this.captured.push(entry);
    while (this.captured.length > ScratchVM.CAPTURE_CAP) this.captured.shift();
    for (const l of [...this.captureListeners]) {
      try {
        l({ id: entry.id, time: entry.time, size: entry.size, name: entry.name });
      } catch {
        /* ignore */
      }
    }
  }

  /** 自动捕获开关（关闭即清空已捕获条目） */
  setProjectCapture(enabled: boolean): void {
    this.captureEnabled = enabled;
    if (!enabled) this.captured = [];
    setEarlyCaptureEnabled(enabled);
    this.installProjectCapture();
  }

  /** 捕获清单（元信息，不含 Blob） */
  listCaptured(): Array<{ id: number; time: number; size: number; name: string }> {
    return this.captured.map(({ id, time, size, name }) => ({ id, time, size, name }));
  }

  /** 取某条捕获的作品 Blob（已过期的 id 返回 null） */
  getCapturedBlob(id: number): Blob | null {
    return this.captured.find((c) => c.id === id)?.blob ?? null;
  }

  clearCaptured(): void {
    this.captured = [];
  }

  /** 订阅新捕获（返回取消订阅函数） */
  onProjectCaptured(cb: (e: { id: number; time: number; size: number; name: string }) => void): () => void {
    this.captureListeners.add(cb);
    return () => {
      this.captureListeners.delete(cb);
    };
  }

  private emitVariables = (): void => {
    this.emitVariablesList('auto');
  };

  /**
   * 变量列表下发（三档节流）：
   *  - auto：事件/轮询驱动；后台标签/面板收起（paused）、或距上次不足
   *    EMIT_MIN_INTERVAL 时直接跳过——运行中的作品 targetsUpdate 可高达每帧一次，
   *    旧实现 100ms 一拍全量重建在 6000 变量下把主线程占满；
   *  - urgent：本地编辑/锁定等用户动作（scheduleEmit 微任务合并后调用），不受节流；
   *  - force：面板展开/切页/刷新按钮显式要求重读，绕过 paused/hidden 与节流。
   * 真正有可见变化才 emit；返回本次下发的列表（未下发返回 null）。
   */
  private emitVariablesList = (
    mode: 'auto' | 'urgent' | 'force' = 'auto',
  ): ScratchVariable[] | null => {
    if (mode !== 'force') {
      // 面板收起 / 后台标签：无人查看列表，跳过采集与下发（展开/回前台时 force 重读）
      if (this.paused || trueHidden()) return null;
    }
    if (mode === 'auto') {
      const now = Date.now();
      if (now - this.lastEmitAttempt < ScratchVM.EMIT_MIN_INTERVAL) return null;
      this.lastEmitAttempt = now;
    } else {
      this.lastEmitAttempt = Date.now();
    }
    const res = this.collectVariables();
    if (!res.changed && mode !== 'force') return null;
    this.emit({ type: 'variables', payload: res.list });
    return res.list;
  };

  // ===== 运行时变量生命周期（编辑器 / 播放页自动适配） =====

  /**
   * 是否处于「编辑器」模式（有编辑目标、能真正新增积木变量）。
   * 播放页同样有 vm，但无 editingTarget —— 只能建「运行时变量」。
   */
  isEditorMode(): boolean {
    const vm = this.channel.getVm() as {
      runtime?: { _editingTarget?: unknown };
    } | null;
    return Boolean(vm?.runtime?._editingTarget);
  }

  /** 当前编辑/舞台目标 id（编辑器模式可新建变量的落点）；无则返回空 */
  editingTargetId(): string {
    const vm = this.channel.getVm() as {
      runtime?: { _editingTarget?: { id?: string }; getTargetForStage?: () => { id?: string } };
    } | null;
    try {
      return vm?.runtime?._editingTarget?.id ?? vm?.runtime?.getTargetForStage?.()?.id ?? '';
    } catch {
      return '';
    }
  }

  /** 运行时变量名是否已占用（同名同类型，编辑器语义；返回占用所在目标名或 null） */
  nameTakenInTarget(name: string, kind: 'variable' | 'list', targetId: string): string | null {
    const list = this.getVariables();
    for (const v of list) {
      if (v.targetId === targetId && v.kind === kind && v.name === name) return v.targetName || targetId;
    }
    return null;
  }

  /**
   * 新建变量（普通变量）。自动适配：
   * - 编辑器模式：优先走 vm.createVariable（变量区真实出现、可被积木引用）；
   * - 播放页 / 失败降级：runtime.createVariable + 注入目标变量表（运行时变量，可读写）。
   * 返回 {ok, id, mode, message}；新建后同步初始值。
   */
  createRuntimeVariable(
    name: string,
    kind: 'variable' | 'list',
    targetId: string,
    init: ScratchValue,
  ): { ok: boolean; id: string; mode: 'editor' | 'runtime'; message?: string } {
    const id = uidLike();
    const n = String(name).trim();
    if (!n) return { ok: false, id, mode: 'runtime', message: '变量名不能为空' };
    if (n.includes('\x23BVM\x23') || n === '\x23VMDBS\x23') {
      return { ok: false, id, mode: 'runtime', message: '变量名不合法' };
    }
    const audit = auditOutbound(init);
    if (!audit.ok) return { ok: false, id, mode: 'runtime', message: 'VPN 审核拦截：' + audit.reason };
    if (!ztna.verify('write')) return { ok: false, id, mode: 'runtime', message: '通道验证失败，写入被拒绝' };
    const vm = this.channel.getVm() as {
      createVariable?: (id: string, name: string, type: string, isCloud: boolean) => unknown;
      runtime?: {
        createVariable?: (vid: string, vname: string, vtype: string, isCloud: boolean) => unknown;
        getTargetById?: (tid: string) =>
          | { variables?: Map<string, unknown> | Record<string, unknown>; id?: string }
          | undefined;
        requestUpdate?: () => void;
        _editingTarget?: { id?: string };
      };
    } | null;
    if (!vm?.runtime) return { ok: false, id, mode: 'runtime', message: 'vm 未就绪' };
    const runtime = vm.runtime;

    // ① 编辑器模式：真实新建（带变量积木块）；标准 Scratch VM 签名 (id, name, type, isCloud)
    let created = false;
    if (typeof vm.createVariable === 'function' && runtime._editingTarget?.id === targetId) {
      try {
        vm.createVariable(id, n, kind === 'list' ? 'list' : '', false);
        created = this.variableExists(id, targetId);
      } catch {
        created = false;
      }
    }
    // ② 播放页 / 降级：运行时注入目标变量表
    if (!created) {
      try {
        const target = runtime.getTargetById?.(targetId);
        if (!target) return { ok: false, id, mode: 'runtime', message: '目标不存在，无法新建' };
        // 优先走运行时 createVariable；没有该 API 或返回空时，自构造变量对象注入目标变量表
        let variable: unknown;
        if (typeof runtime.createVariable === 'function') {
          try {
            variable = runtime.createVariable(id, n, kind === 'list' ? 'list' : '', false);
          } catch {
            variable = null;
          }
        }
        if (!variable) {
          variable = { id, name: n, value: kind === 'list' ? [] : 0 };
        }
        const variables = target.variables as Map<string, unknown> | Record<string, unknown> | undefined;
        if (variables instanceof Map) {
          variables.set(id, variable);
        } else if (variables && typeof variables === 'object') {
          (variables as Record<string, unknown>)[id] = variable;
        } else {
          return { ok: false, id, mode: 'runtime', message: '目标变量表不可写' };
        }
        created = true;
      } catch {
        created = false;
      }
    }
    if (!created) return { ok: false, id, mode: 'runtime', message: '新建失败（环境不支持）' };

    // ③ 写入初始值 + 广播
    const mode: 'editor' | 'runtime' = typeof vm.createVariable === 'function' && runtime._editingTarget?.id === targetId ? 'editor' : 'runtime';
    const initial: ScratchValue =
      kind === 'list'
        ? Array.isArray(init)
          ? (init as VariableValue[])
          : stringToListValue(String(init))
        : normalizeValue(init);
    if (!this.writeVariable(id, initial, targetId)) {
      // 初始值写入失败不阻断新建：变量已存在，仅提醒
      runtime.requestUpdate?.();
      this.scheduleEmit();
      return { ok: true, id, mode, message: '已新建（初始值写入失败）' };
    }
    runtime.requestUpdate?.();
    this.scheduleEmit();
    return { ok: true, id, mode };
  }

  /** 删除变量条目（先回收站后调用）。编辑器优先真实删除；播放页移除运行时变量条目 */
  deleteVariableEntry(variableId: string, targetId: string): boolean {
    if (typeof variableId === 'string' && variableId.startsWith(SECURE_PREFIX)) return false;
    if (!ztna.verify('write')) return false;
    const vm = this.channel.getVm() as {
      deleteVariable?: (projectId: string, vid: string) => unknown;
      runtime?: {
        getTargetById?: (tid: string) =>
          | { variables?: Map<string, unknown> | Record<string, unknown>; id?: string }
          | undefined;
        requestUpdate?: () => void;
        _editingTarget?: { id?: string };
      };
    } | null;
    if (!vm?.runtime) return false;
    const runtime = vm.runtime;
    if (typeof vm.deleteVariable === 'function' && runtime._editingTarget?.id === targetId) {
      try {
        vm.deleteVariable('', variableId);
        if (!this.variableExists(variableId, targetId)) {
          runtime.requestUpdate?.();
          this.scheduleEmit();
          return true;
        }
      } catch {
        /* 降级到运行时移除 */
      }
    }
    try {
      const target = runtime.getTargetById?.(targetId);
      const variables = target?.variables;
      if (!variables) return false;
      if (variables instanceof Map) {
        variables.delete(variableId);
      } else {
        delete (variables as Record<string, unknown>)[variableId];
      }
      runtime.requestUpdate?.();
      this.scheduleEmit();
      return true;
    } catch {
      return false;
    }
  }

  /** 变量是否仍存在于目标（新建/删除是否生效的判定） */
  variableExists(variableId: string, targetId: string): boolean {
    const vm = this.channel.getVm() as {
      runtime?: { getTargetById?: (tid: string) => { variables?: Map<string, unknown> | Record<string, unknown> } | undefined };
    } | null;
    try {
      const variables = vm?.runtime?.getTargetById?.(targetId)?.variables;
      if (!variables) return false;
      return variables instanceof Map ? variables.has(variableId) : Object.prototype.hasOwnProperty.call(variables, variableId);
    } catch {
      return false;
    }
  }

  /**
   * 全部变量的监视器显隐状态（仅含已存在监视器块的项）。
   * 供面板一次性读取生成 Map，避免每行都走一次 getMonitorState 全量扫描。
   */
  monitorStates(): Map<string, boolean> {
    const out = new Map<string, boolean>();
    try {
      const vm = this.channel.getVm() as {
        runtime?: { getMonitorState?: () => Map<string, { visible: boolean }> | undefined };
      } | null;
      const state = vm?.runtime?.getMonitorState?.();
      if (!state) return out;
      for (const [id, entry] of state) {
        if (entry && typeof entry.visible === 'boolean') out.set(id, entry.visible);
      }
    } catch {
      /* ignore */
    }
    return out;
  }

  /**
   * 监视器显隐（对齐「变量与列表」扩展 changeMonitor*）。
   * 返回 true 表示已设置；没有监视器块的变量返回 false（UI 提示）。
   */
  setMonitorVisible(variableId: string, visible: boolean): boolean {
    const vm = this.channel.getVm() as {
      runtime?: {
        monitorBlocks?: {
          changeBlock?: (arg: { id: string; element: string; value: unknown }, rt: unknown) => unknown;
        };
        getMonitorState?: () => Map<string, { visible: boolean }>;
      };
    } | null;
    const runtime = vm?.runtime;
    try {
      if (!runtime?.getMonitorState?.().has(variableId)) return false;
      runtime.monitorBlocks?.changeBlock?.(
        { id: variableId, element: 'checkbox', value: visible },
        runtime,
      );
      return true;
    } catch {
      return false;
    }
  }

  /** 当前监视器是否可见；null=该变量没有监视器 */
  monitorVisible(variableId: string): boolean | null {
    const vm = this.channel.getVm() as {
      runtime?: { getMonitorState?: () => Map<string, { visible: boolean }> | undefined };
    } | null;
    try {
      const state = vm?.runtime?.getMonitorState?.();
      const entry = state?.get(variableId);
      if (!entry) return null;
      return Boolean(entry.visible);
    } catch {
      return null;
    }
  }

  /** 读取变量原始值（列表为真实数组、标量保持类型）；找不到返回 null */
  readVariableValue(variableId: string, targetId: string): ScratchValue | null {
    if (!ztna.verify('read')) return null;
    const secureVm = this.channel.getSecureVm();
    if (!secureVm) return null;
    const snap = secureVm.findVariable(variableId, targetId);
    if (!snap) return null;
    return Array.isArray(snap.value) ? (snap.value.slice() as VariableValue[]) : snap.value;
  }

  /**
   * 批量回读「vm 真实值」（**忽略锁定覆盖值**）——整表快照采集专用。
   *
   * 语义与逐条 readVariableValue 完全一致：同样经 auditInbound/normalizeValue 清洗，
   * 同样对「不存在于 vm 的变量」（安全扩展变量等）**不出现**在结果里。
   * 区别只在遍历次数：逐条调用每条都要过 ztna 校验 + getSecureVm + 扫 targets，
   * 5704 变量实测 65.6ms，占快照总成本 74%；这里整表只走一遍 SecureVm 快照。
   *
   * 为什么不能拿面板列表里的 value（那个是现成的）：
   * getVariables() 会把**锁定变量的覆盖值**写进 value（展示语义），
   * 而快照要存的是 vm 当前真值 —— 还原时锁定会自己再覆盖一次。
   *
   * 键 = `` `${targetId}\u0000${variableId}` ``（\u0000 不在 Scratch id 字符集内，不会碰撞）。
   * 值取自 SecureVm.snapshotVariables()：数组项已由 auditInbound 复制、标量不可变，
   * 因此调用方**不需要**再深拷贝一层。
   */
  readVmLiveValues(): Map<string, ScratchValue> {
    const out = new Map<string, ScratchValue>();
    if (!ztna.verify('read')) return out;
    const secureVm = this.channel.getSecureVm();
    if (!secureVm) return out;
    for (const s of secureVm.snapshotVariables()) {
      out.set(s.targetId + '\u0000' + s.id, s.value);
    }
    return out;
  }

  // 页面隐藏（切后台/最小化）时暂停轮询，回到前台自动恢复：后台零轮询开销。
  // 读真实可见性：document.hidden 已被 vm-antidetect 对页面侧伪装为恒 visible，
  // 内部生命周期必须绕过伪装层取真值，否则后台暂停优化失效。
  private onVisibilityChange = (): void => {
    if (trueHidden()) this.pausePolling();
    else if (this.connected) this.startPolling();
  };
}

/** 轻量随机变量 id（不依赖外部命名） */
function uidLike(): string {
  try {
    const a = crypto.getRandomValues(new Uint32Array(3));
    return 'v' + a[0].toString(36) + a[1].toString(36) + a[2].toString(36);
  } catch {
    return 'v' + Math.random().toString(36).slice(2, 12);
  }
}

export type { BridgeStatus, ScratchVariable, VariableValue };
