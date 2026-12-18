# AGENTS.md — VaIMod 仓库协作规范（AI Agent / Codex 入口）

> 本文件是 AI 代理在本仓库工作的最高行为准则。详细背景见 `docs/PROJECT-MEMORY.md`（完整项目记忆），操作手册见 `docs/SKILLS.md`（构建/验证/发布/推送 SOP）。两份文档与本文件共同构成完整交接包。

## 项目是什么

- **VaIMod**：ccw.site（Gandi / CCW Scratch 平台）的用户脚本增强与防护工具。
- 技术栈：TypeScript + Svelte 5 + Vite 6（vite-plugin-monkey），产物为 userscript。
- 构建管线：`vite build` → javascript-obfuscator 五层混淆 → XOR(随机32B密钥)+GZIP 自解包加载器。
- 发布：GitHub Actions（Build & Deploy）→ Cloudflare Pages 主源 `https://vaimod.pages.dev/VaIMod.user.js` + GitHub Pages 镜像 `https://vaimod.github.io/VaIMod/VaIMod.user.js`（Cloudflare Pages 直传需仓库 secrets `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`，未配置时自动跳过）。
- 版本：1.0.0（「1.0.0 纪念版」）起改为 `aaa.bbb.ccc` 自动版本——`scripts/version.mjs` 按 main 提交计数相对基线（基线提交计数 96 = 1.0.0）计算，`ccc` 满 100 进位到 `bbb`、`bbb` 满 100 进位到 `aaa`，**不再手动改版本号**；tag 构建直接用 tag 名。`src/version.ts` 仍由 `scripts/deploy.mjs` 自动生成，**勿手改**。
- 插件集市：静态页 `public/PM/`（首页 `/PM/`、审核台 `/PM/AC`），Pages Functions `functions/`（D1 `vaimod-pm` + KV + Turnstile），表结构 `database/schema.sql`，绑定配置 `wrangler.toml`；Cloudflare Pages 部署时会自动带上 functions 与绑定。
- 仓库本地路径：`D:\Desktop\文件\VaIMod`（2026-11 从 `D:\Desktop\VaIMod` 迁移）。远端 `VaIMod/VaIMod` main。
- 提交身份：`git -c user.name=Maxkore-Geek -c user.email=Maxkore-Geek@users.noreply.github.com`；不改仓库全局 user.name。

## 硬性红线（违反 = 线上事故，逐条不可协商）

1. **`Function.prototype` 保持 100% 原生**——禁止全局替换 `toString` / `bind` / 任何 Function 原型方法。
   根因（v44 实锤）：第三方反篡改 SDK 加载时保存原生引用 `saved = Function.prototype.toString` 并在原型装安全别名，稍后比对 `!== saved` 判定环境被 hook → 走对抗分支恢复原生**并清掉自己的别名** → 业务代码 `Function.toString.bind(x).toStrig(...)` 抛 `TypeError`，页面崩。
   函数伪装只能走 `src/dom-utils.ts` 的 `markNative` / `markFakeSource`（函数级 own-property toString，不改原型）。CI 有 `probe:tostring` 门禁，红灯禁止出产物。
2. **不得成为站点故障点**：所有守卫热路径判定必须 fail-open（try/catch 全包、判定失败=放行）；任何"检测到威胁"的处理不得破坏平台自身功能（如平台对 `runtime.startHats` 有自己的 paused 包装，敌扩展锁死它平台会崩，我方修复方式是"保平台可用"而非"锁死"）。
3. **良性扩展零误伤**：反制层只命中检测/破坏类扩展（opcode 形态 + 描述语义 + 函数源码特征三路判定）；改动后必须跑 `probe:ext`（47 项，含零误伤断言 G6/G12）。
4. **混淆配置禁改项**：`selfDefending` 永不开（其自检对自身 toString 跑灾难性回溯正则 `(((.+)+)+)+$`，MB 级产物直接爆 V8 正则栈——真 bundle 冒烟才测得出）；`domainLock` 永不启用（@match 已锁 ccw.site，domainLock 是致命失败模式）；**seed 固定 20261024**（同代码同产物，性能基线可复现——随机种子曾致同代码挂载耗时差 1.4 倍）。
5. **产物验证必须运行时**：生产构建全量混淆+XOR 加密，静态 grep 产物**天然无效**；一切"确认没 Bug"必须跑运行时探针。绝不把「应该没问题」当结论，失败如实上报。
6. **不许动**：用户个人工作日志 `D:\Desktop\工作日志.js`（任何情况，用户明确要求）。
7. **官网唯一视觉**：主站蓝风格（`#0d1117` 底 / `#4493f8` 强调蓝 / Inter / 13px 圆角卡片 / hero 蓝辉光 / sticky 毛玻璃导航），部署源 `public/`（`docs/` 下 HTML 只是仓内文档）。禁止引入第二套视觉（琥珀风格被用户纠偏两次）。
8. **数据造假类功能不做**（如批量伪造 creation_stats/view 请求的"刷量"）。

## 常用命令

```bash
npm run check          # svelte-check（CI 门禁，0 error 才可交付）
npx tsc --noEmit       # TS 全量类型检查
npm run build          # 生产构建 → dist/VaIMod.user.js（约 700KB）
VAIMOD_DEBUG_BUILD=1 npx vite build --outDir dist-debug   # 可读调试构建（不混淆）

npm run verify:artifact        # 产物级行为验证（jsdom，19 项含 5 条原生性红线）
npm run probe:tostring         # 原生性专项 26 项（CI 门禁）
npm run probe:antitamper       # 防篡改 10 法落地 19 项
npm run probe:ext              # 扩展反制（注册/分类/双锁/零误伤）47 项
npm run probe:hardlock         # 敌七层防御 15 项
npm run probe:hardlock:ab      # 反制 A/B 对照（"反制成立"）
npm run probe:sideeffect       # 反制副作用 9 项
npm run probe:guard-chain      # 布防→探测→巡检→枚举→双锁 端到端 12 项
npm run probe:upload           # 飞书 PostObject 上传 16 项
npm run probe:perf             # 巡检单拍性能
npm run deploy                 # 发布：版本 API 自增 + 构建 + commit + push 一条龙
```

## 验收标准（Definition of Done）

改动即验证：`check` 0 错 + `tsc` 通过 + `build` 成功 + 相关探针全绿 + `verify:artifact` 全绿，才允许说"完成"。全量回归清单见 `docs/SKILLS.md` §3。

## 本机环境要点（详细版见 docs/PROJECT-MEMORY.md §5）

- **git push 协议通道标准解法 = GitHub Git Data API 推送器 `D:\Desktop\gh-api-push.mjs`**（SHA 与本地逐字节一致，远端零分叉；对代理形态变化免疫——2026-10 代理只放行 api.github.com，2026-12 为 env 代理 11050 + curl 需 `--ssl-revoke-best-effort`）。
- GCM 取凭据**必须带 `username=Maxkore-Geek`**，否则进程被 SIGTERM（无任何输出）。
- 托管 Node 在 `C:/Users/zuoyouyou/.workbuddy/binaries/node/versions/22.22.2-*/node.exe`。
- bash 缺 coreutils 且 `node -e` 会被转义弄坏：复杂脚本一律写成 `.mjs` 文件再跑。
- 长命令一律后台托管跑（前台会被 watchdog SIGTERM）。
- 需要 GPU/网络/凭据的操作（deploy、push、真机探针）须沙箱外执行。
