// VaIMod 状态查询核心（Pages Functions / Worker 通用）
// 被 status 站点与 QQ 机器人共同使用：机器人通过 /api/ping 敲门取状态，页面通过 /api/status 取全量数据。

const USER_AGENT = 'VaIMod-Status/1.0 (+https://vaimod.pages.dev/)';
const PROBE_TIMEOUT_MS = 4500;

/** 被监控的服务点 */
export const SERVICES = [
  { id: 'site', name: '官网首页', url: 'https://vaimod.pages.dev/', critical: true, note: 'vaimod.pages.dev' },
  { id: 'api', name: '主站 API', url: 'https://vaimod.pages.dev/PM/api/meta', critical: true, note: '/PM/api/meta' },
  { id: 'market', name: '插件集市', url: 'https://vaimod.pages.dev/PM/', critical: true, note: '/PM/' },
  { id: 'script', name: '用户脚本发布', url: 'https://vaimod.pages.dev/VaIMod.user.js', critical: false, note: 'VaIMod.user.js' },
  { id: 'docs', name: '制作文档 / 教程', url: 'https://vaimod.pages.dev/PM/docs/', critical: false, note: '/PM/docs/' },
  { id: 'admin', name: '管理后台', url: 'https://vmacp.pages.dev/', critical: false, note: 'vmacp.pages.dev' },
];

const SAMPLE_KEY = 'rts:samples';
const MAX_SAMPLES = 240;

function nowMs() {
  return Date.now();
}

async function probe(service) {
  const started = nowMs();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(service.url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': USER_AGENT, Accept: '*/*' },
      signal: ctrl.signal,
      cache: 'no-store',
    });
    const latency = nowMs() - started;
    const ok = res.status >= 200 && res.status < 400;
    return {
      id: service.id,
      name: service.name,
      url: service.url,
      note: service.note || '',
      critical: !!service.critical,
      status: ok ? 'up' : 'down',
      httpStatus: res.status,
      latency,
      checkedAt: Math.floor(nowMs() / 1000),
    };
  } catch (e) {
    return {
      id: service.id,
      name: service.name,
      url: service.url,
      note: service.note || '',
      critical: !!service.critical,
      status: 'down',
      httpStatus: 0,
      latency: nowMs() - started,
      error: String((e && e.message) || e),
      checkedAt: Math.floor(nowMs() / 1000),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchVersion() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
    const res = await fetch('https://vaimod.pages.dev/VaIMod.user.js', {
      headers: { 'User-Agent': USER_AGENT },
      signal: ctrl.signal,
      cache: 'no-store',
    });
    clearTimeout(timer);
    if (!res.ok) return '';
    const head = (await res.text()).slice(0, 4000);
    const m = /@version\s+([0-9.]+)/.exec(head);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

async function fetchAnnouncements(limit = 3) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
    const res = await fetch(`https://vaimod.pages.dev/PM/api/announcements?limit=${limit}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: ctrl.signal,
      cache: 'no-store',
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = await res.json();
    const items = Array.isArray(data && data.items) ? data.items : [];
    return items.map((a) => ({
      id: a.id || '',
      title: a.title || '',
      content: String(a.content || '').slice(0, 240),
      kind: ['info', 'warn', 'success'].includes(a.kind) ? a.kind : 'info',
      createdAt: Number(a.createdAt || 0),
    }));
  } catch {
    return [];
  }
}

async function loadSamples(env) {
  const kv = env && env.KV;
  if (!kv || typeof kv.get !== 'function') return [];
  try {
    const raw = await kv.get(SAMPLE_KEY, 'json');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

async function saveSamples(env, samples) {
  const kv = env && env.KV;
  if (!kv || typeof kv.put !== 'function') return;
  try {
    await kv.put(SAMPLE_KEY, JSON.stringify(samples.slice(-MAX_SAMPLES)), { expirationTtl: 60 * 60 * 24 * 30 });
  } catch {
    /* KV 不可用时忽略：可用率统计降级为不显示 */
  }
}

