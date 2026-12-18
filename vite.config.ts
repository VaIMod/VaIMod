import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { obfuscateUserscript } from './scripts/obfuscate.mjs';

const match = [
  'https://scratch.mit.edu/*', // Scratch
  'https://www.ccw.site/*', // CCW（全站：detail 编辑器/首页/改版路径全覆盖）
  'https://40code.com/*', // 40code
  'https://gitblock.cn/*', // GitBlock
  'https://world.xiaomawang.com/*', // 小码王
];

// 生产 @match 固定为 ccw.site 全站（用户指定头部模板只含这一条）；
// 调试构建：VAIMOD_DEBUG_BUILD=1 → 不混淆不压缩，出错堆栈可读（产物走 --outDir 分开放）
const debugBuild = process.env.VAIMOD_DEBUG_BUILD === '1';

// 本地虚拟测试宿主（假 vm 页面）**只在调试构建里挂**：
// 生产产物绝不能带 127.0.0.1 / localhost —— 那会让脚本在用户本机 8765 端口
// 的任意页面上注入运行（该端口常被其它开发工具占用），既干扰别人也可能被本地页面利用。
if (debugBuild) {
  match.push('http://127.0.0.1:8765/*', 'http://localhost:8765/*');
} else {
  // 非调试构建：只保留 ccw.site（模板逐字对齐）
  match.length = 0;
  match.push('https://www.ccw.site/*');
}

// 更新源：默认指向 GitHub Pages（发布产物的正确归宿；CI 也注入同名变量）。
// 需要指向本地安装服务（scripts/serve.mjs）时用 GITHUB_PAGES_URL=http://127.0.0.1:8899/ 覆盖。
// 注意：Tampermonkey 只在 @version 递增时才应用更新，版本固定时需手动重装。
const updateBase = process.env.GITHUB_PAGES_URL ?? 'https://vaimod.pages.dev/';
const updateMeta = {
  downloadURL: `${updateBase}VaIMod.user.js`,
  updateURL: `${updateBase}VaIMod.user.js`,
};

// CI 注入版本：tag 构建传 tag 名（如 v1.0.0，这里剥掉 v 前缀），
// main 构建由 scripts/version.mjs 按提交计数自动递增（aaa.bbb.ccc，100 进位）；
// 本地无注入时同样按提交计数推导，推导失败回退 1.0.0。
function resolveScriptVersion(): string {
  const injected = (process.env.SCRIPT_VERSION ?? '').trim();
  if (injected) return injected.replace(/^v/, '');
  if (debugBuild) return '1.0.0';
  try {
    const count = Number(
      execSync('git rev-list --count HEAD', { cwd: process.cwd(), encoding: 'utf8' }).trim(),
    );
    const out = execSync(`node scripts/version.mjs --from-count ${count}`, {
      cwd: process.cwd(),
      encoding: 'utf8',
    }).trim();
    if (/^\d+\.\d+\.\d+$/.test(out)) return out;
  } catch {
    /* 非 git 环境或脚本缺失：回退基线版本 */
  }
  return '1.0.0';
}
const scriptVersion = resolveScriptVersion();

// 产物头部逐字固化：无论 vite-plugin-monkey 生成什么元信息顺序，
// 最终都以这份模板为准（版本号用 SCRIPT_VERSION / 回退 0.1.0）。
// 调试构建额外保留 127.0.0.1:8765 / localhost:8765 两条 @match（本地探针宿主）。
function exactUserscriptHeader() {
  return {
    name: 'exact-userscript-header',
    apply: 'build' as const,
    enforce: 'post' as const,
    generateBundle(
      _options: unknown,
      bundle: Record<string, { type: string; fileName: string; code?: string }>,
    ) {
      const version = scriptVersion;
      for (const file of Object.values(bundle)) {
        if (!file || file.type !== 'chunk' || !file.fileName.endsWith('.js')) continue;
        if (typeof file.code !== 'string' || !file.code.includes('==UserScript==')) continue;
        const m = file.code.match(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==[ \t]*\r?\n/);
        if (!m) continue;
        const lines = [
          '// ==UserScript==',
          '// @name         VaIMod',
          '// @namespace    VaIMod',
          `// @version      ${version}`,
          '// @author       Maxkore@GitHub',
          '// @description  CCW-VaIMod',
          `// @downloadURL  ${updateBase}VaIMod.user.js`,
          `// @updateURL    ${updateBase}VaIMod.user.js`,
          '// @match        https://www.ccw.site/*',
        ];
        if (debugBuild) {
          lines.push('// @match        http://127.0.0.1:8765/*');
          lines.push('// @match        http://localhost:8765/*');
        }
        lines.push('// @grant        none', '// @run-at       document-start', '// ==/UserScript==', '');
        file.code = lines.join('\n') + file.code.slice(m[0].length);
      }
    },
  };
}

