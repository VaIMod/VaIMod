<script lang="ts">
  // ===== 插件集市（主面板内置 Tab） =====
  // 能力：直接搜索官方插件集市、一键安装、复制/粘贴插件 URL 安装。
  // 所有列表数据来自 https://vaimod.pages.dev/PM/api（只读公开接口，CORS *）。
  import { parsePluginSource, PluginParseError, type PluginDef } from '../core/plugins';
  import { pluginRegistry } from '../core/plugin-registry';
  import { purgeCspMetas } from '../core/csp-guard';

  let {
    onToast,
    onInstalled,
  }: {
    onToast?: (text: string, kind: 'ok' | 'err') => void;
    onInstalled?: () => void;
  } = $props();

  const PM_ORIGIN = 'https://vaimod.pages.dev';
  const PM_API = `${PM_ORIGIN}/PM/api`;

  /**
   * 跨域取文本（CCW 页面域 → vaimod.pages.dev）。
   * CCW 会往 document 里塞 <meta http-equiv="Content-Security-Policy">，
   * 一旦生效 connect-src 就会拦掉这里的 fetch。cspGuard 在 document-start 已经
   * 把这条注入链拦下；万一有漏网的 meta（或注入发生在守卫之前），这里再清扫
   * 一次现有 DOM 并重试，避免"安装失败"变成死路。
   */
  async function fetchText(url: string): Promise<string> {
    const opts: RequestInit = { credentials: 'omit', cache: 'no-store', mode: 'cors' };
    try {
      const res = await fetch(url, opts);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (!purgeCspMetas()) throw e;
      const res = await fetch(url, opts);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    }
  }

  interface MarketItem {
    slug: string;
    pluginId: string;
    name: string;
    summary: string;
    version: string;
    author: string;
    category: string;
    tags: string[];
    icon: string;
    logo?: string;
    cover?: string;
    downloads: number;
    updatedAt: number;
    installUrl: string;
  }

  let query = $state('');
  let loading = $state(true);
  let error = $state('');
  let items = $state<MarketItem[]>([]);
  let total = $state(0);
  let urlInput = $state('');
  let urlInstalling = $state(false);
  let installing = $state<string | null>(null);
  let installVer = $state(0);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let reqSeq = 0;

  const installedIds = $derived.by(() => {
    void installVer;
    const m = new Map<string, string>();
    for (const p of pluginRegistry.list()) m.set(p.def.id, p.def.version);
    return m;
  });

  type BuiltinDef = Pick<PluginDef, 'id' | 'name' | 'version' | 'type'>;

  function toast(text: string, kind: 'ok' | 'err' = 'ok') {
    onToast?.(text, kind);
  }

  // 仅接受后端校验过的位图 DataURL，避免任意字符串进入 img[src]
  function safeImage(s: string | undefined): string {
    return typeof s === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(s)
      ? s
      : '';
  }

  async function loadList(q: string) {
    const seq = ++reqSeq;
    loading = true;
    error = '';
    try {
      const url = `${PM_API}/plugins?limit=24${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`;
      const data = JSON.parse(await fetchText(url)) as { items?: MarketItem[]; total?: number };
      if (seq !== reqSeq) return;
      items = Array.isArray(data.items) ? data.items : [];
      total = typeof data.total === 'number' ? data.total : items.length;
    } catch (e) {
      if (seq !== reqSeq) return;
      error = e instanceof Error ? e.message : String(e);
      items = [];
      total = 0;
    } finally {
      if (seq === reqSeq) loading = false;
    }
  }

  function onSearchInput() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadList(query), 280);
  }

  function submitSearch(e: Event) {
    e.preventDefault();
    clearTimeout(searchTimer);
    loadList(query);
  }

  async function copyText(text: string) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast('插件 URL 已复制');
    } catch {
      toast('复制失败，请手动复制', 'err');
    }
  }

  async function installFromUrl(raw: string, source: 'list' | 'manual' = 'manual', label = '') {
    const url = raw.trim();
    if (!url) return;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      toast('不是有效的 URL', 'err');
      return;
    }
    if (u.protocol !== 'https:') {
      toast('仅支持 https 插件地址', 'err');
      return;
    }
    const trusted = u.origin === PM_ORIGIN && u.pathname.startsWith('/PM/');
    if (!trusted && source === 'manual') {
      const ok = confirm(
        `该地址不在官方插件集市域名下：\n${u.origin}\n\n插件代码会以页面级权限运行，确定继续安装？`,
      );
      if (!ok) return;
    }
    if (source === 'list') installing = label || url;
    else urlInstalling = true;
    try {
      const src = await fetchText(u.toString());
      if (src.length > 400_000) throw new Error('插件源码过大（>400KB）');
      const def = parsePluginSource(src) as BuiltinDef;
      if (def.type === 'patch') {
        const ok = confirm(
          `「${def.name}」是安全补丁（type: 'patch'），会参与 VaIMod 内部管道。\n\n确认来源可信并继续安装？`,
        );
        if (!ok) return;
      }
      const r = pluginRegistry.installParsed(def as PluginDef, src);
      installVer = installVer + 1;
      if (source === 'manual') urlInput = '';
      toast(
        r === 'skipped'
          ? `「${def.name}」已是当前版本`
          : r === 'upgraded'
            ? `「${def.name}」已升级到 v${def.version || '?'}`
            : `已安装「${def.name}」`,
      );
      onInstalled?.();
    } catch (e) {
      const msg = e instanceof PluginParseError ? e.message : e instanceof Error ? e.message : String(e);
      toast(`安装失败：${msg}`, 'err');
    } finally {
      installing = null;
      urlInstalling = false;
    }
  }

  $effect(() => {
    loadList('');
    return () => clearTimeout(searchTimer);
  });
