<script lang="ts">
  // ===== 脚本页（v47 升级：参考 zBridgeOfCracks 的脚本树 / 积木审计） =====
  // 只读审计指定目标（舞台/角色/克隆体）的顶层脚本树：
  //  · ScratchBlocks 文案表本地化积木标签（可选语言，末尾「原始 opcode」）
  //  · 搜索（匹配积木标签 / opcode）
  //  · 单条顶层脚本手动触发运行（runtime._pushThread，调试用途）
  //  · 高亮并以「修复篡改」还原被追加 __disabled 后缀的积木
  //    （与 ext-antitamper 同口径：只还原能对上 _primitives 真键的 opcode）
  import type { ScratchVM } from '../core';
  import type {
    SceneActionOk,
    SceneTargetInfo,
    ScriptBlockLine,
    ScriptInfo,
    ScriptLocaleOption,
    TargetScriptsInfo,
  } from '../core/scene-audit';
  import { defaultScriptLocale, scriptLocales } from '../core/scene-audit';
  import { secureAction } from '../core/veil-chain';
  import { fly } from 'svelte/transition';
  import { untrack } from 'svelte';

  let {
    bridge,
    connected = false,
    active = true,
  }: { bridge: ScratchVM; connected?: boolean; active?: boolean } = $props();

  interface ScriptTargetOption {
    id: string;
    name: string;
    isStage: boolean;
    isClone: boolean;
    blockCount: number;
    scriptCount: number;
  }

  const MAX_RENDER_BLOCKS = 600;

  let targets = $state<ScriptTargetOption[]>([]);
  let selectedId = $state('');
  let locale = $state(defaultScriptLocale());
  let localeOptions = $state<ScriptLocaleOption[]>(scriptLocales());
  let query = $state('');
  let info = $state<TargetScriptsInfo | null>(null);
  let expanded = $state<Record<string, boolean>>({});
  let toast = $state<{ text: string; kind: 'ok' | 'err' } | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let busy = $state(false);

  const scripts = $derived(info?.scripts ?? []);
  const filteredScripts = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scripts;
    return scripts.filter(
      (s) =>
        s.baseOpcode.toLowerCase().includes(q) ||
        s.title.toLowerCase().includes(q) ||
        s.blocks.some((b) => b.baseOpcode.toLowerCase().includes(q) || b.label.toLowerCase().includes(q)),
    );
  });

  function showToast(text: string, kind: 'ok' | 'err' = 'ok') {
    toast = { text, kind };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 2600);
  }

  function targetLabel(t: ScriptTargetOption): string {
    let s = t.name;
    if (t.isStage) s += '（舞台）';
    else if (t.isClone) s += '（克隆体）';
    return `${s} · ${t.scriptCount} 脚本`;
  }

  function loadScripts() {
    if (!connected || !selectedId) {
      info = null;
      expanded = {};
      return;
    }
    let next: TargetScriptsInfo | null = null;
    try {
      next = bridge.getTargetScripts(selectedId, locale);
    } catch {
      next = null;
    }
    info = next;
    const open: Record<string, boolean> = {};
    if (next) {
      const searching = query.trim().length > 0;
      for (const s of next.scripts) open[s.id] = searching || s.blocks.length <= 80;
    }
    expanded = open;
  }

  /** 真刷新：重读目标清单与当前目标脚本树 */
  export function refresh() {
    if (!connected) return;
    localeOptions = scriptLocales();
    let scene: SceneTargetInfo[] = [];
    try {
      scene = bridge.getSceneTargets();
    } catch {
      scene = [];
    }
    targets = scene.map((t) => ({
      id: t.id,
      name: t.name,
      isStage: t.isStage,
      isClone: t.isClone,
      blockCount: t.blockCount,
      scriptCount: t.scriptCount,
    }));
    if (!targets.some((t) => t.id === selectedId)) {
      const first = targets.find((t) => t.scriptCount > 0) ?? targets[0];
      selectedId = first?.id ?? '';
    }
    loadScripts();
  }

  // 进入标签页时读一次；面板收起/未连接时清空（连接恢复后由父面板刷新链路重新触发）
  $effect(() => {
    if (!active || !connected) {
      if (!connected) {
        untrack(() => {
          targets = [];
          info = null;
          selectedId = '';
        });
      }
      return;
    }
    untrack(() => refresh());
  });

  function selectTarget(id: string) {
    selectedId = id;
    loadScripts();
  }

  function changeLocale(e: Event) {
    const v = (e.currentTarget as HTMLSelectElement).value;
    locale = v;
    loadScripts();
  }

  function isOpen(id: string): boolean {
    return expanded[id] !== false;
  }

  function toggleExpand(id: string) {
    const cur = isOpen(id);
    expanded = { ...expanded, [id]: !cur };
  }

  function visibleBlocks(s: ScriptInfo): ScriptBlockLine[] {
    return s.blocks.length > MAX_RENDER_BLOCKS ? s.blocks.slice(0, MAX_RENDER_BLOCKS) : s.blocks;
  }

  function runScript(s: ScriptInfo) {
    if (!info || busy) return;
    const targetId = info.targetId;
    const res = secureAction<SceneActionOk | undefined>('write', 'script-run', () =>
      bridge.runTargetScript(targetId, s.id),
    );
    if (!res) {
      showToast('安全校验未通过，请重连后再试', 'err');
      return;
    }
    if (res.ok) showToast(`已触发运行：${s.title}`, 'ok');
    else showToast(`触发失败：${res.error || '未知错误'}`, 'err');
  }

  function repairTarget() {
    if (!info || busy) return;
    const targetId = info.targetId;
    const n = secureAction<number | undefined>('write', 'script-repair', () =>
      bridge.repairTargetBlocks(targetId),
    );
    if (n === undefined) {
      showToast('安全校验未通过，请重连后再试', 'err');
      return;
    }
    if (n > 0) showToast(`已修复 ${n} 个被追加 __disabled 的积木`, 'ok');
    else showToast('没有可修复的积木（或无法确认原 opcode，未改动作品）', 'err');
    loadScripts();
  }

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

