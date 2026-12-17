# VaIMod 技能手册（操作 SOP）

> 面向 Codex / AI Agent 的可执行操作手册。红线与背景见根目录 `AGENTS.md` 与 `docs/PROJECT-MEMORY.md`。

---

## 1. 环境准备

```bash
# Node：托管版（系统 PATH 可能没有）
NODE="C:/Users/zuoyouyou/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
# 或直接 npx（若系统 node 可用）

cd "D:/Desktop/文件/VaIMod"
npm ci                # 依赖（含 jsdom ^26 / javascript-obfuscator ^5.5 / pako）
```

- 仓库本地路径：`D:/Desktop/文件/VaIMod`（⚠️ 不是 `D:/Desktop/VaIMod`，已迁移）。
- 复用托管 Node 的全局依赖时设 `NODE_PATH="C:/Users/zuoyouyou/.workbuddy/binaries/node/workspace/node_modules"`。
- bash 缺 coreutils 且 `node -e` 转义不可靠 → 复杂脚本写成 `.mjs` 文件执行。
- deploy / push / 真机探针 → 沙箱外执行；长命令后台托管（前台会被 watchdog SIGTERM）。

---

## 2. 日常开发循环

```bash
npm run check          # svelte-check —— 第一道门禁，0 error 才继续
npx tsc --noEmit       # TS 全量
npm run build          # 生产构建（构建期含混淆字节级自验，失败即中断）
npm run verify:artifact   # 产物级行为验证（jsdom）
npm run probe:tostring    # 原生性专项（涉及函数包装/原型时必跑）
```

调试构建（可读、不混淆）：
```bash
VAIMOD_DEBUG_BUILD=1 npx vite build --outDir dist-debug
```
混淆剔除开关（二分混淆层问题时用）：`VAIMOD_OBF_NO=controlFlowFlattening,deadCodeInjection`

**Svelte 模板注意**：局部删除极易留孤儿闭合标签，中断恢复后先 `check` 全量收敛再继续。

---

## 3. 探针矩阵与判读

现役探针（仓库 `scripts/`，全部 `.mjs`，Node 直跑）：

| 命令 | 项数 | 覆盖 |
|---|---|---|
| `probe:tostring` | 26 | Function.prototype 原生性 + 旧实现逐字复现回归对照（CI 门禁） |
| `verify:artifact` | 19 | 产物级行为：原生性红线 5 条 + 实例/primitives 双层探针 + 良性扩展零误伤 + 敌看门狗 |
| `probe:antitamper` | 19 | 10 种反制方法逐条落地断言 |
| `probe:ext` | 47 | 扩展注册/分类/双锁/幂等/零误伤/晚注册敌扩展接管 |
| `probe:guard-chain` | 12 | 布防→探测→巡检→枚举→双锁 端到端（tsc 编译真实源码到 `.probe-tmp/`） |
| `probe:hardlock` | 15 | 敌七层防御 |
| `probe:hardlock:ab` | — | A/B 对照："反制成立"（关我方→敌探针命中；开我方→恒 false） |
| `probe:sideeffect` | 9 | 反制副作用 |
| `probe:upload` | 16 | 飞书 PostObject 协议 |
| `probe:scene` | 54 | 场景/脚本检查器：角色属性/克隆体删除/插入角色/脚本树本地化/运行脚本/修复 __disabled |
| `probe:perf` | — | 巡检单拍耗时（基线 0.0132ms，2s 周期 0.0007%） |

判读纪律：
- 任何探针 FAIL 先判"是不是探针判据过时"（历史多次发生），再判产品 Bug；判据修正要写明理由。
- 涉及 `Function.prototype` / 函数包装 / 原型改动的改动，`probe:tostring` + `verify:artifact` 是**一票否决**项。
- ⚠️ 旧探针（yinsec/leakdeep/stealth/csp/lock/obf-hardened/net-firewall/va-hardening/ui-guard 等）已随旧 workspace 丢失。若任务涉及对应模块且需要回归，按 PROJECT-MEMORY.md §6 的判据规格重写探针。

**发布前全量回归（DoD）**：
```bash
npm run check && npx tsc --noEmit && npm run build
for p in probe-tostring-safety probe-antitamper probe-ext-registry probe-guard-chain \
         probe-hardlock probe-hardlock-ab probe-hardlock-sideeffect probe-feishu-upload probe-ext-perf \
         probe-scene-audit; do
  node "scripts/$p.mjs"
done
npm run verify:artifact
```

---

## 4. 产物级验证要点

- `verify-artifact-behavior.mjs` 用 **jsdom 同 realm**（禁用 `node:vm` 独立 context——跨 realm 内建差异产生假阴性）。
- 时间压缩：探针把 400ms/2000ms 延时压到 25ms 触发巡检，保留真实定时器语义。
- 可对任意产物路径跑：`node scripts/verify-artifact-behavior.mjs <path>`（如验证线上下载的产物）。
- 混淆产物含随机 XOR 密钥 → 字节级比对无效；固定 seed 下 stage A 跨构建可复现。

---

## 5. 真机调试工具箱

- **诊断桥**（需 `localStorage.vaimod_debug=1`）：`__vaimod_debug.csense()` / `.csp()` / `.vars()`（带 isLocked 的变量表）等。
- Edge headless 截图（官网/UI 检查）：
  ```bash
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \
    --headless --screenshot=out.png --window-size=1440,760 \
    --force-prefers-reduced-motion <url>
  ```
  （不加 reduced-motion 会被 `.rv` 入场动画 opacity:0 干扰。）
- 浏览器扩展调试：attachShadow 强制 open + addInitScript 预注 user.js；断言走 evaluate 而非 Playwright locator（穿透不稳）。
- 官网部署源是 `public/`，验证官网改 `public/` 下文件后 `npm run build` 看 dist。

