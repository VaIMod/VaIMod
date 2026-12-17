// ===== 场景/脚本检查器核心（移植并改造自 zBridgeOfCracks v0.2.2 的高级能力） =====
//
// 与参考脚本的区别（对齐 VaIMod 红线）：
//  · 参考脚本的「禁用积木」= 给 block.opcode 追加 `__disabled` 后缀 —— 这正是
//    VaIMod ext-antitamper 方法 10 要还原的**篡改指纹**，两者互斥；
//    因此本模块只做：脚本树只读审计 + 单条脚本触发运行 + **修复**被追加
//    `__disabled` 的积木（只还原能对上 runtime._primitives 真键的 opcode，
//    绝不在认不出时改作品）。
//  · 参考脚本的排行榜提交/刷分不做（数据造假红线）。
//
// 能力清单：
//  ① listSceneTargets     舞台/角色/克隆体 场景清单（位置、属性、体量、脚本计数、DollyPro ID）
//  ② updateSceneTarget    修改选中目标属性（x/y/方向/大小/可见/当前造型/角色改名）
//  ③ removeClone/clearClones  删除克隆体（只允许 isOriginal === false 的目标）
//  ④ insertSprite         从 .sprite3 字节插入角色（vm.addSprite，能力缺失时明确报错）
//  ⑤ listTargetVariables  目标私有变量/列表（克隆体数据查看）
//  ⑥ listTargetScripts    顶层脚本树 + ScratchBlocks 本地化积木标签（zh-cn/en/…/raw）
//  ⑦ runTargetScript      运行单条顶层脚本（runtime._pushThread 优先，startHats 兜底）
//  ⑧ repairTargetBlocks   修复被追加 `__disabled` 的积木 opcode 并 resetCache
//
// 本模块不碰 window / DOM，只拿 vm 引用与 globalThis.ScratchBlocks 的文案表。

import { normalizeValue } from './utils';
import type { ScratchValue } from './types';

// ---------- VM 形状（只声明用到的成员，全部运行时守卫） ----------

interface BlockLike {
  id?: string;
  opcode?: unknown;
  next?: unknown;
  parent?: unknown;
  topLevel?: unknown;
  inputs?: unknown;
  fields?: unknown;
  shadow?: unknown;
}

interface BlocksLike {
  _blocks?: Record<string, BlockLike | undefined>;
  getBlock?: (id: string) => BlockLike | null | undefined;
  resetCache?: () => void;
}

interface TargetLike {
  id?: string;
  isStage?: boolean;
  isOriginal?: boolean;
  x?: unknown;
  y?: unknown;
  direction?: unknown;
  size?: unknown;
  visible?: unknown;
  currentCostume?: unknown;
  layerOrder?: unknown;
  sprite?: { name?: unknown; costumes?: unknown[]; sounds?: unknown[] };
  variables?: Map<string, unknown> | Record<string, unknown>;
  blocks?: BlocksLike;
  getName?: () => string;
  setXY?: (x: number, y: number) => void;
  setDirection?: (d: number) => void;
  setSize?: (s: number) => void;
  setVisible?: (v: boolean) => void;
  setCostume?: (i: number) => void;
  dispose?: () => void;
  DollyPro?: unknown;
}

interface RuntimeLike {
  targets?: TargetLike[];
  _primitives?: Record<string, unknown>;
  _pushThread?: (id: string, target: TargetLike, isTopLevel?: unknown) => void;
  startHats?: (opcode: string, fields?: Record<string, unknown>, target?: TargetLike) => unknown;
  getTargetById?: (id: string) => TargetLike | null | undefined;
  disposeTarget?: (target: TargetLike) => void;
  stopForTarget?: (target: TargetLike) => void;
  requestRedraw?: () => void;
  requestTargetsUpdate?: (target?: TargetLike) => void;
}

export interface SceneVmLike {
  runtime?: RuntimeLike;
  emit?: (name: string, ...args: unknown[]) => void;
  renameSprite?: (targetId: string, newName: string) => unknown;
  addSprite?: (input: unknown) => Promise<unknown> | unknown;
}

// ---------- 对外类型 ----------

export interface SceneTargetInfo {
  id: string;
  name: string;
  isStage: boolean;
  isOriginal: boolean;
  isClone: boolean;
  /** 第三方「多莉」插件克隆体 ID（仅存在 DollyPro 字段且能读出 id 时非空） */
  dollyId: string | null;
  x: number;
  y: number;
  direction: number;
  size: number;
  visible: boolean;
  currentCostume: number;
  costumeCount: number;
  soundCount: number;
  variableCount: number;
  listCount: number;
  scriptCount: number;
  blockCount: number;
  /** opcode 以 `__disabled` 结尾（疑似被篡改/禁用）的积木数 */
  disabledCount: number;
  layerOrder: number;
}

