<script lang="ts">
  // ===== 角色 / 克隆体页（v47 升级：参考 zBridgeOfCracks 的角色信息审查 + 克隆体查看器） =====
  // 面向调试：列表展示舞台 / 角色 / 克隆体，修改坐标·方向·大小·可见·造型·角色名，
  // 删除克隆体（仅 isOriginal === false）、清理全部克隆体，从 .sprite3 插入角色，
  // 导出作品 .sb3 / 当前角色 .sprite3 / 全部角色 .zip（复用 core/project-export）。
  import type { ScratchVM } from '../core';
  import type { SceneActionOk, SceneInsertResult, SceneTargetInfo, SceneVariableInfo } from '../core/scene-audit';
  import { secureAction } from '../core/veil-chain';
  import { fly } from 'svelte/transition';
  import { untrack } from 'svelte';

  let {
    bridge,
    connected = false,
    active = true,
  }: { bridge: ScratchVM; connected?: boolean; active?: boolean } = $props();

  let targets = $state<SceneTargetInfo[]>([]);
  let selectedId = $state('');
  let vars = $state<SceneVariableInfo[]>([]);
  let toast = $state<{ text: string; kind: 'ok' | 'err' } | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let busy = $state(false);

  // 表单草稿（字符串绑定，提交时按字段校验；轮询刷新不覆盖用户正在输入的内容）
  let draftName = $state('');
  let draftX = $state('');
  let draftY = $state('');
  let draftDir = $state('');
  let draftSize = $state('');
  let draftCostume = $state('');
  let draftVisible = $state('true');
  let draftSource = '';
  let fileInputEl: HTMLInputElement | undefined = $state();

  const selected = $derived(targets.find((t) => t.id === selectedId) ?? null);
  const clones = $derived(targets.filter((t) => t.isClone));

  function showToast(text: string, kind: 'ok' | 'err' = 'ok') {
    toast = { text, kind };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 2600);
  }

  function syncDrafts(t: SceneTargetInfo) {
    draftName = t.name;
    draftX = String(t.x);
    draftY = String(t.y);
    draftDir = String(t.direction);
    draftSize = String(t.size);
    draftCostume = String(t.currentCostume);
    draftVisible = t.visible ? 'true' : 'false';
    draftSource = t.id;
  }

  /** 真刷新：重读场景清单与选中目标私有变量（不重置正在编辑的草稿） */
  export function refresh() {
    if (!connected) return;
    let next: SceneTargetInfo[] = [];
    try {
      next = bridge.getSceneTargets();
    } catch {
      next = [];
    }
    targets = next;
    if (!targets.some((t) => t.id === selectedId)) {
      const fallback = targets.find((t) => !t.isStage && !t.isClone) ?? targets[0];
      selectedId = fallback?.id ?? '';
    }
    const sel = targets.find((t) => t.id === selectedId);
    if (!sel) {
      vars = [];
      draftSource = '';
      return;
    }
    try {
      vars = bridge.getTargetVariables(selectedId);
    } catch {
      vars = [];
    }
    if (draftSource !== sel.id) syncDrafts(sel);
  }

  // 定时刷新：克隆体随作品运行增删，场景页驻留时 1.2s 一拍感知变化
  $effect(() => {
    if (!active || !connected) {
      if (!connected) {
        untrack(() => {
          targets = [];
          vars = [];
          selectedId = '';
          draftSource = '';
        });
      }
      return;
    }
    untrack(() => refresh());
    const timer = setInterval(() => untrack(() => refresh()), 1200);
    return () => clearInterval(timer);
  });

  // 手动选中（下拉/芯片）：立刻同步草稿并读变量
  function selectTarget(id: string) {
    selectedId = id;
    const sel = targets.find((t) => t.id === id);
    if (sel) {
      syncDrafts(sel);
      try {
        vars = bridge.getTargetVariables(id);
      } catch {
        vars = [];
      }
    }
  }

  function targetOptionLabel(t: SceneTargetInfo): string {
    let s = t.name;
    if (t.isStage) s += '（舞台）';
    else if (t.isClone) s += '（克隆体）';
    return s;
  }

  function chipLabel(t: SceneTargetInfo): string {
    let s = t.name;
    if (t.isStage) s += ' · 舞台';
    else if (t.isClone) s += t.dollyId ? ` · 克隆#${t.dollyId}` : ' · 克隆';
    return s;
  }

  function formatValue(v: unknown): string {
    let s: string;
    if (Array.isArray(v)) {
      try {
        s = JSON.stringify(v);
      } catch {
        s = String(v);
      }
    } else {
      s = String(v ?? '');
    }
    return s.length > 160 ? `${s.slice(0, 160)}…` : s;
  }

  function parseNum(raw: string, label: string): number | undefined | null {
    const s = raw.trim();
    if (s === '') return undefined;
    const n = Number(s);
    if (!Number.isFinite(n)) {
      showToast(`${label}需要数字`, 'err');
      return null;
    }
    return n;
  }

  function applyPatch() {
    const sel = selected;
    if (!sel || busy) return;
    const x = parseNum(draftX, 'X 坐标');
    if (x === null) return;
    const y = parseNum(draftY, 'Y 坐标');
    if (y === null) return;
    const direction = parseNum(draftDir, '方向');
    if (direction === null) return;
    const size = parseNum(draftSize, '大小');
    if (size === null) return;
    const costume = parseNum(draftCostume, '造型索引');
    if (costume === null) return;
    const patch = {
      x,
      y,
      direction,
      size,
      currentCostume: costume,
      visible: draftVisible === 'true',
      name: sel.isStage ? undefined : draftName.trim(),
    };
    const res = secureAction<SceneActionOk | undefined>('write', 'scene-update', () =>
      bridge.updateSceneTarget(sel.id, patch),
    );
    if (!res) {
      showToast('安全校验未通过，请重连后再试', 'err');
      return;
    }
    if (res.ok) {
      showToast('已应用到作品', 'ok');
      draftSource = '';
      refresh();
    } else {
      showToast(res.error || '应用失败', 'err');
    }
  }

  function toggleVisible() {
    const sel = selected;
    if (!sel || busy) return;
    const res = secureAction<SceneActionOk | undefined>('write', 'scene-visible', () =>
      bridge.updateSceneTarget(sel.id, { visible: !sel.visible }),
    );
    if (!res) {
      showToast('安全校验未通过，请重连后再试', 'err');
      return;
    }
    if (res.ok) {
      showToast(sel.visible ? '已隐藏' : '已显示', 'ok');
      refresh();
    } else {
      showToast(res.error || '操作失败', 'err');
    }
  }

  function removeSelectedClone() {
    const sel = selected;
    if (!sel || !sel.isClone || busy) return;
    const res = secureAction<SceneActionOk | undefined>('write', 'scene-remove-clone', () =>
      bridge.removeClone(sel.id),
    );
    if (!res) {
      showToast('安全校验未通过，请重连后再试', 'err');
      return;
    }
    if (res.ok) {
      showToast('已删除克隆体', 'ok');
      draftSource = '';
      refresh();
    } else {
      showToast(res.error || '删除失败', 'err');
    }
  }

  function clearAllClones() {
    if (clones.length === 0 || busy) return;
    const n = secureAction<number | undefined>('write', 'scene-clear-clones', () => bridge.clearClones());
    if (n === undefined) {
      showToast('安全校验未通过，请重连后再试', 'err');
      return;
    }
    showToast(n > 0 ? `已清理 ${n} 个克隆体` : '没有可清理的克隆体', n > 0 ? 'ok' : 'err');
    draftSource = '';
    refresh();
  }

  async function onInsertFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file || busy) return;
    if (!/\.(sprite3|sprite2)$/i.test(file.name)) {
      showToast('请选择 .sprite3 / .sprite2 文件', 'err');
      return;
    }
    busy = true;
    try {
      const buf = await file.arrayBuffer();
      const res = await secureAction<Promise<SceneInsertResult> | undefined>(
        'write',
        'scene-insert-sprite',
        () => bridge.insertSprite(buf, file.name),
      );
      if (!res) {
        showToast('安全校验未通过，请重连后再试', 'err');
        return;
      }
      if (res.ok) {
        const added = res.added ?? 0;
        showToast(added > 0 ? `已插入角色（新增 ${added} 个目标）` : '已插入角色', 'ok');
        draftSource = '';
        refresh();
      } else {
        showToast(res.error || '插入失败', 'err');
      }
    } catch (err) {
      showToast(`插入失败：${err instanceof Error ? err.message : String(err)}`, 'err');
    } finally {
      busy = false;
    }
  }

  function stamp(): string {
    const d = new Date();
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  /** 游离锚点下载：a 节点不进页面 DOM（与插件导出同款 stealth 口径） */
  function detachedDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function exportProject() {
    if (busy) return;
    busy = true;
    try {
      const blob = await secureAction<Promise<Blob> | undefined>('read', 'export-sb3', () =>
        bridge.exportProjectSb3(),
      );
      if (!blob) {
        showToast('安全校验未通过或导出失败', 'err');
        return;
      }
      detachedDownload(blob, `project-${stamp()}.sb3`);
      showToast('已导出作品 .sb3', 'ok');
    } catch (err) {
      showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`, 'err');
    } finally {
      busy = false;
    }
  }

  async function exportCurrentSprite() {
    const sel = selected;
    if (!sel || sel.isStage || busy) return;
    busy = true;
    try {
      const blob = await secureAction<Promise<Blob> | undefined>('read', 'export-sprite', () =>
        bridge.exportSpriteSb3(sel.id),
      );
      if (!blob) {
        showToast('安全校验未通过或导出失败', 'err');
        return;
      }
      detachedDownload(blob, `${sel.name || 'sprite'}.sprite3`);
      showToast(`已导出「${sel.name}」`, 'ok');
    } catch (err) {
      showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`, 'err');
    } finally {
      busy = false;
    }
  }

  async function exportAllSprites() {
    if (busy) return;
    busy = true;
    try {
      const blob = await secureAction<Promise<Blob> | undefined>('read', 'export-sprites-zip', () =>
        bridge.exportSpritesZip(),
      );
      if (!blob) {
        showToast('安全校验未通过或导出失败', 'err');
        return;
      }
      detachedDownload(blob, `sprites-${stamp()}.zip`);
      showToast('已导出全部角色 .zip', 'ok');
    } catch (err) {
      showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`, 'err');
    } finally {
      busy = false;
    }
  }

  // 键盘保护：面板内输入框的按键不冒泡到页面（与云数据/飞书面板同款）
  function keyboardGuard(node: HTMLInputElement) {
    const host = (node.getRootNode() as ShadowRoot).host;
    const onKeydownCapture = (e: KeyboardEvent) => {
      if (!host || !e.composedPath().includes(host)) return;
      e.stopPropagation();
      if (e.key === 'Enter') node.blur();
    };
    window.addEventListener('keydown', onKeydownCapture, true);
    return {
      destroy() {
        window.removeEventListener('keydown', onKeydownCapture, true);
      },
    };
  }
</script>

<div class="svp-scene">
  {#if toast}
    <div class="svp-toast" class:svp-toast-err={toast.kind === 'err'} out:fly={{ y: -8, duration: 140 }}>{toast.text}</div>
  {/if}

  <div class="svp-actionbar svp-scene-actions">
    <button class="svp-btn svp-btn-sm svp-btn-blue" onclick={exportProject} disabled={busy}>导出作品 .sb3</button>
    <button
      class="svp-btn svp-btn-sm svp-btn-blue"
      onclick={exportCurrentSprite}
      disabled={busy || !selected || selected.isStage}
    >导出角色 .sprite3</button>
    <button class="svp-btn svp-btn-sm svp-btn-blue" onclick={exportAllSprites} disabled={busy}>导出全部角色</button>
    <button class="svp-btn svp-btn-sm svp-btn-green" onclick={() => fileInputEl?.click()} disabled={busy}>
      插入角色
    </button>
    <input
      bind:this={fileInputEl}
      class="svp-file-input"
      type="file"
      accept=".sprite3,.sprite2"
      tabindex="-1"
      onchange={onInsertFile}
    />
  </div>

  {#if targets.length === 0}
    <div class="svp-empty">当前项目没有角色</div>
  {:else}
    <div class="svp-actionbar svp-scene-targetbar">
      <span class="svp-scene-label">目标</span>
      <select
        class="svp-input svp-scene-select"
        value={selectedId}
        onchange={(e) => selectTarget((e.currentTarget as HTMLSelectElement).value)}
        aria-label="选择目标"
      >
        {#each targets as t (t.id)}
          <option value={t.id}>{targetOptionLabel(t)}</option>
        {/each}
      </select>
    </div>
    <div class="svp-scene-chips">
      {#each targets as t (t.id)}
        <button
          class="svp-scene-chip"
          class:svp-scene-chip-active={t.id === selectedId}
          onclick={() => selectTarget(t.id)}
        >{chipLabel(t)}</button>
      {/each}
    </div>

    {#if selected}
      <div class="svp-scene-card">
        <div class="svp-scene-card-head">
          <span class="svp-scene-name">{selected.name}</span>
          {#if selected.isStage}<em class="svp-scene-tag">舞台</em>{/if}
          {#if selected.isClone}<em class="svp-scene-tag svp-scene-tag-clone">克隆体{selected.dollyId ? ` #${selected.dollyId}` : ''}</em>{/if}
          <span class="svp-meta">
            {selected.blockCount} 积木 · {selected.scriptCount} 脚本 · {selected.variableCount} 变量{selected.listCount
              ? ` · ${selected.listCount} 列表`
              : ''}
          </span>
        </div>
        {#if selected.disabledCount > 0}
          <div class="svp-scene-warn">
            {selected.disabledCount} 个积木 opcode 带 __disabled 后缀（疑似被篡改）——可到「脚本」页修复
          </div>
        {/if}
        <div class="svp-scene-grid">
          <label class="svp-scene-field">
            <span>名称</span>
            <input
              class="svp-input svp-scene-num"
              type="text"
              bind:value={draftName}
              disabled={selected.isStage}
              spellcheck="false"
              use:keyboardGuard
            />
          </label>
          <label class="svp-scene-field">
            <span>X</span>
            <input class="svp-input svp-scene-num" type="text" inputmode="decimal" bind:value={draftX} spellcheck="false" use:keyboardGuard />
          </label>
          <label class="svp-scene-field">
            <span>Y</span>
            <input class="svp-input svp-scene-num" type="text" inputmode="decimal" bind:value={draftY} spellcheck="false" use:keyboardGuard />
          </label>
          <label class="svp-scene-field">
            <span>方向</span>
            <input class="svp-input svp-scene-num" type="text" inputmode="decimal" bind:value={draftDir} spellcheck="false" use:keyboardGuard />
          </label>
          <label class="svp-scene-field">
            <span>大小</span>
            <input class="svp-input svp-scene-num" type="text" inputmode="decimal" bind:value={draftSize} spellcheck="false" use:keyboardGuard />
          </label>
          <label class="svp-scene-field">
            <span>造型</span>
            <input class="svp-input svp-scene-num" type="text" inputmode="numeric" bind:value={draftCostume} spellcheck="false" use:keyboardGuard />
          </label>
          <label class="svp-scene-field">
            <span>可见</span>
            <select class="svp-input svp-scene-num" bind:value={draftVisible}>
              <option value="true">显示</option>
              <option value="false">隐藏</option>
            </select>
          </label>
        </div>
        <div class="svp-btnrow svp-scene-btns">
          <button class="svp-btn svp-btn-sm svp-btn-green" onclick={applyPatch} disabled={busy}>应用修改</button>
          <button class="svp-btn svp-btn-sm svp-btn-blue" onclick={toggleVisible} disabled={busy}>
            {selected.visible ? '隐藏' : '显示'}
          </button>
          {#if selected.isClone}
            <button class="svp-btn svp-btn-sm svp-btn-red" onclick={removeSelectedClone} disabled={busy}>删除此克隆体</button>
          {/if}
          {#if clones.length > 0}
            <button class="svp-btn svp-btn-sm svp-btn-red-ghost" onclick={clearAllClones} disabled={busy}>
              清理全部克隆体（{clones.length}）
            </button>
          {/if}
        </div>
        <div class="svp-meta">
          造型 {selected.currentCostume + 1}/{selected.costumeCount} · 声音 {selected.soundCount} · 层级 {selected.layerOrder}
        </div>
      </div>

      <div class="svp-scene-vars">
        <div class="svp-scene-vars-head">目标私有变量 / 列表（{vars.length}）</div>
        {#if vars.length === 0}
          <div class="svp-meta">该目标没有私有变量</div>
        {:else}
          {#each vars as v (v.id)}
            <div class="svp-scene-var">
              <span class="svp-scene-var-name" title={v.id}>{v.name}</span>
              <em class="svp-kind" class:svp-kind-list={v.kind === 'list'}>{v.kind === 'list' ? '列表' : '变量'}</em>
              {#if v.isCloud}<em class="svp-kind">云</em>{/if}
              <span class="svp-scene-var-value svp-mono">{formatValue(v.value)}</span>
            </div>
          {/each}
        {/if}
        <div class="svp-meta">修改变量值请到「变量」页（按角色名分组）。</div>
      </div>
    {/if}
  {/if}
</div>