</script>

<div class="svp-market">
  <div class="svp-market-head">
    <form class="svp-market-search" onsubmit={submitSearch}>
      <input
        class="svp-input"
        type="search"
        bind:value={query}
        oninput={onSearchInput}
        placeholder="搜索插件名称、作者、标签…"
        spellcheck="false"
        aria-label="搜索插件集市"
      />
      <button class="svp-btn svp-btn-blue svp-btn-sm" type="submit">搜索</button>
    </form>
    <a class="svp-market-link" href={`${PM_ORIGIN}/PM/`} target="_blank" rel="noopener noreferrer">
      打开插件集市 ↗
    </a>
  </div>

  <div class="svp-market-urlrow">
    <input
      class="svp-input"
      type="url"
      bind:value={urlInput}
      placeholder="粘贴插件 URL，例如 https://vaimod.pages.dev/PM/api/plugins/xxx/plugin.js"
      spellcheck="false"
      aria-label="插件 URL"
    />
    <button
      class="svp-btn svp-btn-sm"
      type="button"
      disabled={urlInstalling || !urlInput.trim()}
      onclick={() => installFromUrl(urlInput, 'manual')}
    >
      {urlInstalling ? '安装中…' : 'URL 安装'}
    </button>
  </div>

  {#if loading}
    <div class="svp-market-grid" aria-busy="true" aria-label="正在加载插件">
      {#each Array(6) as _, i (i)}
        <div class="svp-market-card svp-market-skel">
          <div class="svp-skel-line svp-skel-title"></div>
          <div class="svp-skel-line"></div>
          <div class="svp-skel-line svp-skel-short"></div>
          <div class="svp-skel-line svp-skel-btn"></div>
        </div>
      {/each}
    </div>
  {:else if error}
    <div class="svp-empty svp-market-err">
      <p>无法连接插件集市：{error}</p>
      {#if /fetch|csp|network/i.test(error)}
        <p>页面可能注入了 CSP 限制跨域请求，请刷新页面后重试。</p>
      {/if}
      <button class="svp-btn svp-btn-sm" onclick={() => loadList(query)}>重试</button>
    </div>
  {:else if items.length === 0}
    <div class="svp-empty">
      {query.trim() ? `没有找到与「${query.trim()}」匹配的插件` : '插件集市暂时还没有已上线的插件'}
    </div>
  {:else}
    <p class="svp-market-count">共 {total} 个插件{query.trim() ? ` · 搜索「${query.trim()}」` : ''}</p>
    <div class="svp-market-grid">
      {#each items as it (it.slug)}
        {@const instVer = installedIds.get(it.pluginId)}
        <div class="svp-market-card">
          {#if safeImage(it.cover)}
            <div class="svp-market-cover">
              <img src={safeImage(it.cover)} alt={`${it.name} 封面`} loading="lazy" />
            </div>
          {/if}
          <div class="svp-market-top">
            {#if safeImage(it.logo)}
              <span class="svp-market-icon svp-market-logo">
                <img src={safeImage(it.logo)} alt={`${it.name} Logo`} loading="lazy" />
              </span>
            {:else}
              <span class="svp-market-icon" aria-hidden="true">{it.icon || '🧩'}</span>
            {/if}
            <div class="svp-market-titlewrap">
              <strong class="svp-market-name">{it.name}</strong>
              <span class="svp-market-meta">v{it.version} · {it.author}{it.category ? ` · ${it.category}` : ''}</span>
            </div>
          </div>
          <p class="svp-market-desc">{it.summary}</p>
          {#if it.tags.length > 0}
            <div class="svp-market-tags">
              {#each it.tags.slice(0, 4) as tag (tag)}
                <span class="svp-market-tag">{tag}</span>
              {/each}
            </div>
          {/if}
          <div class="svp-market-foot">
            <span class="svp-market-dl">{it.downloads} 次下载</span>
            <div class="svp-market-btns">
              <button
                class="svp-btn svp-btn-ghost svp-btn-sm"
                type="button"
                onclick={() => copyText(it.installUrl)}
              >复制 URL</button>
              <button
                class="svp-btn svp-btn-sm"
                class:svp-btn-blue={!instVer}
                type="button"
                disabled={installing === it.slug}
                onclick={() => installFromUrl(it.installUrl, 'list', it.slug)}
              >
                {installing === it.slug ? '安装中…' : instVer ? '重新安装' : '安装'}
              </button>
            </div>
          </div>
          {#if instVer}
            <div class="svp-market-installed">已安装 v{instVer}</div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>