---

## 6. 发布 SOP（vN）

1. 确认 DoD 全绿（§3 全量回归）。
2. 沙箱外执行：
   ```bash
   node scripts/deploy.mjs
   ```
   自动：调云端版本 API 自增 → 重写 `src/version.ts`（勿手改）→ 构建 → `deploy: release vN` 提交 → push。
3. 若 deploy.mjs 的 push 因代理失败 → 走 §7 推送器补推 deploy 提交。
4. 确认 CI：
   ```
   api.github.com/repos/VaIMod/VaIMod/actions/runs?nocache=<随机>   # 不带随机参数命中缓存
   ```
   必须等 `Build & Deploy` conclusion=success（含 `probe:tostring` 门禁步骤）。
5. 终验：下载 Pages 产物 `https://vaimod.github.io/VaIMod/VaIMod.user.js` 跑 `verify:artifact <文件>`；云端版本 API 返回新版本号。

---

## 7. 推送 SOP（git 协议不可用 → Git Data API）

**背景**：git push 协议通道历史上不可用（代理形态多次变化：2026-10 只放行 api.github.com；2026-12 为 env 代理 127.0.0.1:11050 + curl 需 `--ssl-revoke-best-effort`）。**API 推送器是标准通道**，对网络形态免疫且 SHA 与本地逐字节一致。

**首选通道：推送器**
```bash
node "D:/Desktop/gh-api-push.mjs" "D:/Desktop/文件/VaIMod" [branch=main]
# GH_PUSH_PROXY=direct（默认，curl 走 env HTTPS_PROXY）| 显式 http://127.0.0.1:<port>
```
机制：读本地 git 对象（blob 从 `git cat-file` 取，**不是工作区文件**——CRLF 会 SHA 不符）→ `POST /git/blobs` → `POST /git/trees`（base_tree=父 tree）→ `POST /git/commits` → `PATCH /git/refs/heads/main`。content-addressed ⇒ **API 生成 SHA 与本地逐字节一致**，逐个校验，远端零分叉。请求体走 stdin（base64 超命令行长度上限）。

**前置**：GCM 凭据可用。自检（沙箱外）：
```bash
printf 'protocol=https\nhost=github.com\nusername=Maxkore-Geek\n\n' | git-credential-manager get
# → 必须输出 username + password；不带 username 会进交互 → SIGTERM 无输出
```
GCM 现役路径 `E:\WorkBuddy\resources\vendor\PortableGit\mingw64\bin\git-credential-manager.exe`（全局 credential.helper 指向的 1.2.0 路径已失效）。

**commit 规范**：`git -c user.name=Maxkore-Geek -c user.email=Maxkore-Geek@users.noreply.github.com commit`；多行 message 用 `git commit -F -` + heredoc。commit 沙箱内可正常完成。

**CI 状态查询**（无 gh CLI）：
```bash
curl -sS -H "Authorization: Bearer <token>" --proxy http://127.0.0.1:12040 \
  "https://api.github.com/repos/VaIMod/VaIMod/actions/runs?per_page=3&nocache=<随机>"
```

---

## 8. 性能测量方法

- **同进程交替 A/B（A/B/A 交叉）+ 多轮取中位数**——绝对耗时受机器状态影响可达 2 倍。
- 三要素区分：逻辑开销 / 包体解析开销 / 测量顺序偏差（惰性 dummy 脚本对照）。
- 改混淆配置后必须重测 M1（3000 节点挂载相对税），基线口径 = 同轮基线对照（~1300±150ms）。
- 已知权衡：全量混淆 megamorphic 调用税 ~0.12ms/call；M1 +2~3s 为用户拍板维持的保护优先权衡。
- **改混淆配置铁律**：seed 必须保持 20261024；`selfDefending` / `domainLock` 永不启用（见 AGENTS.md 红线 4）。

---

## 9. 事故处理手册

| 症状 | 处置 |
|---|---|
| 页面 `toStrig is not a function` 类崩溃 | 检查是否有人改了 `Function.prototype`（红线 1）。跑 `probe:tostring` 定位；修复模式见 PROJECT-MEMORY.md §2.3 |
| "作品加载特别卡" | ① 包体解析挪出加载路径（载入器 idle 调度已做）② 巡检限频/退避 ③ A/B 定位是逻辑还是包体 |
| "还会被检测到" | 差分探针思路：干净页 vs 带载页 own-properties/函数引用/原型形态逐项 diff；重点查可枚举指纹、gopd 形态差分、window 新增键 |
| 反制层"没生效" | 先查巡检池是否为空（vm 是否 trackVm 入池——v42 根因）；再查探针假阴性（node:vm realm 问题） |
| 探针 FAIL 但代码没改 | 先怀疑判据过时或机器状态噪声（A/B/A 复测），再怀疑环境变化（Node 版本、依赖升级） |
| push 失败 502 | 代理抖动几分钟自愈，重试用 `$?` 判定；持续失败切 §7 推送器 |
| deploy 中途断网 | 重跑 deploy.mjs（幂等，版本 API 自增一次）；断点提交用 §7 补推 |

---

## 10. 快速索引

- 项目背景 / 架构 / 版本史 / 平台机制 / 教训全集 → `docs/PROJECT-MEMORY.md`
- 行为红线 / 命令速查 → `AGENTS.md`
- 用户维护的待办 → `docs/TODO.md`
- 历史细节（逐日工作日志）→ WorkBuddy workspace `E:\WorkSpace\2026-09-26-18-08-24\.workbuddy\memory\`（2026-09-26 ~ 2026-10-31）
