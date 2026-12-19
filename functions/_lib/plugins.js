// 插件提交校验、静态安全扫描与公共输出形状。
import { ApiError, cleanString } from './http.js';
import { SLUG_RE, VERSION_RE, validateHttpsUrl, validateImageDataUrl, validateImageUrl, IMAGE_URL_RE, sha256Hex, randomToken } from './security.js';

export const LOGO_MAX_BYTES = 64 * 1024;
export const COVER_MAX_BYTES = 192 * 1024;
export const SCREENSHOT_MAX = 3;
export const MIN_VERSION_RE = /^\d+\.\d+\.\d+$/;
export const LICENSE_OPTIONS = ['MIT', 'Apache-2.0', 'GPL-3.0', 'MPL-2.0', 'BSD-3-Clause', 'CC-BY-4.0', 'Proprietary', '其他'];

export const CATEGORIES = ['工具', '变量', '视觉', '数据', '网络', '安全', '其他'];

const CRITICAL_PATTERNS = [
  [/\beval\s*\(/, '使用 eval 动态执行代码'],
  [/\bnew\s+Function\s*\(/, '使用 new Function 动态执行代码'],
  [/(^|[^.\w])Function\s*\(/, '使用 Function 构造器动态执行代码'],
  [/\bconstructor\s*\.\s*constructor\b/, '使用 constructor.constructor 逃逸执行代码'],
  [/\[\s*['"`](?:eval|Function)['"`]\s*\]/, '以字符串下标方式访问 eval / Function'],
  [/\b(?:window|globalThis|self|top|parent)\s*\[\s*['"`](?:eval|Function|fetch|XMLHttpRequest)['"`]\s*\]/, '以字符串下标方式访问全局危险 API'],
  [/document\s*\.\s*cookie/, '读取或篡改 document.cookie'],
  [/\bdocument\s*\.\s*write(?:ln)?\s*\(/, '使用 document.write 写入文档'],
  [/\b(?:setTimeout|setInterval)\s*\(\s*['"`]/, '向定时器传入字符串代码'],
  [/\bimport\s*\(/, '使用动态 import()'],
  [/\bimportScripts\s*\(/, '使用 importScripts 加载外部脚本'],
  [/\bWebAssembly\b/, '使用 WebAssembly'],
  [/\bServiceWorker\b/, '注册 Service Worker'],
  [/\b(?:child_process|require)\s*\(/, '使用 Node 风格 require/child_process'],
  [/__proto__/, '访问或修改 __proto__（原型污染风险）'],
  [/\bwindow\s*\.\s*open\s*\(/, '打开新窗口'],
  [/\b(?:top|parent|opener)\s*\.\s*(?:location|eval|document|fetch)/, '访问顶层窗口对象'],
  [/\bdocument\s*\.\s*createElement\s*\(\s*['"`](?:script|iframe|object|embed)['"`]/, '创建可执行脚本 / 内嵌框架元素'],
  [/\[\s*['"`]constructor['"`]\s*\]/, '以字符串下标访问 constructor（沙箱逃逸风险）'],
  [/\bReflect\s*\.\s*(?:construct|apply)\s*\(/, '使用 Reflect.construct / apply 间接执行代码'],
  [/\b(?:window|globalThis|self)\s*\[\s*['"`](?:eval|Function|fetch|XMLHttpRequest|location|document)['"`]\s*\]/, '以字符串下标访问全局敏感对象'],
];

const WARN_PATTERNS = [
  [/\bfetch\s*\(/, '发起 fetch 网络请求'],
  [/\bXMLHttpRequest\b/, '使用 XMLHttpRequest 网络请求'],
  [/\bWebSocket\b/, '使用 WebSocket'],
  [/\bsendBeacon\s*\(/, '使用 sendBeacon 外发数据'],
  [/\b(?:localStorage|sessionStorage|indexedDB)\b/, '直接访问浏览器存储（建议使用 ctx.store）'],
  [/\b(?:atob|btoa)\s*\(/, '使用 Base64 编解码（可能用于混淆）'],
  [/\b(?:Worker|SharedWorker)\b/, '创建 Web Worker'],
  [/\bnew\s+Proxy\s*\(|\bObject\s*\.\s*defineProperty\s*\(/, '使用 Proxy / defineProperty 改写对象行为'],
  [/\b(?:navigator|document|window)\s*\.\s*(?:clipboard|location|history)\b/, '访问浏览器导航 / 剪贴板 / 历史记录 API'],
  [/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/, '直接写入 HTML（可能引入 XSS）'],
  [/\bpostMessage\s*\(/, '使用 postMessage 跨窗口通信'],
  [/\bnew\s+Image\s*\(/, '创建 Image 对象（可能用于外发数据）'],
  [/\bString\s*\.\s*fromCharCode\s*\(/, '使用 String.fromCharCode 拼接字符串（可能用于混淆）'],
  [/\b(?:window|document|globalThis)\s*\.\s*location\s*=(?!=)/, '直接修改页面跳转地址'],
  [/\b(?:window|globalThis|self)\s*\[\s*['"`]/, '以字符串下标动态访问全局对象'],
  [/\bObject\s*\.\s*(?:getPrototypeOf|setPrototypeOf)\b/, '操作对象原型链'],
  [/https?:\/\//, '包含外部 URL（请人工核对目标域名）'],
];

function decodeEscapes(code) {
  return code
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (m, h) => {
      try {
        return String.fromCodePoint(parseInt(h, 16));
      } catch {
        return m;
      }
    })
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function countMatches(code, re) {
  const m = code.match(re);
  return m ? m.length : 0;
}

/** 静态扫描：CRITICAL 直接拒绝提交，WARN 记录在审核报告里供管理员人工判断 */
export function scanPluginCode(code) {
  const raw = String(code || '');
  const decoded = decodeEscapes(raw);
  const sources = decoded !== raw ? [raw, decoded] : [raw];
  const criticalSet = new Set();
  const warnSet = new Set();
  for (const src of sources) {
    for (const [re, msg] of CRITICAL_PATTERNS) {
      if (re.test(src)) criticalSet.add(msg);
    }
    for (const [re, msg] of WARN_PATTERNS) {
      if (re.test(src)) warnSet.add(msg);
    }
  }
  const critical = [...criticalSet];
  const warnings = [...warnSet];
  // 大段十六进制 / Unicode 转义通常用于隐藏真实调用
  if (countMatches(raw, /\\x[0-9a-fA-F]{2}/g) > 24) warnings.push('包含大量 \\x 十六进制转义（可能经过混淆）');
  if (countMatches(raw, /\\u[0-9a-fA-F]{4}/g) > 24) warnings.push('包含大量 \\u Unicode 转义（可能经过混淆）');
  if (decoded !== raw) {
    warnings.push('源码包含 \\x / \\u 转义序列（已按解码后的内容复核）');
  }
  const level = critical.length > 0 ? 'blocked' : warnings.length > 0 ? 'review' : 'clean';
  return { critical, warnings, level, scannedAt: Math.floor(Date.now() / 1000) };
}

export function extractPluginUid(code, fallback = '') {
  // 只做保守提取（不执行用户代码）：匹配 VaIMod.plugin({ ... id: '...' })
  const m = /VaIMod\s*\.\s*plugin\s*\(\s*\{[\s\S]{0,4000}?\bid\s*:\s*['"]([a-z0-9][a-z0-9_-]{1,47})['"]/.exec(code);
  return m ? m[1] : fallback;
}

export function validatePluginSubmission(body) {
  const name = cleanString(body.name, 60);
  if (name.length < 2) throw new ApiError(400, '插件名称至少 2 个字符', 'BAD_NAME');
  const summary = cleanString(body.summary, 240);
  if (summary.length < 4) throw new ApiError(400, '插件简介至少 4 个字符', 'BAD_SUMMARY');
  const description = cleanString(body.description ?? '', 5000);
  const category = CATEGORIES.includes(body.category) ? body.category : '工具';
  let tags = [];
  if (Array.isArray(body.tags)) {
    tags = body.tags.map((t) => cleanString(String(t), 20)).filter(Boolean);
  } else if (typeof body.tags === 'string') {
    tags = body.tags
      .split(/[,，\s]+/)
      .map((t) => cleanString(t, 20))
      .filter(Boolean);
  }
  tags = [...new Set(tags)].slice(0, 8);

  const version = cleanString(body.version, 20);
  if (!VERSION_RE.test(version)) throw new ApiError(400, '版本号格式需为 a.b.c（如 1.0.0）', 'BAD_VERSION');
  if (version.split('.').some((n) => Number(n) > 100)) {
    throw new ApiError(400, '插件版本各段不能超过 100', 'BAD_VERSION');
  }

  const changelog = cleanString(body.changelog ?? '', 1000);
  const homepage = validateHttpsUrl(body.homepage ?? '', { optional: true });
  const repoUrl = validateHttpsUrl(body.repoUrl ?? body.repo_url ?? '', { optional: true });
  const demoUrl = validateHttpsUrl(body.demoUrl ?? body.demo_url ?? '', { optional: true });
  if ((repoUrl || homepage || demoUrl) && [homepage, repoUrl, demoUrl].some((u) => u && u.length > 300)) {
    throw new ApiError(400, '链接长度不能超过 300 个字符', 'BAD_URL');
  }
  const license = cleanString(body.license ?? '', 40);
  if (license && !LICENSE_OPTIONS.includes(license)) {
    throw new ApiError(400, '许可证不在可选范围内', 'BAD_LICENSE');
  }
  const minVersionRaw = cleanString(body.minVersion ?? body.min_version ?? '', 20);
  if (minVersionRaw && !MIN_VERSION_RE.test(minVersionRaw)) {
    throw new ApiError(400, '最低 VaIMod 版本格式需为 a.b.c', 'BAD_MIN_VERSION');
  }
  let screenshots = [];
  if (Array.isArray(body.screenshots)) {
    screenshots = body.screenshots
      .map((x) => cleanString(String(x ?? ''), 500))
      .filter((x) => /^md_[A-Za-z0-9_-]{6,40}$/.test(x) || IMAGE_URL_RE.test(x));
  }
  screenshots = [...new Set(screenshots)].slice(0, SCREENSHOT_MAX);
  let icon = cleanString(body.icon ?? '', 4);
  if (icon && !/^[A-Za-z0-9\u4e00-\u9fa5]{1,2}$/.test(icon)) icon = '';
  // Logo（插件图标）与封面：支持上传（位图 DataURL）或直接给 https 图片地址
  const logoRaw = typeof body.logo === 'string' ? body.logo.trim() : '';
  const logo = logoRaw.startsWith('data:')
    ? validateImageDataUrl(logoRaw, { maxBytes: LOGO_MAX_BYTES, label: '插件 Logo' })
    : validateImageUrl(logoRaw, '插件 Logo');
  const coverRaw = typeof body.cover === 'string' ? body.cover.trim() : '';
  const cover = coverRaw.startsWith('data:')
    ? validateImageDataUrl(coverRaw, { maxBytes: COVER_MAX_BYTES, label: '插件封面' })
    : validateImageUrl(coverRaw, '插件封面');

  let slug = cleanString(body.slug ?? '', 40).toLowerCase();
  if (slug) {
    if (!SLUG_RE.test(slug)) {
      throw new ApiError(400, 'slug 需为 3-40 位小写字母、数字或短横线', 'BAD_SLUG');
    }
  } else {
    slug = 'p-' + randomToken(5);
  }

  const code = typeof body.code === 'string' ? body.code : '';
  if (code.length < 30) throw new ApiError(400, '插件源码过短', 'BAD_CODE');
  if (code.length > 300_000) throw new ApiError(413, '插件源码不能超过 300KB', 'CODE_TOO_LARGE');
  if (code.includes('\u0000')) throw new ApiError(400, '插件源码包含非法空字节', 'BAD_CODE');
  if (!/VaIMod\s*\.\s*plugin\s*\(/.test(code)) {
    throw new ApiError(400, '插件源码必须调用 VaIMod.plugin({...}) 声明定义', 'BAD_CODE');
  }
  const scan = scanPluginCode(code);
  if (scan.critical.length > 0) {
    throw new ApiError(
      422,
      `安全校验未通过：${scan.critical.join('；')}`,
      'SECURITY_SCAN_FAILED',
    );
  }
  return {
    name,
    summary,
    description,
    category,
    tags,
    icon,
    logo,
    cover,
    homepage,
    repoUrl,
    demoUrl,
    license,
    minVersion: minVersionRaw,
    screenshots,
    version,
    changelog,
    slug,
    code,
    scan,
  };
}

export async function preparePluginRow(sub) {
  const sha = await sha256Hex(sub.code);
  return { ...sub, sha, size: new TextEncoder().encode(sub.code).length };
}

export function parseTags(raw) {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr.map(String).slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function parseList(raw, max = 8) {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr.map(String).slice(0, max) : [];
  } catch {
    return [];
  }
}

export function publicPlugin(row, origin, includeDetail = false) {
  if (!row) return null;
  let scan = {};
  try {
    scan = row.scan_report ? JSON.parse(row.scan_report) : {};
  } catch {
    scan = {};
  }
  const scanLevel = scan.level || (scan.critical && scan.critical.length ? 'blocked' : scan.warnings && scan.warnings.length ? 'review' : 'clean');
  const out = {
    slug: row.slug,
    pluginId: row.plugin_uid,
    name: row.name,
    summary: row.summary,
    version: row.live_version,
    author: row.owner_name || row.owner_username || 'unknown',
    authorUsername: row.owner_username || '',
    category: row.category,
    tags: parseTags(row.tags),
    icon: row.icon || '',
    logo: row.logo || '',
    cover: row.cover || '',
    license: row.license || '',
    homepage: row.homepage || '',
    repoUrl: row.repo_url || '',
    demoUrl: row.demo_url || '',
    minVersion: row.min_version || '',
    screenshots: parseList(row.screenshots),
    screenshotUrls: parseList(row.screenshots).map((id) =>
      /^https:\/\//i.test(String(id)) ? String(id) : `${origin}/PM/api/media/${encodeURIComponent(id)}`),
    ratingAvg: Number(row.rating_avg || 0),
    ratingCount: Number(row.rating_count || 0),
    sha256: row.live_sha256 || '',
    downloads: Number(row.downloads || 0),
    updatedAt: row.published_at || row.updated_at,
    installUrl: `${origin}/PM/api/plugins/${encodeURIComponent(row.slug)}/plugin.js`,
    scanLevel,
  };
  if (includeDetail) {
    out.description = row.description || '';
    out.versions = row.versions || [];
    out.scan = {
      level: scanLevel,
      warnings: Array.isArray(scan.warnings) ? scan.warnings : [],
      scannedAt: scan.scannedAt || null,
    };
  }
  return out;
}
