/**
 * 场景 / 脚本检查器专项探针（v47）—— 覆盖 zBridgeOfCracks 高级能力移植后的核心逻辑。
 *
 * 编译真实源码 src/core/scene-audit.ts（不手复制实现），用内存桩 VM 逐条断言：
 *   S1  场景清单：舞台在前、字段/统计（变量/列表/脚本/积木/__disabled/DollyPro ID）
 *   S2  修改属性：x/y/setXY、方向、大小（5..500 钳制）、可见、造型、角色改名
 *   S3  参数拒绝：NaN / 造型越界 / 空名 / 舞台改名 / 未知目标 → 均不写入
 *   S4  删除克隆体：拒绝原始角色与舞台；disposeTarget 路径与 dispose 兜底路径
 *   S5  清理全部克隆体：只删克隆体
 *   S6  插入角色：Uint8Array → ArrayBuffer、added 计数、缺 addSprite 明确报错
 *   S7  目标私有变量：Map / 对象两种存储、列表识别
 *   S8  脚本树：顶层脚本枚举、SUBSTACK/输入子积木深度、本地化标签（%n 占位）、
 *       __disabled 高亮与计数、raw 语言
 *   S9  运行脚本：_pushThread(blockId, target, true)、非顶层拒绝、首块失效拒绝、
 *       startHats 兜底
 *   S10 修复篡改：只还原能对上 _primitives 真键（含唯一后缀匹配）的积木，
 *       认不出的不动，resetCache 被调用
 *
 * 用法：node scripts/probe-scene-audit.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const TMP = path.join(ROOT, '.probe-tmp-scene');

function build() {
  const tsconfig = {
    compilerOptions: {
      target: 'ES2020',
      module: 'commonjs',
      moduleResolution: 'node',
      esModuleInterop: true,
      skipLibCheck: true,
      strict: true,
      outDir: path.join(TMP, 'js'),
      rootDir: path.join(ROOT, 'src'),
    },
    files: [path.join(ROOT, 'src', 'core', 'scene-audit.ts')],
  };
  mkdirSync(TMP, { recursive: true });
  const cfg = path.join(TMP, 'tsconfig.json');
  writeFileSync(cfg, JSON.stringify(tsconfig), 'utf8');
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(process.execPath, [tsc, '-p', cfg], { cwd: ROOT, stdio: 'inherit' });
  writeFileSync(path.join(TMP, 'js', 'package.json'), JSON.stringify({ type: 'commonjs' }), 'utf8');
}

const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: Boolean(cond), detail });
  if (!cond) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
const failures = [];

function makeVm() {
  const prims = {
    data_setvariableto: () => {},
    operator_add: () => {},
    event_whenflagclicked: () => {},
    control_forever: () => {},
    looks_say: () => {},
    ExtA_foo: () => {},
  };
  const stage = {
    id: 'stage',
    isStage: true,
    isOriginal: true,
    x: 0,
    y: 0,
    direction: 90,
    size: 100,
    visible: true,
    currentCostume: 0,
    layerOrder: 0,
    sprite: { name: 'Stage', costumes: [{}, {}], sounds: [] },
    variables: { v_stage: { name: '全局', value: 1, type: 'variable' } },
    blocks: { _blocks: {} },
    getName() {
      return 'Stage';
    },
  };
  const sprite = {
    id: 's1',
    isStage: false,
    isOriginal: true,
    x: 10,
    y: -20,
    direction: 45,
    size: 80,
    visible: true,
    currentCostume: 0,
    layerOrder: 2,
    sprite: { name: '猫', costumes: [{}, {}, {}], sounds: [{}] },
    variables: new Map([
      ['var_score', { name: '分数', value: 5, type: 'variable' }],
      ['list_items', { name: '清单', value: ['a', 'b'], type: 'list' }],
    ]),
    blocks: {
      _blocks: {
        h1: { id: 'h1', opcode: 'event_whenflagclicked', topLevel: true, next: 'b1', fields: {}, inputs: {} },
        b1: {
          id: 'b1',
          opcode: 'data_setvariableto',
          topLevel: false,
          next: 'b2',
          fields: { VARIABLE: { value: '分数', name: 'VARIABLE', id: 'var_score' } },
          inputs: { VALUE: [1, [10, '10']] },
        },
        b2: {
          id: 'b2',
          opcode: 'control_forever',
          topLevel: false,
          next: null,
          inputs: { SUBSTACK: [2, 'b3'] },
        },
        b3: { id: 'b3', opcode: 'looks_say', topLevel: false, next: null, fields: {}, inputs: {} },
        h2: { id: 'h2', opcode: 'event_whenflagclicked__disabled', topLevel: true, next: 'b4', fields: {}, inputs: {} },
        b4: { id: 'b4', opcode: 'operator_add__disabled', topLevel: false, next: null, fields: {}, inputs: {} },
        orphan: { id: 'orphan', opcode: 'data_setvariableto', topLevel: false, next: null, fields: {}, inputs: {} },
      },
      resetCache() {
        this.resetCalls = (this.resetCalls || 0) + 1;
      },
    },
    getName() {
      return '猫';
    },
    setXY(x, y) {
      this.x = x;
      this.y = y;
    },
    setDirection(d) {
      this.direction = d;
    },
    setSize(s) {
      this.size = s;
    },
    setVisible(v) {
      this.visible = v;
    },
    setCostume(i) {
      this.currentCostume = i;
    },
  };
  const clone = {
    id: 'c1',
    isStage: false,
    isOriginal: false,
    x: 1,
    y: 2,
    direction: 90,
    size: 100,
    visible: true,
    currentCostume: 0,
    layerOrder: 3,
    DollyPro: { id: 'dolly-7' },
    sprite: { name: '猫', costumes: [{}, {}, {}], sounds: [{}] },
    variables: { var_clone: { name: '私有', value: 'x', type: 'variable' } },
    blocks: { _blocks: {} },
    getName() {
      return '猫';
    },
    dispose() {
      const i = runtime.targets.indexOf(this);
      if (i >= 0) runtime.targets.splice(i, 1);
    },
  };
  const runtime = {
    targets: [sprite, clone, stage],
    _primitives: prims,
    _pushThread(id, target, isTopLevel) {
      runtime.pushed.push({ id, target, isTopLevel });
    },
    pushed: [],
    startHats(opcode, fields, target) {
      runtime.started.push({ opcode, fields, target });
    },
    started: [],
    disposeCalls: 0,
    disposeTarget(t) {
      runtime.disposeCalls++;
      const i = runtime.targets.indexOf(t);
      if (i >= 0) runtime.targets.splice(i, 1);
    },
    requestRedraw() {
      runtime.redraw = (runtime.redraw || 0) + 1;
    },
    requestTargetsUpdate() {
      runtime.updated = (runtime.updated || 0) + 1;
    },
  };
  const vm = {
    runtime,
    emitted: [],
    emit(name) {
      vm.emitted.push(name);
    },
    renameSprite(id, name) {
      if (!name) return false;
      sprite.sprite.name = name;
      return true;
    },
    async addSprite(input) {
      if (!(input instanceof ArrayBuffer)) throw new Error('addSprite 需要 ArrayBuffer');
      vm.added.push(input);
      runtime.targets.push({ id: `new${runtime.targets.length}`, isOriginal: true, sprite: { name: '新角色' }, blocks: { _blocks: {} }, variables: {} });
    },
    added: [],
  };
  return { vm, runtime, stage, sprite, clone, prims };
}

async function main() {
  build();
  const mod = await import(`file://${path.join(TMP, 'js', 'core', 'scene-audit.js').replace(/\\/g, '/')}`);
  // 假 ScratchBlocks 文案表
  globalThis.ScratchBlocks = {
    ScratchMsgs: {
      currentLocale: 'zh-cn',
      locales: {
        'zh-cn': {
          EVENT_WHENFLAGCLICKED: '当绿旗被点击',
          DATA_SETVARIABLETO: '将 %1 设为 %2',
          CONTROL_FOREVER: '重复执行',
          LOOKS_SAY: '说 %1',
          OPERATOR_ADD: '(%1) + (%2)',
        },
        en: { EVENT_WHENFLAGCLICKED: 'when green flag clicked' },
      },
    },
  };

  // ---------- S1 场景清单 ----------
  {
    const { vm, clone } = makeVm();
    const list = mod.listSceneTargets(vm);
    check('S1-1 目标数=3', list.length === 3, `got ${list.length}`);
    check('S1-2 舞台排第一', list[0].isStage === true && list[0].name === '舞台');
    const sprite = list.find((t) => t.id === 's1');
    check('S1-3 角色字段', sprite.x === 10 && sprite.y === -20 && sprite.direction === 45 && sprite.size === 80 && sprite.visible === true);
    check('S1-4 角色统计', sprite.variableCount === 1 && sprite.listCount === 1 && sprite.costumeCount === 3 && sprite.soundCount === 1, JSON.stringify(sprite));
    check('S1-5 脚本/积木/篡改计数', sprite.scriptCount === 2 && sprite.blockCount === 7 && sprite.disabledCount === 2, `${sprite.scriptCount}/${sprite.blockCount}/${sprite.disabledCount}`);
    check('S1-6 克隆体标记', list.find((t) => t.id === 'c1').isClone === true && list.find((t) => t.id === 'c1').isOriginal === false);
    check('S1-7 DollyPro ID', list.find((t) => t.id === 'c1').dollyId === 'dolly-7');
    check('S1-8 克隆体变量计数', list.find((t) => t.id === 'c1').variableCount === 1);
    // 空/缺 VM 不抛
    check('S1-9 无 VM 返回空', Array.isArray(mod.listSceneTargets(null)) && mod.listSceneTargets(null).length === 0);
    void clone;
  }

  // ---------- S2 修改属性 ----------
  {
    const { vm, sprite } = makeVm();
    const r = mod.updateSceneTarget(vm, 's1', { x: 100, y: 200, direction: -90, size: 999, visible: false, currentCostume: 2 });
    check('S2-1 修改成功', r.ok === true, JSON.stringify(r));
    check('S2-2 坐标生效', sprite.x === 100 && sprite.y === 200);
    check('S2-3 方向/可见/造型生效', sprite.direction === -90 && sprite.visible === false && sprite.currentCostume === 2);
    check('S2-4 大小钳制到 500', sprite.size === 500, String(sprite.size));
    const r2 = mod.updateSceneTarget(vm, 's1', { size: 1 });
    check('S2-5 大小下限 5', r2.ok === true && sprite.size === 5, String(sprite.size));
    const r3 = mod.updateSceneTarget(vm, 's1', { name: '新猫' });
    check('S2-6 改名走 renameSprite', r3.ok === true && sprite.sprite.name === '新猫');
    // 无 setXY 的极简目标：走字段直写
    const bare = { id: 'bare', isStage: false, isOriginal: true, x: 1, y: 2, direction: 90, size: 100, visible: true, currentCostume: 0, sprite: { name: 'b', costumes: [{}] }, blocks: { _blocks: {} }, variables: {} };
    vm.runtime.targets.push(bare);
    const r4 = mod.updateSceneTarget(vm, 'bare', { x: 7, y: 8, direction: 30 });
    check('S2-7 极简目标字段直写', r4.ok === true && bare.x === 7 && bare.y === 8 && bare.direction === 30);
  }

  // ---------- S3 参数拒绝 ----------
  {
    const { vm, sprite } = makeVm();
    const snap = JSON.stringify({ x: sprite.x, y: sprite.y, d: sprite.direction, s: sprite.size, v: sprite.visible, c: sprite.currentCostume, n: sprite.sprite.name });
    const bad = [
      mod.updateSceneTarget(vm, 's1', { x: Number.NaN }),
      mod.updateSceneTarget(vm, 's1', { y: Infinity }),
      mod.updateSceneTarget(vm, 's1', { direction: Number.NaN }),
      mod.updateSceneTarget(vm, 's1', { currentCostume: 3 }),
      mod.updateSceneTarget(vm, 's1', { currentCostume: -1 }),
      mod.updateSceneTarget(vm, 's1', { currentCostume: 1.5e9 }),
      mod.updateSceneTarget(vm, 's1', { name: '   ' }),
      mod.updateSceneTarget(vm, 'stage', { name: 'X' }),
      mod.updateSceneTarget(vm, 'missing', { x: 1 }),
    ];
    check('S3-1 非法参数全部拒绝', bad.every((r) => r.ok === false && r.error), JSON.stringify(bad));
    const after = JSON.stringify({ x: sprite.x, y: sprite.y, d: sprite.direction, s: sprite.size, v: sprite.visible, c: sprite.currentCostume, n: sprite.sprite.name });
    check('S3-2 被拒后目标零改动', snap === after, `${snap} vs ${after}`);
  }

  // ---------- S4 删除克隆体 ----------
  {
    const { vm, sprite, clone, runtime } = makeVm();
    const rOrig = mod.removeClone(vm, 's1');
    check('S4-1 原始角色拒绝删除', rOrig.ok === false && runtime.targets.includes(sprite));
    const rStage = mod.removeClone(vm, 'stage');
    check('S4-2 舞台拒绝删除', rStage.ok === false && runtime.targets.includes(vm.runtime.targets.find((t) => t.id === 'stage')));
    const rClone = mod.removeClone(vm, 'c1');
    check('S4-3 disposeTarget 路径删除克隆体', rClone.ok === true && !runtime.targets.includes(clone) && runtime.disposeCalls === 1, JSON.stringify(rClone));

    // 无 disposeTarget：target.dispose() 兜底
    const env2 = makeVm();
    delete env2.runtime.disposeTarget;
    const r2 = mod.removeClone(env2.vm, 'c1');
    check('S4-4 dispose 兜底路径', r2.ok === true && !env2.runtime.targets.includes(env2.clone), JSON.stringify(r2));

    // 两条路都不行：手动摘除（仍算成功）
    const env3 = makeVm();
    delete env3.runtime.disposeTarget;
    delete env3.clone.dispose;
    const r3 = mod.removeClone(env3.vm, 'c1');
    check('S4-5 手动摘除兜底', r3.ok === true && !env3.runtime.targets.includes(env3.clone), JSON.stringify(r3));
  }

  // ---------- S5 清理全部克隆体 ----------
  {
    const { vm, runtime } = makeVm();
    // 再加两个克隆体
    for (const id of ['c2', 'c3']) {
      runtime.targets.push({ id, isStage: false, isOriginal: false, sprite: { name: '猫' }, blocks: { _blocks: {} }, variables: {} });
    }
    const n = mod.clearClones(vm);
    const left = runtime.targets.map((t) => t.id).sort().join(',');
    check('S5-1 清理 3 个克隆体且保留原始角色/舞台', n === 3 && left === 's1,stage', `n=${n} left=${left}`);
  }

  // ---------- S6 插入角色 ----------
  {
    const { vm, runtime } = makeVm();
    const bytes = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
    const before = runtime.targets.length;
    const r = await mod.insertSprite(vm, bytes, 'x.sprite3');
    check('S6-1 Uint8Array 插入成功并转 ArrayBuffer', r.ok === true && r.added === 1 && runtime.targets.length === before + 1, JSON.stringify(r));
    check('S6-2 传给 addSprite 的是独立 ArrayBuffer', vm.added.length === 1 && vm.added[0] instanceof ArrayBuffer && new Uint8Array(vm.added[0])[0] === 80 && new Uint8Array(vm.added[0])[6] === 3);
    const r2 = await mod.insertSprite(vm, new ArrayBuffer(4), 'y.sprite3');
    check('S6-3 ArrayBuffer 直传', r2.ok === true);
    const noAdd = { runtime: { targets: [] } };
    const r3 = await mod.insertSprite(noAdd, new ArrayBuffer(1));
    check('S6-4 缺 addSprite 明确报错', r3.ok === false && /addSprite/.test(r3.error || ''), JSON.stringify(r3));
    const badVm = { runtime: { targets: [] }, async addSprite() { throw new Error('坏文件'); } };
    const r4 = await mod.insertSprite(badVm, new ArrayBuffer(1));
    check('S6-5 addSprite 抛错透传', r4.ok === false && r4.error === '坏文件', JSON.stringify(r4));
  }

  // ---------- S7 目标私有变量 ----------
  {
    const { vm } = makeVm();
    const s = mod.listTargetVariables(vm, 's1');
    const names = s.map((v) => `${v.name}:${v.kind}:${JSON.stringify(v.value)}`).join('|');
    check('S7-1 Map 存储变量与列表', s.length === 2 && s[0].name === '分数' && s[0].kind === 'variable' && s[0].value === 5 && s[1].kind === 'list' && Array.isArray(s[1].value) && s[1].value.length === 2, names);
    const c = mod.listTargetVariables(vm, 'c1');
    check('S7-2 克隆体私有变量', c.length === 1 && c[0].name === '私有' && c[0].value === 'x');
    check('S7-3 未知目标空数组', mod.listTargetVariables(vm, 'nope').length === 0);
  }

  // ---------- S8 脚本树 ----------
  {
    const { vm } = makeVm();
    check('S8-0 默认语言=zh-cn', mod.defaultScriptLocale() === 'zh-cn');
    const info = mod.listTargetScripts(vm, 's1');
    check('S8-1 两条顶层脚本', info.scriptCount === 2 && info.scripts.length === 2, `${info.scriptCount}`);
    check('S8-2 积木总数统计', info.blockCount === 7 && info.disabledCount === 2, `${info.blockCount}/${info.disabledCount}`);
    const s1 = info.scripts.find((s) => s.id === 'h1');
    const labels = s1.blocks.map((b) => `${b.depth}:${b.label}:${b.disabled ? 'X' : ''}`).join(' | ');
    check('S8-3 本地化标签（%n 占位替换）', s1.blocks[0].label === '当绿旗被点击' && s1.blocks[1].label === '将 分数 设为 10', labels);
    check('S8-4 SUBSTACK 深度', s1.blocks[2].id === 'b2' && s1.blocks[2].depth === 0 && s1.blocks[3].id === 'b3' && s1.blocks[3].depth === 1, labels);
    check('S8-5 首脚本不含孤儿非顶层块', s1.blockCount === 4 && !s1.blocks.some((b) => b.id === 'orphan'));
    const s2 = info.scripts.find((s) => s.id === 'h2');
    check('S8-6 __disabled 高亮与计数', s2.tampered === true && s2.disabledCount === 2 && s2.blocks[0].disabled === true && s2.blocks[0].label === '当绿旗被点击' && s2.blocks[1].label === '() + ()', s2.blocks.map((b) => b.label).join('|'));
    const raw = mod.listTargetScripts(vm, 's1', 'raw');
    check('S8-7 raw 语言返回原始 opcode', raw.scripts.find((s) => s.id === 'h1').blocks[0].label === 'event_whenflagclicked');
    const en = mod.listTargetScripts(vm, 's1', 'en');
    check('S8-8 其它语言查对应文案表', en.scripts.find((s) => s.id === 'h1').blocks[0].label === 'when green flag clicked');
    const missing = mod.listTargetScripts(vm, 'nope');
    check('S8-9 未知目标返回 error', missing.scriptCount === 0 && typeof missing.error === 'string');
    const locales = mod.scriptLocales();
    check('S8-10 语言列表含 zh-cn/en/raw', locales.some((l) => l.value === 'zh-cn') && locales.some((l) => l.value === 'en') && locales[locales.length - 1].value === 'raw');
  }

  // ---------- S9 运行脚本 ----------
  {
    const { vm, runtime, sprite } = makeVm();
    const r = mod.runTargetScript(vm, 's1', 'h1');
    check('S9-1 _pushThread 参数正确', r.ok === true && runtime.pushed.length === 1 && runtime.pushed[0].id === 'h1' && runtime.pushed[0].target === sprite && runtime.pushed[0].isTopLevel === true, JSON.stringify(runtime.pushed));
    const r2 = mod.runTargetScript(vm, 's1', 'b1');
    check('S9-2 非顶层积木拒绝', r2.ok === false && /顶层/.test(r2.error || ''));
    const r3 = mod.runTargetScript(vm, 's1', 'h2');
    check('S9-3 首块失效拒绝运行', r3.ok === false && runtime.pushed.length === 1, JSON.stringify(r3));
    const r4 = mod.runTargetScript(vm, 's1', 'nope');
    check('S9-4 不存在的积木拒绝', r4.ok === false);

    // 无 _pushThread → startHats 兜底
    const env2 = makeVm();
    delete env2.runtime._pushThread;
    const r5 = mod.runTargetScript(env2.vm, 's1', 'h1');
    check('S9-5 startHats 兜底', r5.ok === true && env2.runtime.started.length === 1 && env2.runtime.started[0].opcode === 'event_whenflagclicked' && env2.runtime.started[0].target === env2.sprite, JSON.stringify(env2.runtime.started));
    // 两者都无 → 明确报错
    const env3 = makeVm();
    delete env3.runtime._pushThread;
    delete env3.runtime.startHats;
    const r6 = mod.runTargetScript(env3.vm, 's1', 'h1');
    check('S9-6 两种通道都缺时明确报错', r6.ok === false && /不支持/.test(r6.error || ''), JSON.stringify(r6));
  }

  // ---------- S10 修复篡改 ----------
  {
    const { vm, runtime, sprite } = makeVm();
    // 追加第三类：后缀基名能唯一对上 _primitives 的扩展键（ExtA_foo）
    sprite.blocks._blocks.b5 = { id: 'b5', opcode: 'foo__disabled', topLevel: false, next: null, fields: {}, inputs: {} };
    // 追加第四类：认不出的后缀（保留不动）
    sprite.blocks._blocks.b6 = { id: 'b6', opcode: 'ghost__disabled', topLevel: false, next: null, fields: {}, inputs: {} };
    const n = mod.repairTargetBlocks(vm, 's1');
    const ops = ['b1', 'b4', 'b5', 'b6', 'h1', 'h2'].map((id) => sprite.blocks._blocks[id]?.opcode ?? '-').join(',');
    check('S10-1 还原 3 处可确认的积木', n === 3, `n=${n} ops=${ops}`);
    check('S10-2 直接键/唯一后缀键还原、未知后缀保留', sprite.blocks._blocks.b4.opcode === 'operator_add' && sprite.blocks._blocks.b5.opcode === 'ExtA_foo' && sprite.blocks._blocks.b6.opcode === 'ghost__disabled' && sprite.blocks._blocks.h2.opcode === 'event_whenflagclicked', ops);
    check('S10-3 resetCache 被调用', (sprite.blocks.resetCalls || 0) === 1, String(sprite.blocks.resetCalls));
    // 无 _primitives：一条都不动
    const env2 = makeVm();
    delete env2.runtime._primitives;
    check('S10-4 缺 _primitives 不瞎改', mod.repairTargetBlocks(env2.vm, 's1') === 0 && env2.sprite.blocks._blocks.h2.opcode === 'event_whenflagclicked__disabled');
    // 不传 targetId：修复全部目标
    const env3 = makeVm();
    env3.sprite.blocks._blocks.h2.opcode = 'event_whenflagclicked__disabled';
    const n3 = mod.repairTargetBlocks(env3.vm);
    check('S10-5 全量修复模式', n3 === 2 && env3.sprite.blocks._blocks.b4.opcode === 'operator_add');
    void runtime;
  }

  // ---------- 汇总 ----------
  const pass = results.filter((r) => r.ok).length;
  const total = results.length;
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${!r.ok && r.detail ? `\n      ${r.detail}` : ''}`);
  }
  console.log(`\n[probe-scene-audit] ${pass}/${total} passed`);
  if (failures.length > 0) {
    console.error(`\n失败 ${failures.length} 项：\n` + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('[probe-scene-audit] 运行异常：', e);
  process.exit(1);
});