export interface SceneTargetPatch {
  x?: number;
  y?: number;
  direction?: number;
  size?: number;
  visible?: boolean;
  currentCostume?: number;
  /** 角色名（舞台不可改名） */
  name?: string;
}

export interface SceneActionOk {
  ok: boolean;
  error?: string;
}

export interface SceneInsertResult extends SceneActionOk {
  /** 插入后 runtime.targets 新增的目标数 */
  added?: number;
}

export interface SceneVariableInfo {
  id: string;
  name: string;
  kind: 'variable' | 'list';
  value: ScratchValue;
  isCloud: boolean;
}

export interface ScriptBlockLine {
  id: string;
  /** 有效 opcode（含 `__disabled` 后缀） */
  opcode: string;
  /** 去掉 `__disabled` 后的真实 opcode */
  baseOpcode: string;
  label: string;
  depth: number;
  /** 被追加 `__disabled` 后缀 */
  disabled: boolean;
}

export interface ScriptInfo {
  /** 顶层积木 id（也作为运行入口） */
  id: string;
  opcode: string;
  baseOpcode: string;
  title: string;
  blockCount: number;
  disabledCount: number;
  tampered: boolean;
  blocks: ScriptBlockLine[];
}

export interface TargetScriptsInfo {
  targetId: string;
  targetName: string;
  isStage: boolean;
  isClone: boolean;
  scriptCount: number;
  blockCount: number;
  disabledCount: number;
  scripts: ScriptInfo[];
  error?: string;
}

export interface ScriptLocaleOption {
  value: string;
  label: string;
}

// ---------- 基础工具 ----------

const DISABLED_SUFFIX = '__disabled';

function runtimeOf(vm: SceneVmLike | null | undefined): RuntimeLike | null {
  const rt = vm?.runtime;
  return rt && typeof rt === 'object' ? rt : null;
}

function findTarget(rt: RuntimeLike, targetId: string): TargetLike | null {
  const list = rt.targets;
  if (Array.isArray(list)) {
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t && t.id === targetId) return t;
    }
  }
  try {
    const viaApi = rt.getTargetById?.(targetId);
    if (viaApi && typeof viaApi === 'object') return viaApi;
  } catch {
    /* ignore */
  }
  return null;
}

function targetNameOf(t: TargetLike): string {
  if (t.isStage) return '舞台';
  try {
    if (typeof t.getName === 'function') {
      const n = t.getName();
      if (typeof n === 'string' && n) return n;
    }
  } catch {
    /* ignore */
  }
  const sn = t.sprite?.name;
  return typeof sn === 'string' && sn ? sn : String(t.id ?? '');
}