// Svelte 运行时的 window.__svelte 全局隔离（v38 隐身）：
// svelte 内部模板 uid 计数器 / 版本披露 / hydratable store 都写 window.__svelte
// —— VaIMod 面板（Svelte app）一挂载，window 就多出这个自有键。
// CCW 宿主是 React 系，原生页面没有 __svelte，检测器枚举 window 一遍即知
// 「页面里跑了 Svelte 脚本」（probe-leakdeep L1 实测）。构建期把这三处替换进
// 模块局部作用域，全局零残留，运行时语义不变。
function svelteGlobalIsolation() {
  return {
    name: 'vaimod-svelte-global-isolation',
    apply: 'build' as const,
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (!id.includes('svelte') || !code.includes('__svelte')) return null;
      let out = code;
      // template.js uid 计数器：模块局部变量替代 window 全局
      if (out.includes('(window.__svelte ??= {}).uid ??= 1;')) {
        out = out
          .replace('(window.__svelte ??= {}).uid ??= 1;', '0;')
          .replace('window.__svelte.uid++', '__vaimodSvelteUid++');
        out = 'var __vaimodSvelteUid = 1;\n' + out;
      }
      // disclose-version.js：版本披露是纯副作用（调试器提示用），直接去全局化
      out = out.replace(
        '((window.__svelte ??= {}).v ??= new Set()).add(PUBLIC_VERSION);',
        'void 0;',
      );
      // hydratable.js：SSR 水合 store，客户端不水合，store 恒 undefined 语义等价
      out = out.replace('const store = window.__svelte?.h;', 'const store = void 0;');
      return out === code ? null : { code: out, map: null };
    },
  };
}

// v49 官网元信息注入：public/ 原样拷贝进 dist，构建结束时把 HTML 里的
// `__VAIMOD_VERSION__` 占位替换成实际脚本版本（与 @version 一致，首页不再写死旧版本）。
function vaimodSiteVersion() {
  let outDir = 'dist';
  return {
    name: 'vaimod-site-version',
    apply: 'build' as const,
    enforce: 'post' as const,
    configResolved(config: { build: { outDir: string } }) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      try {
        const dir = path.isAbsolute(outDir) ? outDir : path.resolve(process.cwd(), outDir);
        for (const f of readdirSync(dir)) {
          if (!f.endsWith('.html')) continue;
          const fp = path.join(dir, f);
          const html = readFileSync(fp, 'utf8');
          if (!html.includes('__VAIMOD_VERSION__')) continue;
          writeFileSync(fp, html.replace(/__VAIMOD_VERSION__/g, scriptVersion), 'utf8');
        }
      } catch {
        /* 静态站点注入失败不影响用户脚本产物 */
      }
    },
  };
}

export default defineConfig({
  plugins: [
    svelte(),
    svelteGlobalIsolation(), // 作用于 node_modules/svelte 的 JS 源模块（build transform 阶段，先于 esbuild 压缩）
    monkey({
      entry: 'src/main.ts',
      userscript: {
        name: 'VaIMod',
        namespace: 'VaIMod',
        description: 'CCW-VaIMod',
        // CI 通过 SCRIPT_VERSION 注入自动版本号（见 scripts/version.mjs，aaa.bbb.ccc 100 进位）。
        // 必须在这里消费它：Tampermonkey 只在 @version 变大时才自动更新。
        version: scriptVersion,
        author: 'Maxkore@GitHub',
        match,
        grant: 'none',
        'run-at': 'document-start',
        ...updateMeta,
      },
      build: {
        fileName: 'VaIMod.user.js',
      },
    }),
    ...(debugBuild ? [] : [obfuscateUserscript()]), // 混淆代码，调试构建跳过
    exactUserscriptHeader(), // 头部逐字固化（必须最后跑，覆盖 monkey 生成与混淆保留的头）
    vaimodSiteVersion(), // 官网页版本号注入（dist/*.html）
  ],
  build: {
    minify: debugBuild ? false : 'esbuild',
    target: 'es2020',
    sourcemap: debugBuild,
  },
});