<div class="svp-script">
  {#if toast}
    <div class="svp-toast" class:svp-toast-err={toast.kind === 'err'} out:fly={{ y: -8, duration: 140 }}>{toast.text}</div>
  {/if}

  {#if targets.length === 0}
    <div class="svp-empty">当前项目没有可审计的目标</div>
  {:else}
    <div class="svp-actionbar svp-script-toolbar">
      <select
        class="svp-input svp-script-select"
        value={selectedId}
        onchange={(e) => selectTarget((e.currentTarget as HTMLSelectElement).value)}
        aria-label="选择目标"
      >
        {#each targets as t (t.id)}
          <option value={t.id}>{targetLabel(t)}</option>
        {/each}
      </select>
      <select
        class="svp-input svp-script-locale"
        value={locale}
        onchange={changeLocale}
        aria-label="积木显示语言"
      >
        {#each localeOptions as l (l.value)}
          <option value={l.value}>{l.label}</option>
        {/each}
      </select>
      <button
        class="svp-btn svp-btn-sm svp-btn-red-ghost"
        onclick={repairTarget}
        disabled={busy || !info || info.disabledCount === 0}
        title="还原被追加 __disabled 后缀的积木 opcode 并重置积木缓存"
      >修复篡改{info && info.disabledCount > 0 ? `（${info.disabledCount}）` : ''}</button>
    </div>

    <div class="svp-searchbar">
      <input
        class="svp-input"
        type="text"
        bind:value={query}
        placeholder="搜索积木标签或 opcode…"
        spellcheck="false"
        aria-label="搜索脚本"
        use:keyboardGuard
      />
      {#if query}
        <button class="svp-search-clear" onclick={() => (query = '')} aria-label="清除搜索">×</button>
      {/if}
    </div>

    {#if info}
      <div class="svp-script-stats">
        共 {info.scriptCount} 条脚本 · {info.blockCount} 块积木{#if info.disabledCount > 0}
          · <span class="svp-script-stats-bad">疑似篡改 {info.disabledCount}</span>{/if}{#if query.trim()}
          · 匹配 {filteredScripts.length}/{scripts.length}{/if}
      </div>
      {#if info.error}
        <div class="svp-empty">{info.error}</div>
      {:else if scripts.length === 0}
        <div class="svp-empty">该目标没有脚本</div>
      {:else if filteredScripts.length === 0}
        <div class="svp-empty">没有匹配「{query.trim()}」的脚本</div>
      {:else}
        {#each filteredScripts as s (s.id)}
          <div class="svp-script-card" class:svp-script-card-bad={s.tampered}>
            <div class="svp-script-head">
              <div class="svp-script-title">
                <span class="svp-script-name">{s.title}</span>
                <span class="svp-script-op">{s.baseOpcode}</span>
              </div>
              <span class="svp-meta">
                {s.blockCount} 块{#if s.disabledCount > 0} · <span class="svp-script-stats-bad">失效 {s.disabledCount}</span>{/if}
              </span>
              <button
                class="svp-btn svp-btn-sm svp-btn-green"
                onclick={() => runScript(s)}
                disabled={busy || s.opcode !== s.baseOpcode}
                title={s.opcode !== s.baseOpcode ? '首块已失效，请先修复篡改' : '手动触发这条顶层脚本'}
              >运行</button>
              <button class="svp-btn svp-btn-sm svp-btn-ghost" onclick={() => toggleExpand(s.id)}>
                {isOpen(s.id) ? '收起' : '展开'}
              </button>
            </div>
            {#if isOpen(s.id)}
              <div class="svp-script-blocks">
                {#each visibleBlocks(s) as b (b.id)}
                  <div
                    class="svp-script-line"
                    class:svp-script-line-off={b.disabled}
                    style:padding-left={`${Math.min(b.depth, 14) * 14 + 8}px`}
                  >
                    <span class="svp-script-dot" aria-hidden="true">•</span>
                    <span class="svp-script-label" title={`${b.baseOpcode}（块 ID: ${b.id}）`}>{b.label}</span>
                    {#if b.disabled}<em class="svp-script-off-tag">已失效</em>{/if}
                  </div>
                {/each}
                {#if s.blocks.length > MAX_RENDER_BLOCKS}
                  <div class="svp-meta svp-script-more">
                    仅显示前 {MAX_RENDER_BLOCKS} 块（共 {s.blocks.length} 块）
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    {:else}
      <div class="svp-loading">读取脚本…</div>
    {/if}
  {/if}
</div>
