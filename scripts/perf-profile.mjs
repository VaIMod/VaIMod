/**
 * 运行时性能剖析台（A/B / CPU profile 用；临时排查脚本，不进产物）。
 *
 * 用法:
 *   node scripts/perf-profile.mjs <artifact.js> <scenario> [seconds] [--vars N] [--targets T] [--panel]
 * scenario: idle | vars | dom | boot
 *
 * 在 jsdom 的 window realm 里加载产物（可读调试构建 dist-debug/VaIMod.user.js 最佳），
 * 配一个假 VM + 可选变量/ DOM 压力源，跑指定秒数后退出；配合 node --cpu-prof 抓热点。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const argv = process.argv.slice(2);
const file = path.resolve(argv[0] || 'dist-debug/VaIMod.user.js');
const scenario = argv[1] || 'idle';
const seconds = Number(argv[2] || 6);
const getOpt = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 ? Number(argv[i + 1]) : def;
};
const N_VARS = getOpt('--vars', 300);
const N_TARGETS = getOpt('--targets', 10);
const WANT_PANEL = argv.includes('--panel');
const CHURN_N = getOpt('--churn', 40);
const SYNC = argv.includes('--sync-vars'); // 每 50ms 改一批变量（模拟作品在跑）
const NO_ARTIFACT = argv.includes('--no-artifact'); // 基线对照：不加载产物

const code = readFileSync(file, 'utf8');

const html = `<!doctype html><html><head><title>perf</title></head><body><div id="app"><div class="page">${'<div class="row"><span>hi</span></div>'.repeat(CHURN_N)}</div></div></body></html>`;
const dom = new JSDOM(html, {
  url: 'http://127.0.0.1:8765/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
});
const win = dom.window;
// jsdom 未实现 ResizeObserver（面板展开时 Svelte action 会用到）→ 补空实现避免噪音报错
if (!win.ResizeObserver) {
  win.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// ── 假 VM（贴平台结构，支持变量读写/事件/时钟） ──
const logs = { creates: 0 };
const eventMap = new Map();
function makeFakeVM() {
  const prims = {};
  const runtime = {
    _primitives: prims,
    _blockInfo: [],
    targets: [],
    _editingTarget: null,
    paused: false,
    requestUpdate() {},
    getTargetById(id) {
      return runtime.targets.find((t) => t.id === id);
    },
    getMonitorState() {
      return new Map();
    },
    startHats() {
      return [];
    },
    greenFlag() {},
    createVariable() {
      return null;
    },
  };
  const targets = [];
  for (let ti = 0; ti < N_TARGETS; ti++) {
    const variables = {};
    const count = ti === 0 ? N_VARS - (N_TARGETS - 1) * Math.floor(N_VARS / N_TARGETS) : Math.floor(N_VARS / N_TARGETS);
    for (let vi = 0; vi < count; vi++) {
      const id = 'var_' + ti + '_' + vi;
      variables[id] = { id, name: 'v' + ti + '_' + vi, type: '', value: vi % 4 === 0 ? ['a', 'b', vi] : vi, isCloud: false };
    }
    const target = {
      id: ti === 0 ? 'stage' : 'sprite' + ti,
      isStage: ti === 0,
      getName: () => (ti === 0 ? 'Stage' : 'Sprite' + ti),
      variables,
      blocks: {},
    };
    targets.push(target);
  }
  runtime.targets = targets;
  runtime._editingTarget = targets[0];
  const vm = {
    runtime,
    editingTarget: targets[0],
    on(ev, cb) {
      let s = eventMap.get(ev);
      if (!s) eventMap.set(ev, (s = new Set()));
      s.add(cb);
    },
    off(ev, cb) {
      eventMap.get(ev)?.delete(cb);
    },
    emit(ev, ...a) {
      const s = eventMap.get(ev);
      if (s) for (const cb of [...s]) cb(...a);
    },
    getVariableValue(targetId, varId) {
      return runtime.getTargetById(targetId)?.variables[varId]?.value;
    },
    setVariableValue(targetId, varId, v) {
      const t = runtime.getTargetById(targetId);
      const it = t?.variables[varId];
      if (it) it.value = v;
      return true;
    },
    createVariable(id, name, type) {
      const t = runtime.getTargetById('stage');
      t.variables[id] = { id, name, type, value: 0, isCloud: false };
      logs.creates++;
    },
    deleteVariable() {},
    loadProject(input) {
      logs.loadProject = input;
    },
    start() {},
    stop() {},
    saveProjectSb3() {
      return Promise.resolve(new win.Blob(['sb3'], { type: 'application/octet-stream' }));
    },
    emitWorkspaceUpdate() {},
  };
  const extensionManager = {
    _loadedExtensions: new Map(),
    _customExtensionInfo: {},
    _officialExtensionInfo: {},
    _gandiExternalExtensionServices: [],
    builtinExtensions: {},
    registerExtension() {},
    loadExtensionIdSync() {},
    isValidExtensionURL() {
      return true;
    },
    loadExtensionURL() {
      return Promise.resolve();
    },
  };
  return { vm, runtime, extensionManager, targets };
}

const { vm, runtime, extensionManager, targets } = makeFakeVM();
win.Scratch = { vm, extensionManager };
win.vm = vm;

// 面板默认收起；--panel 时在 boot 后点击 fab 展开
if (WANT_PANEL) {
  // 不预设，boot 完成后点
}

// 捕获 closed shadow 根（仅剖析台用：点击悬浮球展开面板）
const capturedRoots = [];
{
  const origAttach = win.Element.prototype.attachShadow;
  win.Element.prototype.attachShadow = function (init) {
    const root = origAttach.call(this, init);
    capturedRoots.push({ host: this, root });
    return root;
  };
}

const t0 = performance.now();
const startCpu = process.cpuUsage();
win.localStorage.setItem('vaimod_debug', '1');
if (!NO_ARTIFACT) win.eval(code);
let cpuStart = null;
let cpuStartAt = 0;
setTimeout(() => {
  cpuStart = process.cpuUsage();
  cpuStartAt = performance.now();
}, 2600);

function findHost() {
  for (const r of capturedRoots) {
    if (r.root.querySelector && r.root.querySelector('.svp-fab, .svp-panel')) return r.host;
  }
  return null;
}

function rootOf(host) {
  const r = capturedRoots.find((x) => x.host === host);
  return r ? r.root : null;
}

// --panel：boot 就绪后点击悬浮球展开面板，并展开全部分组（渲染 VaIModItem 行）
if (WANT_PANEL) {
  let tries = 0;
  const openPanel = () => {
    tries++;
    const root = capturedRoots[0]?.root;
    const fab = root?.querySelector?.('.svp-fab');
    if (fab && root.querySelector('.svp-panel.svp-panel-hidden')) {
      fab.dispatchEvent(new win.MouseEvent('click', { bubbles: true, composed: true }));
    }
    if (root) {
      const groups = root.querySelectorAll('.svp-group-title.svp-group-collapsed');
      for (const g of groups) {
        g.dispatchEvent(new win.MouseEvent('click', { bubbles: true, composed: true }));
      }
    }
    if (tries < 30) setTimeout(openPanel, 200);
  };
  setTimeout(openPanel, 600);
}

// 变量活动源
let varTicker = null;
if (SYNC) {
  let k = 0;
  varTicker = setInterval(() => {
    k++;
    for (const t of targets) {
      let i = 0;
      for (const id in t.variables) {
        const variable = t.variables[id];
        if ((i++ + k) % 7 === 0) {
          variable.value = typeof variable.value === 'number' ? variable.value + 1 : 'x' + k;
        }
      }
    }
    // 模拟 Scratch 变量变化后 runtime 触发的事件（ccw 走 targetsUpdate/variableChange）
    vm.emit('targetsUpdate');
    const first = targets[0].variables[Object.keys(targets[0].variables)[0]];
    vm.emit('variableChange', first);
  }, 50);
}

// DOM churn 源
let domTicker = null;
if (scenario === 'dom') {
  const app = win.document.getElementById('app');
  let k = 0;
  domTicker = setInterval(() => {
    k++;
    const d = win.document.createElement('div');
    d.className = 'row';
    d.innerHTML = '<span>hello ' + k + '</span>';
    app.appendChild(d);
    // 模拟框架热路径查询
    for (let i = 0; i < 50; i++) {
      win.document.querySelectorAll('.row');
      app.querySelector('.row');
      d.closest('#app');
      void app.children.length;
      void app.firstElementChild;
      let n = app.firstChild;
      while (n) n = n.nextSibling;
    }
    if (app.children.length > CHURN_N) {
      app.removeChild(app.firstElementChild);
    }
  }, 16);
}

// 结束
setTimeout(() => {
  if (varTicker) clearInterval(varTicker);
  if (domTicker) clearInterval(domTicker);
  const elapsed = performance.now() - t0;
  const totalCpu = process.cpuUsage(startCpu);
  const cpuNow = process.cpuUsage(cpuStart || undefined);
  const cpuMs = cpuStart ? (cpuNow.user + cpuNow.system) / 1000 : null;
  const cpuWindow = cpuStart ? Math.round(performance.now() - cpuStartAt) : null;
  let dbg = null;
  let extra = {};
  try {
    const d = win.__vaimod_debug;
    dbg = d ? d.vmHooks() : null;
    if (d) {
      extra.vars = d.vars ? d.vars().length : null;
      extra.timeRead = d.timeRead ? d.timeRead() : null;
      extra.ztna = d.ztna ? d.ztna() : null;
      extra.snap = d.snapshot ? d.snapshot().length : null;
      extra.activeChannel = dbg ? dbg.activeChannel : null;
      extra.secure = d.secure ? { adopted: d.secure().adopted } : null;
      extra.vmHealthy = dbg ? dbg.vmHealthy : null;
      extra.statusInfo = d.vmHooks ? d.vmHooks().statusInfo : null;
      extra.targetsNow = targets.map((t) => t.id + ':' + Object.keys(t.variables || {}).length).join(',');
    }
  } catch (e) {
    dbg = String(e);
  }
  console.log(
    JSON.stringify({
      scenario,
      elapsed: Math.round(elapsed),
      connected: dbg ? dbg.connected : null,
      status: dbg ? dbg.status : null,
      hostFound: !!findHost(),
      panelOpen: !!capturedRoots[0]?.root.querySelector?.('.svp-panel:not(.svp-panel-hidden)'),
      panelClass: capturedRoots[0]?.root.querySelector?.('.svp-panel')?.className ?? null,
      rows: capturedRoots[0]?.root.querySelectorAll?.('.svp-item').length ?? null,
      heapMB: +(process.memoryUsage().heapUsed / 1048576).toFixed(1),
      cpuMs: cpuMs != null ? +cpuMs.toFixed(1) : null,
      totalCpuMs: +((totalCpu.user + totalCpu.system) / 1000).toFixed(1),
      totalCpuPct: +(((totalCpu.user + totalCpu.system) / 1000 / elapsed) * 100).toFixed(1),
      cpuWindow,
      cpuPct: cpuMs != null && cpuWindow ? +((cpuMs / cpuWindow) * 100).toFixed(1) : null,
      ...extra,
    }),
  );
  try {
    win.close();
  } catch {}
  process.exit(0);
}, seconds * 1000);
