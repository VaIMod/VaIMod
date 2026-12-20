<script lang="ts">
  import { parsePluginSource, PluginParseError, type PluginDef } from '../core/plugins';
  import { pluginRegistry } from '../core/plugin-registry';
  import { purgeCspMetas } from '../core/csp-guard';
  import { getAccountState, subscribeAccount } from '../core/account';

  let {
    onToast,
    onInstalled,
  }: {
    onToast?: (text: string, kind: 'ok' | 'err') => void;
    onInstalled?: () => void;
  } = $props();

  const PM_ORIGIN = 'https://vaimod.pages.dev';
  const PM_API = `${PM_ORIGIN}/PM/api`;
  const OFFICIAL_PLUGIN_RE = /^\/PM\/api\/plugins\/([^/]+)\/plugin\.js$/;

  let token = $state(getAccountState().token);
  $effect(() => subscribeAccount(() => {
    token = getAccountState().token;
  }));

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
    sha256: string;
    scanLevel: string;
  }

  interface OfficialInfo {
    sha256: string;
    pluginId: string;
    scanLevel: string;
    scanWarnings: string[];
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

  function safeImage(s: string | undefined): string {
    return typeof s === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(s)
      ? s
      : '';
  }

  function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (token) h['Authorization'] = `Bearer ${token}`;
    return h;
  }

  /** 跨域文本请求；CCW 注入的 CSP meta 可能拦掉 fetch，清扫后重试一次 */
  async function fetchTextWithRetry(url: string): Promise<{ text: string; sha256Header: string }> {
    const run = async () => {
      const res = await fetch(url, {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        mode: 'cors',
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      return { text, sha256Header: (res.headers.get('x-content-sha256') || '').trim().toLowerCase() };
    };
    try {
      return await run();
    } catch (e) {
      if (!purgeCspMetas()) throw e;
      return await run();
    }
  }

  async function fetchJson(url: string): Promise<Record<string, unknown>> {
    const { text } = await fetchTextWithRetry(url);
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('响应格式异常');
    }
    if (!data || typeof data !== 'object') throw new Error('响应格式异常');
    return data as Record<string, unknown>;
  }

  async function sha256Hex(text: string): Promise<string> {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error('当前环境不支持 SHA-256 校验，已取消安装');
    const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  async function fetchOfficialInfo(slug: string): Promise<OfficialInfo> {
    const data = await fetchJson(`${PM_API}/plugins/${encodeURIComponent(slug)}`);
    const p = (data.plugin || {}) as Record<string, unknown>;
    const scan = (p.scan || {}) as Record<string, unknown>;
    return {
      sha256: typeof p.sha256 === 'string' ? p.sha256.toLowerCase() : '',
      pluginId: typeof p.pluginId === 'string' ? p.pluginId : '',
      scanLevel: typeof scan.level === 'string' ? scan.level : '',
      scanWarnings: Array.isArray(scan.warnings) ? scan.warnings.map((w) => String(w)) : [],
    };
  }

  async function loadList(q: string) {
    const seq = ++reqSeq;
    loading = true;
    error = '';
    try {
      const url = `${PM_API}/plugins?limit=24${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`;
      const data = await fetchJson(url);
      if (seq !== reqSeq) return;
      const list = Array.isArray(data.items) ? (data.items as MarketItem[]) : [];
      items = list;
      total = typeof data.total === 'number' ? data.total : list.length;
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

  async function installFromUrl(raw: string, source: 'list' | 'manual' = 'manual', item?: MarketItem) {
    const url = item ? item.installUrl : raw.trim();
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
    const slugMatch = trusted ? OFFICIAL_PLUGIN_RE.exec(u.pathname) : null;

    if (!trusted && source === 'manual') {
      const ok = confirm(
        `该地址不在官方插件集市域名下：\n${u.origin}\n\n插件代码会以页面级权限运行，无法校验其完整性，确定继续安装？`,
      );
      if (!ok) return;
    }
    if (slugMatch && !item) {
      const ok = confirm(`将通过官方插件集市地址安装：\n${decodeURIComponent(slugMatch[1])}\n\n确定继续？`);
      if (!ok) return;
    }

    if (source === 'list') installing = item?.slug || url;
    else urlInstalling = true;
    try {
      let expectedSha = item?.sha256 ? item.sha256.toLowerCase() : '';
      let expectedId = item?.pluginId || '';
      let scanLevel = '';
      let scanWarnings: string[] = [];

      if (slugMatch) {
        const slug = decodeURIComponent(slugMatch[1]);
        const info = await fetchOfficialInfo(slug);
        if (!info.sha256) throw new Error('官方接口未返回校验值，已取消安装');
        if (expectedSha && info.sha256 !== expectedSha) throw new Error('插件信息与列表不一致，已取消安装');
        if (expectedId && info.pluginId && info.pluginId !== expectedId) throw new Error('插件 ID 与列表不一致，已取消安装');
        expectedSha = info.sha256;
        expectedId = expectedId || info.pluginId;
        scanLevel = info.scanLevel;
        scanWarnings = info.scanWarnings;
      }

      const { text, sha256Header } = await fetchTextWithRetry(u.toString());
      if (text.length > 400_000) throw new Error('插件源码过大（>400KB）');

      if (trusted || expectedSha || sha256Header) {
        const actual = await sha256Hex(text);
        if (trusted && !expectedSha && !sha256Header) throw new Error('无法获取官方校验值，已取消安装');
        if (expectedSha && actual !== expectedSha) throw new Error('SHA-256 与集市记录不一致，已取消安装');
        if (sha256Header && actual !== sha256Header) throw new Error('源码与响应头校验值不一致，已取消安装');
      }

      const def = parsePluginSource(text) as BuiltinDef;
      if (expectedId && def.id !== expectedId) throw new Error('插件 ID 与集市记录不一致，已取消安装');

      if (scanLevel === 'blocked') throw new Error('该插件未通过安全扫描，已禁止安装');
      if (scanLevel === 'review' || scanWarnings.length > 0) {
        const shown = scanWarnings.slice(0, 6).map((w) => `· ${w}`).join('\n');
        const ok = confirm(
          `安全扫描提示：\n${shown || '该插件包含需要留意的调用。'}\n\n请确认来源可信后再安装。`,
        );
        if (!ok) return;
      }

      if (def.type === 'patch') {
        if (!trusted) throw new Error('外部地址的补丁类插件已禁止安装');
        const ok = confirm(
          `「${def.name}」是安全补丁（type: 'patch'），会参与 VaIMod 内部管道。\n\n确认来源可信并继续安装？`,
        );
        if (!ok) return;
      }

      const r = pluginRegistry.installParsed(def as PluginDef, text);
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
        placeholder="搜索插件名称、作者、标签"
        spellcheck="false"
        aria-label="搜索插件集市"
      />
      <button class="svp-btn svp-btn-blue svp-btn-sm" type="submit">搜索</button>
    </form>
    <a class="svp-market-link" href={`${PM_ORIGIN}/PM/`} target="_blank" rel="noopener noreferrer">
      打开插件集市
    </a>
  </div>

  <p class="svp-market-note">插件发布前经过源码扫描与人工审核；安装时会校验 SHA-256 完整性。</p>

  <div class="svp-market-eco">
    <span class="svp-market-eco-label">生态</span>
    <a class="svp-market-link" href={`${PM_ORIGIN}/PM/community/`} target="_blank" rel="noopener noreferrer">社区</a>
    <a class="svp-market-link" href={`${PM_ORIGIN}/PM/help/`} target="_blank" rel="noopener noreferrer">帮助文档</a>
    <a class="svp-market-link" href={`${PM_ORIGIN}/PM/points/`} target="_blank" rel="noopener noreferrer">积分中心</a>
    <a class="svp-market-link" href={`${PM_ORIGIN}/PM/notifications/`} target="_blank" rel="noopener noreferrer">通知</a>
    <a class="svp-market-link" href={`${PM_ORIGIN}/PM/support/`} target="_blank" rel="noopener noreferrer">工单</a>
    <a class="svp-market-link" href={`${PM_ORIGIN}/PM/open/`} target="_blank" rel="noopener noreferrer">API 文档</a>
  </div>

  <div class="svp-market-urlrow">
    <input
      class="svp-input"
      type="url"
      bind:value={urlInput}
      placeholder="粘贴官方插件地址，例如 https://vaimod.pages.dev/PM/api/plugins/xxx/plugin.js"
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
              <span class="svp-market-icon" aria-hidden="true">{it.icon || (it.name || '?').slice(0, 1)}</span>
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
            <div class="svp-market-secinfo">
              <span class="svp-market-dl">{it.downloads} 次下载</span>
              {#if it.sha256}
                <span class="svp-market-sec ok">已校验</span>
              {:else if it.scanLevel === 'review'}
                <span class="svp-market-sec warn">有警告</span>
              {/if}
            </div>
            <div class="svp-market-btns">
              <button
                class="svp-btn svp-btn-ghost svp-btn-sm"
                type="button"
                onclick={() => copyText(it.installUrl)}
              >复制地址</button>
              <button
                class="svp-btn svp-btn-sm"
                class:svp-btn-blue={!instVer}
                type="button"
                disabled={installing === it.slug}
                onclick={() => installFromUrl('', 'list', it)}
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