function summarizeUptime(samples, allOk) {
  if (!samples.length) return null;
  const cutoff = nowMs() - 24 * 3600 * 1000;
  const recent = samples.filter((s) => Number(s.t) >= cutoff);
  if (!recent.length) return null;
  const okCount = recent.filter((s) => s.ok).length;
  return {
    window: '24h',
    samples: recent.length,
    uptime: Math.round((okCount / recent.length) * 1000) / 10,
    current: allOk ? 'up' : 'down',
  };
}

const CACHE_TTL_SEC = 10;

/** 边缘缓存：同一份快照 10 秒内复用，避免频繁探测 */
async function withCache(ctx, key, producer) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    try {
      const cached = await cache.match(new Request('https://rts.internal/' + key));
      if (cached) return await cached.json();
    } catch {
      /* 缓存不可用时直接生成 */
    }
  }
  const data = await producer();
  if (cache) {
    try {
      await cache.put(
        new Request('https://rts.internal/' + key),
        new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + CACHE_TTL_SEC } }),
        { expirationTtl: CACHE_TTL_SEC },
      );
    } catch {
      /* ignore */
    }
  }
  return data;
}

/**
 * 汇总整体状态：关键服务任一不可用 → down；非关键服务异常或响应过慢 → degraded；其余 up
 */
export async function collectStatus(env, opts = {}) {
  const withAnnouncements = opts.announcements !== false;
  return withCache({ env }, 'status', () => collectStatusUncached(env, opts));
}

async function collectStatusUncached(env, opts = {}) {
  const withAnnouncements = opts.announcements !== false;
  const services = await Promise.all(SERVICES.map((s) => probe(s)));
  const criticalDown = services.some((s) => s.critical && s.status === 'down');
  const anyDown = services.some((s) => s.status === 'down');
  const slow = services.some((s) => s.status === 'up' && s.latency > 2500);
  let status = 'up';
  if (criticalDown) status = 'down';
  else if (anyDown || slow) status = 'degraded';

  const previous = await loadSamples(env);
  const allOk = !anyDown;
  const sample = { t: nowMs(), ok: allOk };
  const samples = previous.concat([sample]);
  await saveSamples(env, samples);

  const [version, announcements] = await Promise.all([
    fetchVersion(),
    withAnnouncements ? fetchAnnouncements(opts.announcementLimit || 3) : Promise.resolve([]),
  ]);

  return {
    ok: true,
    status,
    statusText: status === 'up' ? '全部正常' : status === 'degraded' ? '部分降级' : '服务异常',
    services,
    version,
    uptime: summarizeUptime(samples, allOk),
    announcements,
    checkedAt: Math.floor(nowMs() / 1000),
    source: 'VaIMod Status (vmrts)',
  };
}

async function collectStatusUncachedCached(env) {
  return withCache({ env }, 'ping', () => collectStatusUncached(env, { announcements: false }));
}

/** 给机器人用的极简快照（敲门查询） */
export async function collectPing(env) {
  const full = await collectStatusUncachedCached(env);
  return {
    ok: true,
    status: full.status,
    statusText: full.statusText,
    version: full.version,
    uptime: full.uptime ? full.uptime.uptime : null,
    services: full.services.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      latency: s.latency,
      httpStatus: s.httpStatus,
    })),
    checkedAt: full.checkedAt,
  };
}

/** 纯文本摘要（方便其它机器人 / 脚本直接引用） */
export function toText(snapshot) {
  const lines = [];
  const icon = snapshot.status === 'up' ? '✅' : snapshot.status === 'degraded' ? '⚠️' : '❌';
  lines.push(`${icon} VaIMod 状态：${snapshot.statusText}`);
  if (snapshot.version) lines.push(`版本：v${snapshot.version}`);
  if (snapshot.uptime && typeof snapshot.uptime === 'number') lines.push(`近 24 小时可用率：${snapshot.uptime}%`);
  for (const s of snapshot.services || []) {
    lines.push(`· ${s.name}：${s.status === 'up' ? '正常' : '异常'}（${s.latency}ms）`);
  }
  lines.push(`检测时间：${new Date((snapshot.checkedAt || 0) * 1000).toLocaleString('zh-CN')}`);
  return lines.join('\n');
}