function numOf(v: unknown, d = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function blockTableOf(t: TargetLike): Record<string, BlockLike | undefined> | null {
  const table = t.blocks?._blocks;
  return table && typeof table === 'object' ? table : null;
}

function countTable(table: Record<string, BlockLike | undefined>): {
  blocks: number;
  scripts: number;
  disabled: number;
} {
  let blocks = 0;
  let scripts = 0;
  let disabled = 0;
  for (const id of Object.keys(table)) {
    const blk = table[id];
    if (!blk || typeof blk !== 'object') continue;
    blocks++;
    if (blk.topLevel === true) scripts++;
    const op = blk.opcode;
    if (typeof op === 'string' && op.endsWith(DISABLED_SUFFIX)) disabled++;
  }
  return { blocks, scripts, disabled };
}

function readDollyId(t: TargetLike): string | null {
  const d = t.DollyPro;
  if (!d || typeof d !== 'object') return null;
  const obj = d as Record<string, unknown>;
  for (const k of ['id', 'dollyId', '_id', 'uid', 'cloneId']) {
    const v = obj[k];
    if (typeof v === 'string' && v) return v;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return null;
}

function variableEntries(
  vars: Map<string, unknown> | Record<string, unknown> | undefined,
): Array<[string, Record<string, unknown>]> {
  const out: Array<[string, Record<string, unknown>]> = [];
  if (!vars) return out;
  const push = (id: unknown, value: unknown): void => {
    if (typeof id !== 'string' || !value || typeof value !== 'object') return;
    out.push([id, value as Record<string, unknown>]);
  };
  try {
    if (vars instanceof Map) {
      for (const [id, value] of vars) push(id, value);
    } else {
      for (const id of Object.keys(vars)) push(id, (vars as Record<string, unknown>)[id]);
    }
  } catch {
    /* ignore */
  }
  return out;
}

// ---------- ① 场景清单 ----------

export function listSceneTargets(vm: SceneVmLike | null | undefined): SceneTargetInfo[] {
  const rt = runtimeOf(vm);
  const list = rt?.targets;
  if (!Array.isArray(list)) return [];
  const out: SceneTargetInfo[] = [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t || typeof t !== 'object') continue;
    let values = 0;
    let lists = 0;
    for (const [, v] of variableEntries(t.variables)) {
      if (v.type === 'list' || Array.isArray(v.value)) lists++;
      else values++;
    }
    const table = blockTableOf(t);
    const counts = table ? countTable(table) : { blocks: 0, scripts: 0, disabled: 0 };
    const isStage = Boolean(t.isStage);
    const isOriginal = t.isOriginal !== false;
    out.push({
      id: String(t.id ?? ''),
      name: targetNameOf(t),
      isStage,
      isOriginal,
      isClone: !isStage && !isOriginal,
      dollyId: readDollyId(t),
      x: numOf(t.x),
      y: numOf(t.y),
      direction: numOf(t.direction),
      size: numOf(t.size, 100),
      visible: t.visible !== false,
      currentCostume: Math.max(0, Math.floor(numOf(t.currentCostume))),
      costumeCount: Array.isArray(t.sprite?.costumes) ? t.sprite!.costumes!.length : 0,
      soundCount: Array.isArray(t.sprite?.sounds) ? t.sprite!.sounds!.length : 0,
      variableCount: values,
      listCount: lists,
      scriptCount: counts.scripts,
      blockCount: counts.blocks,
      disabledCount: counts.disabled,
      layerOrder: numOf(t.layerOrder),
    });
  }
  // 舞台在前，其余按 layerOrder 降序（编辑器图层顺序：数值越大越靠前）
  out.sort((a, b) => {
    if (a.isStage !== b.isStage) return a.isStage ? -1 : 1;
    return b.layerOrder - a.layerOrder;
  });
  return out;
}

// ---------- ② 修改目标属性 ----------

function requestUiRefresh(vm: SceneVmLike | null | undefined, rt: RuntimeLike, t: TargetLike): void {
  try {
    rt.requestRedraw?.();
  } catch {
    /* ignore */
  }
  try {
    rt.requestTargetsUpdate?.(t);
  } catch {
    /* ignore */
  }
  try {
    vm?.emit?.('targetsUpdate');
  } catch {
    /* ignore */
  }
}

/**
 * 修改目标属性（x/y/方向/大小/可见/当前造型/角色名）。
 * 先整包校验再应用；数值越界（大小 5..500、造型索引越界、非有限数）直接拒绝不写。
 */
export function updateSceneTarget(
  vm: SceneVmLike | null | undefined,
  targetId: string,
  patch: SceneTargetPatch,
): SceneActionOk {
  const rt = runtimeOf(vm);
  if (!rt) return { ok: false, error: 'VM 未就绪' };
  const t = findTarget(rt, targetId);
  if (!t) return { ok: false, error: '目标不存在或已销毁' };
  if (!patch || typeof patch !== 'object') return { ok: false, error: '参数无效' };

  const costumeCount = Array.isArray(t.sprite?.costumes) ? t.sprite!.costumes!.length : 0;
  let newName: string | undefined;
  if (patch.name !== undefined) {
    if (t.isStage) return { ok: false, error: '舞台不可改名' };
    const n = String(patch.name).trim();
    if (!n) return { ok: false, error: '角色名不能为空' };
    if (n.length > 100) return { ok: false, error: '角色名过长（最多 100 字符）' };
    newName = n;
  }
  if (patch.x !== undefined && !(typeof patch.x === 'number' && Number.isFinite(patch.x))) {
    return { ok: false, error: 'x 坐标需要有限数字' };
  }
  if (patch.y !== undefined && !(typeof patch.y === 'number' && Number.isFinite(patch.y))) {
    return { ok: false, error: 'y 坐标需要有限数字' };
  }
  if (patch.direction !== undefined && !(typeof patch.direction === 'number' && Number.isFinite(patch.direction))) {
    return { ok: false, error: '方向需要有限数字' };
  }
  let newSize: number | undefined;
  if (patch.size !== undefined) {
    if (!(typeof patch.size === 'number' && Number.isFinite(patch.size))) {
      return { ok: false, error: '大小需要有限数字' };
    }
    newSize = Math.min(500, Math.max(5, patch.size));
  }
  let newCostume: number | undefined;
  if (patch.currentCostume !== undefined) {
    if (!(typeof patch.currentCostume === 'number' && Number.isFinite(patch.currentCostume))) {
      return { ok: false, error: '造型索引需要数字' };
    }
    const idx = Math.floor(patch.currentCostume);
    if (costumeCount <= 0 || idx < 0 || idx >= costumeCount) {
      return { ok: false, error: `造型索引越界（0..${Math.max(0, costumeCount - 1)}）` };
    }
    newCostume = idx;
  }
  if (patch.visible !== undefined && typeof patch.visible !== 'boolean') {
    return { ok: false, error: '可见性需要布尔值' };
  }

  let error: string | undefined;
  // 角色改名：优先 vm.renameSprite（官方 API，会同步 GUI/目标名）
  if (newName !== undefined && newName !== targetNameOf(t)) {
    try {
      if (typeof vm?.renameSprite === 'function') {
        const res = vm.renameSprite(targetId, newName);
        if (res === false) error = '重命名失败';
      } else if (t.sprite) {
        t.sprite.name = newName;
      } else {
        error = '当前 VM 不支持重命名';
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  const curX = numOf(t.x);
  const curY = numOf(t.y);
  const wantXY =
    (patch.x !== undefined && patch.x !== curX) || (patch.y !== undefined && patch.y !== curY);
  if (wantXY) {
    const nx = patch.x ?? curX;
    const ny = patch.y ?? curY;
    try {
      if (typeof t.setXY === 'function') t.setXY(nx, ny);
      else {
        t.x = nx;
        t.y = ny;
      }
    } catch (e) {
      error = error ?? (e instanceof Error ? e.message : String(e));
    }
  }
  if (patch.direction !== undefined && patch.direction !== numOf(t.direction)) {
    try {
      if (typeof t.setDirection === 'function') t.setDirection(patch.direction);
      else t.direction = patch.direction;
    } catch (e) {
      error = error ?? (e instanceof Error ? e.message : String(e));
    }
  }
  if (newSize !== undefined) {
    try {
      if (typeof t.setSize === 'function') t.setSize(newSize);
      else t.size = newSize;
    } catch (e) {
      error = error ?? (e instanceof Error ? e.message : String(e));
    }
  }
  if (patch.visible !== undefined && patch.visible !== (t.visible !== false)) {
    try {
      if (typeof t.setVisible === 'function') t.setVisible(patch.visible);
      else t.visible = patch.visible;
    } catch (e) {
      error = error ?? (e instanceof Error ? e.message : String(e));
    }
  }
  if (newCostume !== undefined) {
    try {
      if (typeof t.setCostume === 'function') t.setCostume(newCostume);
      else t.currentCostume = newCostume;
    } catch (e) {
      error = error ?? (e instanceof Error ? e.message : String(e));
    }
  }
  requestUiRefresh(vm, rt, t);
  return error ? { ok: false, error } : { ok: true };
}

// ---------- ③ 删除克隆体 ----------

/** 删除单个克隆体（仅 isOriginal === false 且非舞台）。 */
export function removeClone(vm: SceneVmLike | null | undefined, targetId: string): SceneActionOk {
  const rt = runtimeOf(vm);
  const targets = rt?.targets;
  if (!rt || !Array.isArray(targets)) return { ok: false, error: 'VM 未就绪' };
  const t = findTarget(rt, targetId);
  if (!t) return { ok: false, error: '目标不存在或已销毁' };
  if (t.isStage) return { ok: false, error: '舞台不可删除' };
  if (t.isOriginal !== false) return { ok: false, error: '只能删除克隆体（原始角色不可删除）' };

  let tried = false;
  try {
    if (typeof rt.disposeTarget === 'function') {
      rt.disposeTarget(t);
      tried = true;
    }
  } catch {
    /* 继续尝试下一个路径 */
  }
  if (!tried) {
    try {
      if (typeof t.dispose === 'function') {
        t.dispose();
        tried = true;
      }
    } catch {
      /* ignore */
    }
  }
  // 核对是否真的从 runtime.targets 摘除；未摘除则停止线程 + 手动移除（兜底）
  let stillThere = false;
  for (let i = 0; i < targets.length; i++) {
    if (targets[i] === t) {
      stillThere = true;
      break;
    }
  }
  if (stillThere) {
    try {
      rt.stopForTarget?.(t);
    } catch {
      /* ignore */
    }
    for (let i = targets.length - 1; i >= 0; i--) {
      if (targets[i] === t) targets.splice(i, 1);
    }
  }
  let gone = true;
  for (let i = 0; i < targets.length; i++) {
    if (targets[i] === t) {
      gone = false;
      break;
    }
  }
  requestUiRefresh(vm, rt, t);
  return gone ? { ok: true } : { ok: false, error: '克隆体删除失败（VM 未允许移除）' };
}

/** 清理全部克隆体，返回删除成功数。 */
export function clearClones(vm: SceneVmLike | null | undefined): number {
  const rt = runtimeOf(vm);
  const targets = rt?.targets;
  if (!rt || !Array.isArray(targets)) return 0;
  const clones: string[] = [];
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    if (t && !t.isStage && t.isOriginal === false && typeof t.id === 'string') clones.push(t.id);
  }
  let n = 0;
  for (const id of clones) {
    if (removeClone(vm, id).ok) n++;
  }
  return n;
}

// ---------- ④ 插入角色（.sprite3） ----------

/** 从 .sprite3 / .sprite2 字节插入角色。VM 缺少 addSprite() 时明确报错。 */
export async function insertSprite(
  vm: SceneVmLike | null | undefined,
  bytes: ArrayBuffer | Uint8Array,
  _fileName?: string,
): Promise<SceneInsertResult> {
  const rt = runtimeOf(vm);
  if (!vm || !rt) return { ok: false, error: 'VM 未就绪' };
  if (typeof vm.addSprite !== 'function') return { ok: false, error: '当前 VM 不支持 addSprite()' };
  let input: ArrayBuffer | string;
  if (bytes instanceof ArrayBuffer) input = bytes;
  else if (ArrayBuffer.isView(bytes)) {
    const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    input = copy.buffer;
  } else {
    return { ok: false, error: '无效的 .sprite3 数据' };
  }
  const before = Array.isArray(rt.targets) ? rt.targets.length : 0;
  try {
    await vm.addSprite(input);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  try {
    rt.requestRedraw?.();
    rt.requestTargetsUpdate?.();
    vm.emit?.('targetsUpdate');
  } catch {
    /* ignore */
  }
  const after = Array.isArray(rt.targets) ? rt.targets.length : before;
  return { ok: true, added: Math.max(0, after - before) };
}

// ---------- ⑤ 目标私有变量 ----------

/** 读取指定目标（含克隆体）的私有变量/列表。 */
export function listTargetVariables(
  vm: SceneVmLike | null | undefined,
  targetId: string,
): SceneVariableInfo[] {
  const rt = runtimeOf(vm);
  if (!rt) return [];
  const t = findTarget(rt, targetId);
  if (!t) return [];
  const out: SceneVariableInfo[] = [];
  for (const [id, v] of variableEntries(t.variables)) {
    const name = typeof v.name === 'string' ? v.name : id;
    const isList = v.type === 'list' || Array.isArray(v.value);
    let value: ScratchValue;
    try {
      value = normalizeValue(v.value);
    } catch {
      value = String(v.value ?? '');
    }
    out.push({
      id,
      name,
      kind: isList ? 'list' : 'variable',
      value,
      isCloud: Boolean(v.isCloud),
    });
  }
  return out;
}

// ---------- 积木标签本地化（ScratchBlocks 文案表 + %n 占位替换） ----------

interface ScratchBlocksLike {
  ScratchMsgs?: {
    currentLocale?: string;
    locales?: Record<string, Record<string, string>>;
  };
}

function scratchMsgs(): ScratchBlocksLike['ScratchMsgs'] | null {
  try {
    const g = globalThis as unknown as { ScratchBlocks?: ScratchBlocksLike; scratchBlocks?: ScratchBlocksLike };
    const sb = g.ScratchBlocks ?? g.scratchBlocks;
    return sb?.ScratchMsgs ?? null;
  } catch {
    return null;
  }
}

/** 可用语言下拉项（末尾追加「原始 opcode」）。 */
export function scriptLocales(): ScriptLocaleOption[] {
  const names: Record<string, string> = {
    'zh-cn': '简体中文',
    en: 'English',
    es: 'Español',
    ru: 'Русский',
    uk: 'Українська',
    ms: 'Bahasa Melayu',
  };
  const out: ScriptLocaleOption[] = [];
  let keys: string[] = [];
  try {
    const locales = scratchMsgs()?.locales;
    if (locales) keys = Object.keys(locales);
  } catch {
    /* ignore */
  }
  if (keys.length === 0) keys = ['zh-cn', 'en'];
  for (const k of keys) out.push({ value: k, label: names[k] ?? k });
  out.push({ value: 'raw', label: '原始 opcode' });
  return out;
}

/** 默认语言：ScratchBlocks 当前语言（若在可选列表里）→ zh-cn → 第一个可用语言。 */
export function defaultScriptLocale(): string {
  let cur = '';
  try {
    cur = String(scratchMsgs()?.currentLocale ?? '');
  } catch {
    /* ignore */
  }
  const keys = scriptLocales()
    .map((l) => l.value)
    .filter((v) => v !== 'raw');
  if (cur && keys.includes(cur)) return cur;
  if (keys.includes('zh-cn')) return 'zh-cn';
  return keys[0] ?? 'raw';
}

function fieldValues(fields: unknown): string[] {
  if (!fields || typeof fields !== 'object') return [];
  const out: string[] = [];
  for (const f of Object.values(fields as Record<string, unknown>)) {
    let v: unknown = f;
    if (f && typeof f === 'object' && 'value' in (f as Record<string, unknown>)) {
      v = (f as Record<string, unknown>).value;
    }
    if (v === undefined || v === null || v === '' || v === false) continue;
    out.push(String(v));
  }
  return out;
}

/** 输入槽里的内联字面量（[1, [4, '10']] / [3, [12, 'text', 'id'], …]；积木引用与 SUBSTACK 不算） */
function inputLiterals(inputs: unknown): string[] {
  if (!inputs || typeof inputs !== 'object') return [];
  const out: string[] = [];
  try {
    for (const [key, input] of Object.entries(inputs as Record<string, unknown>)) {
      if (key.startsWith('SUBSTACK')) continue;
      if (!Array.isArray(input)) continue;
      const first = input[1];
      if (!Array.isArray(first)) continue;
      const lit = first[1];
      if (typeof lit === 'string' || typeof lit === 'number' || typeof lit === 'boolean') {
        if (lit !== '') out.push(String(lit));
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}

/** 把 opcode + fields + 内联输入字面量渲染为可读积木标签（无文案时回退 opcode + 值）。 */
export function localizeBlockLabel(
  opcode: string,
  fields: unknown,
  locale: string,
  inputs?: unknown,
): string {
  const base = opcode.endsWith(DISABLED_SUFFIX)
    ? opcode.slice(0, opcode.length - DISABLED_SUFFIX.length)
    : opcode;
  if (locale === 'raw') return base;
  const values = [...fieldValues(fields), ...inputLiterals(inputs)];
  let msg = '';
  try {
    const locales = scratchMsgs()?.locales;
    const dict = locales?.[locale] ?? locales?.['zh-cn'];
    if (dict) {
      msg = dict[base.toUpperCase()] ?? dict[base] ?? '';
    }
  } catch {
    msg = '';
  }
  if (!msg) {
    return values.length ? `${base} ${values.join(' ')}` : base;
  }
  if (/%\d+/.test(msg)) {
    let i = 0;
    return msg.replace(/%\d+/g, () => values[i++] ?? '').trim();
  }
  if (values.length) return `${msg} ${values.join(' ')}`;
  return msg.trim();
}

// ---------- ⑥ 脚本树 ----------

function pickInputBlockId(value: unknown, has: (id: string) => boolean): string | null {
  if (typeof value === 'string') return has(value) ? value : null;
  if (!Array.isArray(value)) return null;
  // 常见形态：[2, 'blockId'] / [3, 'blockId', 'shadowId'] / [1, 'shadowId'] /
  //          [3, [12, 'text', 'id'], [10, '']]
  for (let i = 1; i < value.length; i++) {
    const e = value[i];
    if (typeof e === 'string') {
      if (has(e)) return e;
    } else if (Array.isArray(e)) {
      const inner = pickInputBlockId(e, has);
      if (inner) return inner;
    }
  }
  return null;
}

function buildScriptLines(
  getBlock: (id: string) => BlockLike | null | undefined,
  rootId: string,
  locale: string,
): ScriptBlockLine[] {
  const has = (id: string): boolean => {
    const b = getBlock(id);
    return Boolean(b && typeof b === 'object');
  };
  const lines: ScriptBlockLine[] = [];
  const seen = new Set<string>();
  const stack: Array<{ id: string; depth: number }> = [{ id: rootId, depth: 0 }];
  while (stack.length > 0) {
    const item = stack.pop()!;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const blk = getBlock(item.id);
    if (!blk) continue;
    const opcode = typeof blk.opcode === 'string' ? blk.opcode : '';
    const disabled = opcode.endsWith(DISABLED_SUFFIX);
    const baseOpcode = disabled ? opcode.slice(0, opcode.length - DISABLED_SUFFIX.length) : opcode;
    lines.push({
      id: item.id,
      opcode,
      baseOpcode,
      label: localizeBlockLabel(opcode, blk.fields, locale, blk.inputs),
      depth: item.depth,
      disabled,
    });
    // 收集输入里的子积木（SUBSTACK/SUBSTACK2 及嵌在槽位里的 reporter）
    const children: Array<{ id: string; depth: number }> = [];
    if (blk.inputs && typeof blk.inputs === 'object') {
      const inputs = blk.inputs as Record<string, unknown>;
      for (const key of Object.keys(inputs)) {
        const childId = pickInputBlockId(inputs[key], has);
        if (childId) children.push({ id: childId, depth: item.depth + 1 });
      }
    }
    // LIFO：先压 next（同层），再逆序压 children → 先显示嵌套子积木、再继续下一条语句
    const nextId = typeof blk.next === 'string' && blk.next ? blk.next : '';
    if (nextId) stack.push({ id: nextId, depth: item.depth });
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return lines;
}

/** 枚举指定目标的全部顶层脚本（带积木树与本地化标签）。 */
export function listTargetScripts(
  vm: SceneVmLike | null | undefined,
  targetId: string,
  locale?: string,
): TargetScriptsInfo {
  const rt = runtimeOf(vm);
  const empty: TargetScriptsInfo = {
    targetId,
    targetName: '',
    isStage: false,
    isClone: false,
    scriptCount: 0,
    blockCount: 0,
    disabledCount: 0,
    scripts: [],
  };
  if (!rt) return { ...empty, error: 'VM 未就绪' };
  const t = findTarget(rt, targetId);
  if (!t) return { ...empty, error: '目标不存在或已销毁' };
  const table = blockTableOf(t);
  const targetName = targetNameOf(t);
  const isStage = Boolean(t.isStage);
  const isClone = !isStage && t.isOriginal === false;
  if (!table) {
    return { ...empty, targetName, isStage, isClone };
  }
  const loc = locale || defaultScriptLocale();
  const getBlock =
    typeof t.blocks?.getBlock === 'function'
      ? (id: string): BlockLike | null | undefined => {
          try {
            return t.blocks!.getBlock!(id);
          } catch {
            return table[id];
          }
        }
      : (id: string): BlockLike | null | undefined => table[id];

  let totalBlocks = 0;
  let disabledTotal = 0;
  const scripts: ScriptInfo[] = [];
  for (const id of Object.keys(table)) {
    const blk = table[id];
    if (!blk || typeof blk !== 'object') continue;
    const opcode = typeof blk.opcode === 'string' ? blk.opcode : '';
    if (opcode.endsWith(DISABLED_SUFFIX)) disabledTotal++;
    totalBlocks++;
    if (blk.topLevel !== true) continue;
    const baseOpcode = opcode.endsWith(DISABLED_SUFFIX)
      ? opcode.slice(0, opcode.length - DISABLED_SUFFIX.length)
      : opcode;
    const blocks = buildScriptLines(getBlock, id, loc);
    let disabledCount = 0;
    for (const b of blocks) if (b.disabled) disabledCount++;
    scripts.push({
      id,
      opcode,
      baseOpcode,
      title: localizeBlockLabel(opcode, blk.fields, loc, blk.inputs),
      blockCount: blocks.length,
      disabledCount,
      tampered: disabledCount > 0,
      blocks,
    });
  }
  return {
    targetId,
    targetName,
    isStage,
    isClone,
    scriptCount: scripts.length,
    blockCount: totalBlocks,
    disabledCount: disabledTotal,
    scripts,
  };
}

// ---------- ⑦ 运行单条顶层脚本 ----------

/** 手动触发一条顶层脚本（调试用途）。 */
export function runTargetScript(
  vm: SceneVmLike | null | undefined,
  targetId: string,
  blockId: string,
): SceneActionOk {
  const rt = runtimeOf(vm);
  if (!rt) return { ok: false, error: 'VM 未就绪' };
  const t = findTarget(rt, targetId);
  if (!t) return { ok: false, error: '目标不存在或已销毁' };
  const table = blockTableOf(t);
  const blk = table?.[blockId];
  if (!blk || typeof blk !== 'object') return { ok: false, error: '积木不存在' };
  if (blk.topLevel !== true) return { ok: false, error: '只能运行顶层脚本' };
  const opcode = typeof blk.opcode === 'string' ? blk.opcode : '';
  if (!opcode) return { ok: false, error: '积木 opcode 无效' };
  if (opcode.endsWith(DISABLED_SUFFIX)) {
    return { ok: false, error: '该脚本首块处于禁用/失效状态，请先修复篡改' };
  }
  try {
    if (typeof rt._pushThread === 'function') {
      rt._pushThread(blockId, t, true);
      return { ok: true };
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // 继续尝试 startHats 兜底
    if (typeof rt.startHats === 'function') {
      try {
        const fields: Record<string, unknown> = {};
        if (blk.fields && typeof blk.fields === 'object') {
          for (const [k, f] of Object.entries(blk.fields as Record<string, unknown>)) {
            const v = f && typeof f === 'object' && 'value' in (f as Record<string, unknown>)
              ? (f as Record<string, unknown>).value
              : f;
            if (v !== undefined) fields[k] = v;
          }
        }
        rt.startHats(opcode, fields, t);
        return { ok: true };
      } catch (e2) {
        return { ok: false, error: e2 instanceof Error ? e2.message : String(e2) };
      }
    }
    return { ok: false, error: msg };
  }
  // 无 _pushThread：退化到 startHats（按 opcode+字段 触发该角色同类帽子）
  if (typeof rt.startHats === 'function') {
    try {
      const fields: Record<string, unknown> = {};
      if (blk.fields && typeof blk.fields === 'object') {
        for (const [k, f] of Object.entries(blk.fields as Record<string, unknown>)) {
          const v = f && typeof f === 'object' && 'value' in (f as Record<string, unknown>)
            ? (f as Record<string, unknown>).value
            : f;
          if (v !== undefined) fields[k] = v;
        }
      }
      rt.startHats(opcode, fields, t);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { ok: false, error: '当前 VM 不支持运行脚本（缺少 _pushThread / startHats）' };
}

// ---------- ⑧ 修复被追加 `__disabled` 的积木 ----------

/** 去掉后缀后的原 opcode 必须能对上 _primitives 真键才允许还原（与 ext-antitamper 同口径）。 */
function resolveBaseOpcode(prims: Record<string, unknown>, base: string): string | null {
  if (!base) return null;
  if (Object.prototype.hasOwnProperty.call(prims, base)) return base;
  const suffix = `_${base}`;
  let hit: string | null = null;
  let count = 0;
  for (const key of Object.keys(prims)) {
    if (!key.endsWith(suffix)) continue;
    count++;
    if (count > 1) return null;
    hit = key;
  }
  return hit;
}

/** 修复指定目标（或全部目标）被追加 `__disabled` 的积木 opcode，返回还原条数。 */
export function repairTargetBlocks(vm: SceneVmLike | null | undefined, targetId?: string): number {
  const rt = runtimeOf(vm);
  if (!rt) return 0;
  const prims = rt._primitives;
  if (!prims || typeof prims !== 'object') return 0;
  const list = Array.isArray(rt.targets) ? rt.targets : [];
  const scope = targetId ? list.filter((t) => t && t.id === targetId) : list;
  let healed = 0;
  for (const t of scope) {
    if (!t || typeof t !== 'object') continue;
    const table = blockTableOf(t);
    if (!table) continue;
    let changed = 0;
    for (const id of Object.keys(table)) {
      const blk = table[id];
      const op = blk?.opcode;
      if (typeof op !== 'string' || !op.endsWith(DISABLED_SUFFIX)) continue;
      const base = op.slice(0, op.length - DISABLED_SUFFIX.length);
      const resolved = resolveBaseOpcode(prims, base);
      if (!resolved) continue;
      try {
        blk!.opcode = resolved;
        changed++;
      } catch {
        /* ignore */
      }
    }
    if (changed > 0) {
      healed += changed;
      try {
        t.blocks?.resetCache?.();
      } catch {
        /* ignore */
      }
    }
  }
  if (healed > 0) {
    try {
      rt.requestRedraw?.();
    } catch {
      /* ignore */
    }
  }
  return healed;
}
