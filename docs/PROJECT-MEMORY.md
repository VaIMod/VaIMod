# VaIMod 项目完整记忆（交接版）

> 生成：2026-12-16 · 基线：v44（HEAD `d8c9cb8`）· 面向对象：Codex 及任何接手本项目的 AI Agent。
> 配套文件：仓库根 `AGENTS.md`（行为准则）、`docs/SKILLS.md`（操作手册）。
> 信息来源：WorkBuddy 全部工作日志（2026-09-26 ~ 2026-10-31）+ 用户级长期记忆，逐条核实后汇编。

---

## 0. 快速事实

| 项 | 值 |
|---|---|
| 项目 | VaIMod —— ccw.site（Gandi/CCW Scratch 平台）用户脚本增强与防护 |
| 本地路径 | `D:\Desktop\文件\VaIMod`（⚠️ 2026-11 从 `D:\Desktop\VaIMod` 迁移） |
| 远端 | `github.com/VaIMod/VaIMod`，main 分支 |
| 技术栈 | TypeScript + Svelte 5 + Vite 6 + vite-plugin-monkey；javascript-obfuscator 5.5.0 |
| 当前版本 | **v44**（deploy 计数制；云端版本 API `https://valmod-api.seia0070.dpdns.org/version` 返回 `{"version":44}`） |
| 线上产物 | `https://vaimod.github.io/VaIMod/VaIMod.user.js`（Pages，CI 部署，@version 跟 run_number 走如 0.1.90） |
| 产物体积 | ~708KB（源 381KB → 混淆 1921KB → GZIP/XOR → 708KB） |
| CI | GitHub Actions「Build & Deploy」（.github/workflows/build.yml）：check → probe:tostring → build → Pages deploy；push v* 标签发 Release |
| 关联项目 | VaIMod-Native（Rust 注入版）、CCWMMO 合并版（D:/Desktop/CCWMMO）、CSRT 独立脚本 |

---

## 1. 项目族谱

1. **VaIMod 主仓**（本仓库）：userscript，本记忆主体。
2. **VaIMod-Native**（`D:/Desktop/VaIMod-Native/`，独立仓）：Rust 单 exe（919KB，thin-LTO）应用级注入版。v0.2 架构：纯后台进程 → 探测已开浏览器的 `DevToolsActivePort` → CDP `Page.addScriptToEvaluateOnNewDocument` 注入 kernel.js（closed Shadow DOM，UI 与主版逐字对齐）→ `Runtime.addBinding(__vaimodNativeBind)` 原生桥 → Rust SIMD 内核（SSE2 基线 + AVX2 运行时检测，find_all 8MiB 5.5×）。v0.1 的 wry/WebView2 内嵌方案被用户否决（要求标准 UI + 静默启动 + 注入已有浏览器）。
3. **CCWMMO 合并版**（`D:/Desktop/CCWMMO/ccw-unified.js` v4.0.0）：MMO + 社区返回值改写合并单文件（`CCW.mmo` / `CCW.community` / `CCW.status()` / `CCW.off()`），测试 `_test/` 合计 272 项。
4. **CSRT 独立脚本**（v2.9.9）：VaIMod 手法的单文件移植版（AntiCSense + fiber VM 定位 + 变量锁）。

---

## 2. 架构总览

### 2.1 守卫模块地图（src/core/，按启动链）

- `capture-early.ts`：document-start 最早捕获（轮询退避：前 2s 25ms 后 100ms）。
- `anti-fp.ts`：反指纹（UA 画像 / canvas / audio / WebGL / F12 / console 静默）。`globalThis.Function` 替换（fnGuard）**默认关**，注释警告其风险面。
- `csp-guard.ts`：CSP meta 注入全链路拦截（setAttribute / httpEquiv setter / appendChild / insertBefore / insertAdjacent* / innerHTML+outerHTML 字符串剥离 / MutationObserver 兜底）。
- `ui-guard.ts`：UI 守护（innerHTML/outerHTML/appendChild 包装，healHost 有「非末位连续两拍确认」去抖防宿主拉锯）。
- `csense-guard.ts`：CSense 反制三板斧 + VA 加固（⑦ 段：防检测补漏 10 项 + 拦截账本 + 4s 巡检自愈）+ 红幕反制。
- `secure-guard.ts` / `sig-guard.ts`：Scratch API / 签名钩子监护（YINSEC_OPCODES 家族识别）。
- `ext-registry.ts` / `ext-sanitize.ts` / `ext-hardlock.ts` / `ext-antitamper.ts`：三层反篡改（见 §2.4）。
- `ext-watch.ts`：2s 巡检 + `startVmProbe()`（布防即独立探测 vm，400ms×60 拍快档→2s 慢档——v42 修复：不点连接按钮反制层也要工作）。
- `scratch-vm.ts`：VM 定位（§2.2）+ 变量锁（butterAny f41 访问器锁）+ 三路云数据。
- `feishu-guard.ts` / `feishu.ts`：飞书 bot webhook 拦截器 v3（`isTargetUrl` 宽松匹配 hook 路径、实例级 HookedXHR 包装、拒绝合成 dispatchEvent 投递、自动登记机器人）。
- `ccw-upload.ts` + `md5.ts`：ccw 官方 PostObject 直链上传（v43）。
- `load-accel.ts`：资产域预连接 + loadProject 重型任务让路。
- `dom-watch.ts`：共享 MutationObserver（csp/secure/csense/sig 四份合一）。
- `official-cloud.ts` / `net-internal.ts` / `vpn.ts` / `ztna.ts`：网络层守卫。

### 2.2 VM 定位（头号难题，照抄勿发明）

**CCW/Gandi 的 vm 不在 window 上**（拦截脚本"静默失效"的头号根因）：vm 在 React redux store 里（`store.getState().scratchGui.vm`）。三路定位：
1. 全局候选：`window.eureka.vm/.runtime`、`window.vm`、`Scratch.vm`、`scratchVm`、`ccw.vm`、`window.root`；
2. **主力**：`#app`/`#root`/`[class*="gui"]`/`body` 上的 `__reactContainer$xxx`（或 `_reactRootContainer`）→ BFS 深度≤6 找带 `getState()` 且 `getState().scratchGui.vm` 的对象；退化扫前 ~300 元素的 `__reactFiber$xxx`（fiber 扫描五策略，含 pendingProps.vm 渲染中窗口期）；
3. 最后才 window 对象树 BFS。
⚠️ 只靠 ③ 会失败——fiber 是 DOM 元素属性，非 window 可达。候选表里**绝不能放指向自己 API 的 getter**（曾致 `findRuntime` 无限递归卡死浏览器）。

### 2.3 函数伪装（v44 后唯一正确姿势）

- `markNative(fn, name)`：defineProperty `name` + 函数级 own-property `toString` 返回 `function name() { [native code] }` 形态 + `fn.prototype = undefined`（原生函数无 prototype）。
- `markNativeCtor(fn, name)`：同上但**保留 prototype**（会毁 instanceof 链的场合用）。
- `markFakeSource(fn, source)`：登记精确伪源码（WeakMap）。
- `nativeToStringOf(fn)`：原始引用绕伪装取真源码（防篡改分类器用它——敌方 toString 伪装骗不到我方）。
- **红线：永不碰 `Function.prototype` 本身**。包装原生方法的插件必须调 `markNative`（`plugin-registry.ts` 有 API），否则 `Function.prototype.toString.call(...)` 吐包装源码。
- 已知取舍：`Function.prototype.toString.call(fn)` 仍能拿到真实包装源码（只暴露包装实现，无用户数据/密钥）——换第三方自检面零污染。

### 2.4 三层反篡改（对抗恶意"扩展管理器"类工具）

```
ext-registry.ts   真实扩展枚举面（注册咽喉 + 5 路枚举 + 扩展源码拉取）
ext-sanitize.ts   行为级分类（检测类布尔→恒 false；销毁/跳转→no-op）
                  执行面两层：实例层（非枚举遮蔽）+ primitives 层（runtime._primitives 包装）
                  分类缓存与实例身份绑定（换实例整表重算）
ext-hardlock.ts   敌七层防御：A 入口拦截 / B 影子写入 / C Proxy 护栏 / D 看门狗复核
ext-antitamper.ts 10 种反制方法落地（方法 5 别名 opcode 共用 bucket、6 保平台可写、
                  8 Blockly 影子只碰带扩展 id 前缀的完整键、9 卸载 3 拍后释放、
                  10 扫 targets 还原 __disabled 后缀并 resetCache）
```
两条平台事实（决定方案，勿推翻）：① 平台 vendor 里 `__disabled` 零命中 → 是篡改工具指纹非平台语义，还原安全；② 平台自己包装了 `runtime.startHats`（paused 语义）→ 敌扩展锁死它平台会崩。

### 2.5 混淆流水线（scripts/obfuscate.mjs）

五层：① 强混淆（CFF 0.4 / DCI off / base64 字符串矩阵 1 层包装 / splitStrings 32 / unicodeEscape / renameGlobals / transformObjectKeys / **seed 20261024**）→ ② GZIP 9 → ③ XOR 随机 32B 密钥 → ④ FNV-1a 完整性校验（篡改即拒执行）→ ⑤ 自解包加载器（内嵌 pako inflate，load 后 requestIdleCallback 调度执行——挂载开销挪出页面加载路径）。构建期双层字节级自验。调试构建 `VAIMOD_DEBUG_BUILD=1` 直出不混淆；混淆剔除开关 `VAIMOD_OBF_NO=controlFlowFlattening,...`。

---

## 3. 版本史（关键节点）

| 版本 | 提交 | 内容 |
|---|---|---|
| CSense v3 | `1f1f4b6` `ea29441` | VA 加固（防检测 10 项 + 拦截账本）；移除外挂元素护盾 |
| 审计修复 | `f647dd1` | 3 真 Bug：toString 白名单缺口 8 处 / sendBeacon 错挂实例 / Location.prototype.assign 死代码 |
| 飞书 v3 | `7884b1e` | 拦截算法整体置换 + botId 完整显示 + 自动登记 |
| VM 通道 | `582ab9d` | fiber 五策略 + ccw-sanitize（CSRT 移植）+ 变量锁访问器化 |
| 五层混淆 | `13eaab4` `ff340c3` | XOR+OB+GZIP+加固流水线；selfDefending 爆栈实锤禁用 |
| v28 | `3b93923` | 性能治理第一轮（bind 定长分派 / 巡检限频） |
| v29 | `ac4ca70` | UI 大收敛（删系统/工具页，Tab 只剩 变量/云数据/飞书）+ sanitizePlain |
| v30 | `ff4fc91` | csp-guard 新模块（butterAny 增量） |
| v33 | `86c2f5e` | 变量锁定失效修复（emit 判重摘要缺锁定状态） |
| v35 | `e272faa` | 隐身修复（window 零 VM 键 / wrapNative 全量 markNative）+ 载入器 load 后调度 |
| v36/v37 | `6d5a032` | YinSecurity 拦截外挂完全反制 + 毫秒级加载（P2 调优 1780→607KB） |
| v38 | `c5ce3d1` | VM 泄露全面清零（差分探针 8 项修复，window 新增键 5→0）+ 挂载 3135→~1400ms |
| v39 | `87ccdde` | 通用扩展反制（ext-sanitize）+ 云数据逐条锁循环 + load-accel + dom-watch 合一 + 固定 seed |
| v42 | `9cd0121` `eb84016` | 反制层脱离 UI 桥接独立生效（startVmProbe）+ verify-artifact-behavior 闭环 |
| v43 | `fe210fa` `0389e40` | 防篡改 10 法全覆盖（ext-antitamper）+ 飞书直链上传修复（PostObject 协议） |
| **v44** | `4e0310a` `d8c9cb8` | **toStrig 致命崩溃修复 + 零全局污染加固**（详见 §6.1） |
| v45 | `14841e3` `de68041` | 移除 Error 堆栈全局改写 + 禁用 debugProtection |
| **v46** | 本轮 perf 提交 | **性能治理第二轮（变量轮询单趟增量缓存 / `$state.raw` / 别名解析缓存 / sanitize 校验缓存 / DOM 宿主快路径）** |

---

## 4. 平台机制（CCW / Gandi，跨项目通用）

- **装载自定义扩展的 URL 参数是 `ext` 不是 `gext`**（平台源码实锤；触发在 PROJECT_LOADED 之后，长期生效靠 project.json 的 `extensionURLs`）。
- 扩展 js 必须 `text/javascript` MIME（平台按 module 装载，sha256 比对看不出 MIME 错）。
- 积木参数占位符用命名形式 `[ARG]`，写 `%1` 抛 `Message index %1 out of range`。
- 判"扩展装没装上"最可靠判据：中文显示名出现在 `document.body.innerText`。
- **拦截/改写扩展积木返回值 = 包装 `runtime._primitives['<EXTID>_<opcode>']`**（实时查表，事后包装即刻生效）。⚠️ 平台在 register() 内部就 bind 好存进 `_primitives` → 事后**拿不到扩展实例**（`_loadedExtensions` 存的是 serviceName 字符串）；包装器里也拿不到 `this`——要读实例字段的逻辑只能"再调一次 orig"间接取。hook `extensionManager.register` 必须 document-start。
- **CCWMMO = Colyseus 0.15 客户端**（扩展 id `CCWMMO`，56 积木；`setPlayerState` 无白名单校验可直接塞 uuid，但服务端权威需同时包装读原语）。身份改写必须"全面"覆盖 10 个读原语 + hook `startHatsWithParams` + `fixClones()`，漏一个用户就能感知。
- **`community_getUserValue` 按参数分发**（`"1".."9"` = Id/名字/UUID/头像/星座/关注/粉丝/被赞/性别），不是常量。
- 飞书上传走 ccw 官方 PostObject：`POST https://community-web.ccw.site/storage/post-policy`（body 六字段含 contentHash=文件 MD5；鉴权 sessionStorage `__xigua_client_token__`）→ XHR FormData POST COS → `resourceUrl` 直链。旧路径（window.oss / catbox / 0x0.st / uguu）全灭，勿回退。

---

## 5. 本机环境约束（Windows）

### 网络 / Git
- **git push 协议通道标准解法 = GitHub Git Data API 推送器**（`D:\Desktop\gh-api-push.mjs`，2026-12-16 重建并冒烟通过）。背景：2026-10 时代理只放行 api.github.com、github.com CONNECT 502；2026-12 环境为 env 代理 `127.0.0.1:11050` + curl 需 `--ssl-revoke-best-effort`（schannel 吊销检查必失败 CRYPT_E_NO_REVOCATION_CHECK）。无论网络形态如何变化，**API 推送器始终可用且 SHA 与本地逐字节一致**，作为标准通道。
- curl 访问 GitHub 一律加 `--ssl-revoke-best-effort`；代理端口会随环境漂移（12040→11050），探测方式 `exec 3<>/dev/tcp/127.0.0.1/<port>`。
- GCM 位置随 WorkBuddy PortableGit 版本升级而迁移（2026-12 现役：`C:\Users\zuoyouyou\.workbuddy\binaries\PortableGit\versions\1.3.0\mingw64\bin\git-credential-manager.exe`，2026-10 时在 E:\WorkBuddy\...）→ **不要写死路径**，动态定位（gh-api-push.mjs 已内置 resolveGcm）。**取凭据必须带 `username=Maxkore-Geek`**（凭据库有 4 个 github.com 条目，不带 username 进交互 → SIGTERM 无输出）。
- SSH 通道不可用（`~/.ssh` key 认证身份恒为 chen-shi1，对 VaIMod/VaIMod 无写权限）。
- `gh` CLI 未装；CI 状态查 `api.github.com/repos/VaIMod/VaIMod/actions/runs?nocache=<随机>`（不带随机参数命中缓存）。
- commit 沙箱内可正常完成；deploy/push/真机探针需沙箱外。
- 代理偶发 502 抖动（几分钟自愈）：`push | tail` 管道吞退出码，重试判定必须用 `$?`。

### 工具链
- 托管 Node：`C:/Users/zuoyouyou/.workbuddy/binaries/node/versions/22.22.2-*/node.exe`（旧 22.22.2-5 已不存在）。
- bash 缺 coreutils（head/tail/tr 部分不可用），且 bash 会弄坏 `node -e` 里的转义 → **复杂脚本一律写成 .mjs 文件跑**。
- PowerShell 工具 stdout 不回显 → 写文件再 Read。
- 长命令前台会被 watchdog SIGTERM → 一律后台托管。
- 沙箱拦截：`sc.exe`、`Add-Type`、`Start-Process` 拉 shell；需要提权时把手动命令交给用户。
- 浏览器自动化：本机只有 Edge。Edge headless 截图直连最稳（`--headless --screenshot --force-prefers-reduced-motion`，不加 reduced-motion 会被入场动画 opacity:0 干扰）。agent-browser 易僵死；bsk daemon 需后台托管且每次调用带 `BSK_AUTO_START=0`。
- Rust 工具链：cargo 1.98.1（PATH 需带 `~/.cargo/bin`）；Dev-C++ 32 位 MinGW32 污染 PATH 的修复法见 2026-10-01 日志（x64 as.exe 补进 rustup self-contained）。
- MSYS PATH：`export PATH="D:/foo:$PATH"` 会被丢弃，必须 POSIX 风格 `/d/foo`。

### 文件
- ⛔ **用户工作日志 `D:\Desktop\工作日志.js` 永不编辑**。
- 桌面在 `D:\Desktop`；本机有 VirtualBox 7.2.6 / VMware 26，清理模拟器时 `system32\DRIVERS\VBox*.sys` 是 Oracle 的绝不能删。

---

## 6. 经验教训（精华，按主题）

### 6.1 v44 toStrig 事故（最重要）
- 根因：我方曾全局替换 `Function.prototype.toString` + 劫持 `.bind` → 第三方反篡改 SDK（加载时存原生引用+原型装别名 `toStrig`，稍后比对 `!== saved` 判被 hook → 对抗分支恢复原生并清别名）→ 业务代码 `Function.toString.bind(x).toStrig(...)` 抛 TypeError 崩页。
- 取证方法论：报错坐标逐字符对位（`<anonymous>:1:26` 的第 26 列正好是 `.toStrig` 的 `.`）；bound function 只继承 `[[Prototype]]` 不继承自有属性 → 别名必在 Function.prototype 上；`system:15:716551` 落在我方产物第 14 行内 → 报错就在我方脚本触发链。
- 修复：函数级 own-property 伪装 + `Function.prototype` 零接触 + bind 劫持退役改定向 VM 构造器捕获 + 原型 Symbol 标记改 WeakSet。性能同步收益：巡检单拍 0.10→0.0132ms（7.6×），bind 热路径 -19%，toString 检测面 -18%。

### 6.2 隐身 / 反检测
- 包装位置匹配原生特征：原生在原型上的方法挂原型（挂实例 = own property 指纹 + 遮蔽原型杀死后续钩子）。
- `[LegacyUnforgeable]` 方法（location.assign/replace）不可包装——写代码前 `typeof Location.prototype.assign` 实证。
- 探针判"钩子在位"用**引用恒等**，别用 toString 字符串（全链伪装 native 后字符串判据必然失效）。
- permissions 伪造的正确姿势是**镜像真实值**（自相矛盾本身是指纹）。
- 不留可枚举指纹：WeakSet/WeakMap 替代原型 Symbol 标记与实例可枚举属性（v38 差分探针 8 项修复的统一思路）。
- 间接 eval 载荷顶层 `var` 全漏成 window 键 → 载荷必须包 IIFE；Svelte 全局隔离（uid/版本写 `window.__svelte`）→ vite 构建期替换进模块局部。
- 只对**已存在的键**设访问器陷阱；给缺失键 defineProperty 访问器 = gopd 形态差分实锤（v38 第 8 通道退役、S1 修复）。

### 6.3 性能方法论
- 绝对耗时受机器状态影响可达 2 倍 → **同进程交替 A/B（A/B/A 交叉）取中位数**才可判定收益。
- 区分三类开销：逻辑开销 / 包体解析开销 / 测量顺序偏差（dummy 脚本对照法）。
- 混淆 megamorphic 调用点固有税 ~0.12ms/call；极端混淆强度 vs 运行时性能物理互斥（rc4 解码链是大头）。
- 混淆配置随机 seed 曾致同代码挂载差 1.4 倍 → 固定 seed 是性能基线可复现的前提。
- 性能修复里"跳过快照同步"这类小优化会引入语义回归——快速通道语义必须保留。
- M1 已知权衡：全量混淆下 3000 节点挂载 +2~3s（保护优先，用户拍板维持）。
- Svelte 5 `$state` 深代理数千变量对象 = 性能黑洞：整表只读/引用复用场景一律 `$state.raw`。
- 变量轮询不要"每拍全量重建 + 字符串摘要"：`collectVariables` 单趟遍历 + 条目级引用/内容/锁定快照比对 + `changed` 标志（无变化不发事件）；面板收起 / `trueHidden()` 时不采集；节流分 `auto(100ms) / urgent / force` 三档。
- DOM 隐身钩子做宿主祖先链快路径：非插件宿主子树内直接走原生查询/遍历（`mayContainProtected` / `isHostParent`），避免每个 `querySelectorAll`/`children` 都拷贝过滤。
- 混淆层性能税主要是字符串数组解码（`stringArrayEncoding: base64`）+ CFF；备选方案见 `.perf-profiles` 实验结论：关 CFF 体积 704.9→524.8KB、面板场景 CPU 减半但 `getVariables` 几乎不变 → **CFF 保留、不动混淆强度**（M1 权衡）。
- 剖析台：`scripts/perf-profile.mjs`（jsdom 同 realm 假 VM，可 `--vars/--targets/--sync-vars/--panel` 控制场景）+ `scripts/perf-parse.mjs`（cpuprofile 按 eval 行号映射回 bundle 源码行）。

### 6.4 测试 / 探针设计
- 产物验证禁用 `node:vm` 独立 context（跨 realm 内建对象不同 → `pageHidden()` 假阴性）；用 **jsdom 同 realm**（jsdom ^26.1.0 已进 devDependencies）。
- 时间压缩：把 400ms/2000ms 巡检延时压到 25ms，保留真实定时器语义（产物内部 `await setTimeout` 纯虚拟时钟会死锁）。
- 探针造攻击样本要走**未挂钩路径**（DOMParser / Range.insertNode）——前面的钩子会把常规 API 造样本的路也拦掉。
- 混淆产物随机 XOR 密钥 → 字节级比对无效；但固定 seed 下第一层（stage A）跨构建可复现，可作对照基线。
- 判"FAIL 是不是自己引入的"：给新段加 localStorage 开关 → baseline 副本对比跑（比 git stash 安全）。
- 中断恢复后必须先 `svelte-check` 全量收敛再继续（Svelte 模板局部删除极易留孤儿闭合标签）。

### 6.5 沙箱保真度 / 假阴性
- `Document.prototype.hidden` 等跨 realm 差异会让守卫 tick 提前 return，表现为"反制层没跑"——假阴性比崩溃更危险。

---

## 7. 当前状态快照（2026-12-17 v46 性能治理）

- HEAD = 本轮 perf 提交（基于 v45 `de68041`）；本地已构建 `dist/VaIMod.user.js`（704.9KB，CFF 保持开启），**尚未推送 / 发布**。
- 全量回归（v46 交付时）：verify:artifact 23/23 · tostring-safety 26/26 · antitamper 19/19 · ext-registry 47/47 · guard-chain 12/12 · hardlock 15/15 · hardlock-ab 反制成立 · sideeffect 9/9 · upload 16/16 · probe:perf 巡检 0.0157ms/拍（0.0008%）· check 0 错 0 警 · tsc 通过。
- v46 性能实测（jsdom，生产混淆产物，`scripts/perf-profile.mjs`）：300 变量 + 运行中改值 + 面板展开 采样窗口 CPU 96.2% → 7.9%（110ms/1395ms，`getVariables` 12→3.57ms）；1000 变量闲置面板收起 采样窗口 15ms/403ms = 3.7%（仅按需 `getVariables` 13.1ms，周期轮询不再全量重建）；面板收起 + 运行中改值 15% → ~2%。
- 混淆配置维持原强度（CFF true / 0.4、base64 字符串数组、seed 20261024、debugProtection false、selfDefending false），本轮未改 `scripts/obfuscate.mjs` 语义。

### ⚠️ 交接缺口（已知丢失项）
- 旧 workspace（含 `vaimod-verify/` 全套与 probe-yinsec / leakdeep / stealth / csp / lock / obf-hardened / net-firewall / va-hardening / ui-guard / alias-config / config-v2 / default-tabs / tabs / mount-aba / gensan / run-all.sh）**已随 workspace 清理丢失**。现役探针 = 仓库 `scripts/` 下 9 个 + verify-artifact-behavior。重建规格见各日志与 `docs/SKILLS.md` §9。
- `D:\Desktop\gh-api-push.mjs` 原件已丢失，2026-12-16 按 MEMORY.md 记载的方法重建（用法见 SKILLS.md §7）。
- `docs/TODO.md` 为用户维护的待办，接手任务前先读。

---

## 8. 已知权衡与用户偏好

- 极端混淆强度 > 运行时性能（M1 权衡，用户拍板维持）。
- `Function.prototype.toString.call()` 可读包装源码的取舍被接受（换第三方自检面零污染）。
- VaIMod 不做数据造假类功能；不做"刷量测试"修复/增强。
- UI 反馈必须修到"具体现象消失"为止；交付看结果不看说辞。
- 用户偏好「脚本拦截/配置」式解法而非改源码（对宿主站而言）。

---

## 9. v48：VM 钩子协作 + 长时运行性能治理（2026-12-17）

背景：Void Apex 插件（`void-apex.plugin.js`，React 18 + 自挂 VM 钩子）在 VaIMod 面板中运行卡顿 / 长时卡死。根因与修复：

- **扩展管理器钩子回调无界增长（卡死主因）**：`secure-guard` / `sig-guard` 每 2s `onVmTick` 用新箭头函数调 `hookExtensionManager(vm, cb)`，而 `ext-watch` 的回调表是 `Set<() => void>` → 每拍累加一条；每次扩展 register/load/inject 都触发 O(分钟) 次 `find/enumerateInstances`。改法：`ext-watch` 回调表改 `Map<key, cb>`（`key ?? cb`），调用方传固定 key `'secure-guard'` / `'sig-guard'`（幂等覆盖，表长恒为 1 项/模块/vm）。
- **重复全量净化**：`secure-guard.ensureTick` 里的 `sanitizeRuntime(vm)` 与 `ext-sanitize` 自己的 `onVmTick` 重复 → 每拍双倍 `enumerateExtensions + classifyExtension`；已从 secure-guard 移除（只保留 ext-sanitize 一份）。
- **防篡改拍空转**：`ext-antitamper.releaseDeadExtensions` 原先每拍先 `enumerateExtensions` 再判受控 id；改为先 `lockedExtIdsOf(vm)` 为空直接 return；`shadowInjectBlockly` 无受控键时直接早退不读 `globalThis.Blockly`。
- **startHats 钩子协作（防止伪装泄露 / 链断裂）**：`secure-guard.hookStartHats` 改命名函数 + `markNative(...,'startHats')`（旧实现是裸箭头函数无伪装）；`ext-antitamper.ensurePausedGuard` 在原 `startHats` 已呈原生伪装（`toString` 含 `[native code]`，如插件包装）时改用 `markNative(guard)`，不再 `markFakeSource(guard, nativeToStringOf(orig))`（旧逻辑会把插件真实包装源码挂到 `runtime.startHats.toString()` 上，既暴露又破坏原生性）。
- **DOM 热路径 O(1) 索引**：`dom-utils` 新增受保护宿主祖先集合 `protectedAncestors` 与父节点集合 `protectedParents`（`protectNode` / 宿主插入 / `healHost` 重挂时增量登记），`mayContainProtected` / `isHostParent` 从 O(宿主×树深) 降为 Set 查询；新增 `forEachProtectedHost` 零分配遍历，`ui-guard.reattachDetachedHosts` 不再每次 `Array.from` 拷贝宿主表。
- **sig-guard DOM 订阅过滤**：旧实现对全文档任意 class/style/childList 变更都排 50ms `purgeMaskStyle`；现仅在 style 写入命中 `ui-base`/三个修改器 id 或新增节点带这些 id 时调度。
- **插件侧协作（Void Apex 模板 + dist 同步重建）**：
  - `ctx.vm` 新只读句柄（`get()` 返回 `bridge.rawVM`、`subscribe(cb)` 在 VM 就绪/切换时回调，PluginTab 注入；补丁 ctx 保持 `null`）。插件 `findVm` 优先 `ctx.vm.get()`，宿主存在该句柄时彻底禁用 window/DOM/fiber 暴力扫描（旧实现每 500ms 全量扫 window 属性 + DOM + React fiber 深度 400，未命中持续 120s）；无宿主句柄时也加 8ms/8000 节点扫描预算、字符合并根查询、先直连 `window.vm/_vm/Scratch.vm`。
  - 心跳 300ms 不再每拍 `emit()`（旧实现使 React 整树以 3.3Hz 重渲染），改为每 20 拍（≈6s）刷一次计数；skin/heartbeat 定时器加 `na.inited` 门控。
  - `enableAll` 在 VaIMod 宿主下默认不接管 `Error.prepareStackTrace`（`l.spoof=false`，可面板手动开启），对齐 VaIMod v45「保持 V8 原生 Error」纪律。
- 回归：`check` 0 错 0 警、`tsc --noEmit` 通过、插件 `scripts/test-plugin.mjs` 105/105、VaIMod 全量探针（guard 12 / ext 47 / antitamper 19 / tostring 26 / hardlock 15 / sideeffect 9 / hardlock-ab / scene 54 / upload 16 / verify:artifact 23）全过；联跑诊断（jsdom + 真插件 dist + 新构建）engine 经 `ctx.vm` 立即接管、players=3、`Error.prepareStackTrace` 未被改写（hasSpoof=false）、无报错、事件循环延迟 avg≈17ms。

---

## 10. v53：账号门禁 + 设备授权 + 插件集市安全加固 + 去注释/去Emoji（2026-12-18）

- **VaIMod 必须登录**：`src/core/account.ts` 管令牌（`localStorage['vaimod_account_v1']`）与设备授权流；主面板未登录时只渲染 `.svp-authgate` 登录门禁，补丁插件 `unmountPatchPlugins()`、tabs/headless 插件/设置均不渲染。浏览器打开 `https://vaimod.pages.dev/PM/?device=CODE` 登录并确认授权后，客户端轮询 `POST /PM/api/auth/device/token` 拿到一次性 Bearer 令牌。
- **后端设备授权**：新增 `device_grants` 表（`database/migrations/002_device_grants.sql`），路由 `auth/device/code | token | approve`；`getAuth` / `destroySession` 支持 `Authorization: Bearer`；CORS 仅对 `https://www.ccw.site` / `https://ccw.site` / 本地 8765 回显 Origin；写接口保留同源 + `X-PM-Client: web` 校验。
- **审核台**：`/PM/` 静态导航不再含审核台链接，仅管理员登录后由 `market.js` 动态加入；新增 `functions/PM/AC/_middleware.js`，非管理员访问 `/PM/AC/*` 直接 302 到 `/PM/#login`。
- **插件集市安全**：列表/详情返回 `sha256`、`scanLevel`（详情含 `scan.warnings`）；主面板 `MarketPanel.svelte` 安装前校验 SHA-256（详情接口 + `X-Content-SHA256` 响应头）、拒绝 `blocked`、`review` 二次确认、禁止从外部地址安装 `patch` 类型；扫描规则补齐 `constructor.constructor`、字符串下标访问 eval/fetch、`document.write`、字符串定时器、`importScripts`、`__proto__`、`window.open`、`top/parent/opener` 访问及大量 `\x`/`\u` 转义；PBKDF2 迭代 6 万 → 10 万。
- **默认标签页**：`TABS_SCHEMA_VER = 4`，默认仅启用 `vars` + `ccw`；旧设置迁移一次性关闭 `market`。
- **去注释 / 去 Emoji**：`public/*.html`、`404.html`、`public/PM/**`、`public/assets/*` 清空 HTML/CSS/JS 注释；插件图标不再接受 Emoji（1–2 个中文/字母/数字），前端回退内联 SVG 或首字。
- **构建/验证**：`npm run check` 0 错 0 警；`v53` 构建通过；本地 wrangler pages dev 实测设备授权全链路（code → register/login → approve → token → me → logout → me=null）、`/PM/AC` 未登录 302、管理员 200、390px 无横向溢出。

---

## 11. v54：安全加固 + 封禁原因 + 角色矩阵 + 勋章体系 + 头像修复 + 后台改版（2026-12-19）

- **安全加固**：`assertSameSite` 强制要求同源 `Origin`（缺失即 `BAD_ORIGIN`），`Sec-Fetch-Site` 非 `same-origin` 拒绝；未知来源 OPTIONS 不再回显 `Access-Control-Allow-Origin: *`；`sessions` 新增 `client('web'|'device')/device_name/last_seen_at`，`requireUser(..., {web:true})` 对设备 Bearer 调用管理写接口返回 403 `WEB_SESSION_ONLY`；所有管理写操作强制 web 会话 + 独立 `rateLimit` 桶；`/auth/me` 匿名改为 401 `UNAUTHENTICATED`（成功返回 `{user, client}`）；插件扫描器新增 `decodeEscapes` 双源扫描（`\x`/`\u` 解码后再匹配），新增 `document.createElement('script')`、`['constructor']`、`Reflect.construct`、`window['eval']` 等 CRITICAL 与 `String.fromCharCode`/`new Image`/`location=` 等 WARN，复审通过时用复审报告覆写 `scan_report`。错误体支持 `details`（`ApiError(status,message,code,details)`、`fail(...,details)`）。
- **会话管理**：`GET /auth/sessions`、`POST /auth/sessions/revoke`（`one|others|all`，撤销当前会话返回 `signedOut:true`）；`/PM/` 账号资料卡新增「登录设备」列表（当前会话标记、单个下线、退出其他设备），`deviceApprove` 以 `client:'device'` 建会话。
- **封禁原因**：封禁账号登录返回 403 `BANNED` 且 `details.reason`，登录框红框显示「账号已被封禁：<原因>」，并写 `auth.login_banned` 审计；登录先判封禁再清失败计数。
- **角色矩阵**：`setUserRole` 放宽到 `super_admin` 起步，由 `security_admin` 决定上限——`security_admin` 可授予 developer/admin/super_admin（不可改自己、不可改 security_admin）；`super_admin` 只能授予 developer/admin、不可动 `super_admin` 目标；`admin` 不可改角色。`banUser` 仍 `super_admin`，仅 `security_admin` 可封 `super_admin`。
- **勋章体系**：新增 `medals`（名称唯一、说明、颜色 8 色、字形 1–2 字、排序）+ `user_medals` 表（`database/migrations/003_medals_sessions.sql`）；`functions/_lib/medals.js`（校验/查询/附带）；接口 `GET/POST /admin/medals`、`PATCH/PUT/DELETE /admin/medals/:id`（super_admin + web）、`POST /admin/users/:id/medals`（admin + web，`action: grant|revoke`）；`/auth/me`、登录、资料更新、用户列表均附带 `medals`；公开资料 `GET /PM/api/profile/:username` 返回用户信息 + 勋章 + 已上线插件；`common.js` 提供 `medalNode/medalsRow/initialsOf`，`/PM/` 资料卡、公开资料弹窗、审核台用户列表/详情、userscript 设置页账号卡片均展示勋章。
- **头像 bug 修复**：根因为旧 `market.js` 直接把原图 DataURL 塞进 `pendingAvatar`（超限/被拒）且残留 `profileAvatar` 字段。现 `renderProfile()` 用 canvas 居中裁剪 256×256 输出 ≤200KB 的 WebP/JPEG（复用 `prepareImage`），保存后以 `data.user.avatar` 重渲染；无头像时明确 `pm-avatar-empty` 首字占位。
- **审核台改版（参考 XinBlog）**：`/PM/AC/` 重写为侧边栏 + 顶栏 + 卡片式内容区（哈希路由 `#dashboard/#plugins/#users/#medals/#audit`），新增 `public/PM/assets/admin.css`、重写 `admin.js`/`AC/index.html`；概览含 7 项统计、近 14 天注册/投稿趋势、最近操作、待审核快查；用户管理对话框内分角色/封禁/勋章三块按 `ROLE_RANK` 控制按钮显隐；勋章管理含颜色/字形/排序可视化选择；侧边栏可折叠（`localStorage` 记忆）、≤900px 变抽屉；审计日志支持按 kind（plugin/user/medal/auth）筛选。
- **验证**：`npm run check` 0 错 0 警；`SCRIPT_VERSION=v54` 构建通过；本地 e2e 52/52（鉴权、角色矩阵、封禁原因、勋章、设备会话 web-only、资料头像、审核台 ACL/overview/audit 过滤）；`probe:tostring` 26/26、`verify:artifact` 23/23；无头 Edge 桌面 1440 + 移动 390 截图核对 `/PM/` 与 `/PM/AC/` 各页（无横向溢出、无错位）。
- **部署注意**：线上 D1 必须先执行 `003_medals_sessions.sql`（`sessions` 新列缺失会导致登录 INSERT 失败），再推送触发部署。

---

## 12. v55：多库拆分 + 评价系统 + 投稿自定义 + 媒体库 + 屏蔽审核回收站 + 公告 + 登录/授权弹窗修复 + 文档/教程页（2026-12-19）

- **三库绑定**：`wrangler.toml` 新增 `DB_CONTENT`（vaimod-content：`plugins / plugin_versions / plugin_reviews / media`）与 `DB_SOCIAL`（vaimod-social：`medals / user_medals`），主库 `DB`（vaimod-pm）保留 `users / sessions / audit_logs / device_grants / announcements`。`functions/_lib/db.js` 提供 `mainDb / contentDb / socialDb / findUsersByIds`（跨库不 JOIN，用户信息主库分批 IN 后内存关联）；`medals.js`、`routes/plugins.js`、`routes/admin.js` 全部改用多库助手。建库脚本：`database/schema.sql`（总览）、`database/content.sql`、`database/social.sql`、`database/migrations/004_announcements.sql`、`database/migrations/005_content_shield.sql`。
- **登录页闪烁 / 登录体验**：`market.js` 首屏不再注入 `skeletonCards`（只保留 `.pm-loading` 文案）；`mountTurnstile()` 改 `appearance:'interaction-only'`，只在弹窗打开时挂载一次（`state.tsMounting` 防重入），主题切换不再销毁重建；`.pm-turnstile` 不再预留大块黑底高度 → 无黑框闪烁。登录表单支持记住账号（`localStorage['vaimod_last_login']`，只记用户名/邮箱）、密码显隐、CapsLock 提示、忘记密码提示、注册密码强度条与校验。
- **设备授权弹窗**：`src/ui/VaIModPanel.svelte` 的 `startDeviceLogin()` 移除 `window.open('about:blank','_blank')` 与 `popup.location.href`/`popup.close()`，只展示授权码、倒计时轮询与普通链接；`/PM/` 侧 `closeDeviceDialog()` 统一处理关闭按钮、遮罩点击、取消、`close` 事件并清理 URL `?device=`（按钮、遮罩、取消、完成均调用）。
- **评价系统**：内容库 `plugin_reviews(id, plugin_id, user_id, rating 1-5, content, reply, reply_at, reply_by, created_at, updated_at, UNIQUE(plugin_id,user_id))`；接口 `GET/POST /plugins/:slug/reviews`、`DELETE /plugins/:slug/reviews/mine`、`POST /reviews/:id/reply`（作者或 admin+）；`recomputeRating` 统计 COUNT/AVG 回写 `plugins.rating_avg/rating_count`；列表返回 `summary{ratingAvg,ratingCount,distribution{1..5},canReply}`；前端 `common.js` 新增 `starsNode()`，卡片/详情展示星级、分布条、评价表单/我的评价/删除/作者回复；审核台新增「评价管理」（`GET /admin/reviews?q=&rating=&page=`、`DELETE /admin/reviews/:id` 删后重算）。
- **投稿自定义**：插件表新增 `repo_url / demo_url / min_version / screenshots(JSON 媒体 ID 数组) / rating_avg / rating_count`；校验 `license ∈ LICENSE_OPTIONS(MIT/Apache-2.0/GPL-3.0/MPL-2.0/BSD-3-Clause/CC-BY-4.0/Proprietary/其他)`、URL 必须 https、`minVersion ^\d+\.\d+\.\d+$`、截图最多 3 张且必须是本人媒体；前端投稿表单增加协议下拉、项目主页/源码仓库/在线演示、最低 VaIMod 版本、Logo/封面预览与移除、最多 3 张截图（上传或从媒体库勾选复用）、`localStorage['vaimod_plugin_draft_v1']` 自动保存草稿（含清空草稿/取消编辑）。
- **媒体管理**：`media(id md_*, owner_id, plugin_id, kind, name, mime, size, width, height, data, created_at)`；接口 `GET /media/:id`（公开读取，`Content-Security-Policy: default-src 'none'; sandbox`）、`GET/POST /dev/media`（每人 80 张上限、单张 ≤512KB）、`DELETE /dev/media/:id`、`GET /admin/media?q=&page=`、`DELETE /admin/media/:id`（删除后 `detachMediaFromPlugins` 同步从插件 screenshots 解绑）。前端 `prepareImage` canvas 压缩后 DataURL 上传；后台「媒体管理」卡片网格展示缩略图/大小/尺寸/上传者/关联插件。
- **屏蔽审核（回收站）**：`plugins.shielded / shield_reason / shielded_by / shielded_at`；公开 `listPlugins / pluginDetail / pluginDownload / publicProfile / findLivePluginBySlug` 全部要求 `shielded = 0`；开发者在 shielded/offline 时不可编辑提交（403 `SHIELDED`/`OFFLINE_LOCKED`）；`reviewPlugin` 动作 `approve / reject / block / restore / online / offline`，`reviewPlugin` 禁止审核自己上传的插件（403 `SELF_REVIEW`），`reject` 必备注，`block` 必须填写屏蔽原因（400 `NOTE_REQUIRED`）；审核台「插件审核」新增「屏蔽回收站」chip（`GET /admin/plugins?trash=1`），卡片展示屏蔽原因/时间与「查看 / 恢复」，详情对话框对屏蔽插件只提供「恢复插件（移出回收站）」；`restore` 清零四列并以 `rescan` 覆写 `scan_report`。
- **插件信息编辑**：`GET/PATCH/PUT/DELETE /admin/plugins/:id`；`updatePlugin` 可改名称/分类/摘要/标签/协议/主页/仓库/演示/最低版本/介绍/更新日志；`deletePlugin` 仅 `super_admin` 且无 `live_version`（同时清理评价/版本/媒体解绑）。审核台新增「编辑信息」对话框。
- **公告**：主库 `announcements(id, title, content, kind info|warn|success, active, created_by, created_at, expires_at)`；`GET/POST /admin/announcements`、`PATCH/PUT/DELETE /admin/announcements/:id`（super_admin + web）；`/PM/api/meta` 返回最新一条生效公告 `announcement`；`/PM/` 顶部 `#annBanner` 展示，`localStorage['vaimod_ann_dismissed']` 关闭；后台「公告管理」（`#annDialog`）。
- **管理后台增强**：概览统计扩为 9 张卡（注册用户/已上线插件/待审核/插件评价/媒体图片/屏蔽回收站/累计下载/已封禁/勋章）；审计日志 kind 筛选补齐 `plugin / review / media / announcement / user / medal / auth`；`ACTION_LABELS` 新增各写操作标签；通用 `renderPagerInto` 分页；侧边栏新增评价管理/媒体管理/公告管理。
- **插件制作文档 / 教程**：新增 `public/PM/docs/index.html`（插件结构、类型、字段表、ctx API、市场元信息、安全扫描、投稿发布、审核/屏蔽/评价说明、FAQ）与 `public/PM/tutorial/index.html`（以「变量整理助手」为例的 8 步从零教程）；`/PM/` 导航与 hero 文案、「开发者中心」表单说明均加入两页链接；两页 `.doc-wrap{width:100%;min-width:0}`（对抗 `body` flex 列布局下的自动最小宽度扩张）、内联 code `overflow-wrap:anywhere`、表格包裹 `.doc-tablewrap{overflow-x:auto}`（390px 无横向溢出）。
- **验证**：`npm run check` 0 错 0 警；`SCRIPT_VERSION=v55` 构建通过（`dist/VaIMod.user.js` 约 784.6 kB）；`.tmp/e2e55.mjs` 61/61（角色注册、媒体上传/读取/隔离、投稿自定义字段与校验、审核上线、评价增删改/回复/权限/重算、管理员编辑插件、屏蔽回收站全链路、公告、后台媒体/审计/概览、静态页与资源）；无头 Edge（`.tmp-shots/shots55.mjs`）以真实素材种子数据覆盖 `/PM/` 登录弹窗（Turnstile 挂载后 4s 内 DOM 0 变更、容器高 0、无黑框）、注册强度条、插件详情/评价、开发者中心/媒体库、docs/tutorial 桌面与移动、后台全部新页面与对话框、移动端抽屉，全页 `scrollWidth ≤ innerWidth`。
- **部署注意**：线上 `vaimod-content` 必须先执行 `database/migrations/005_content_shield.sql`（否则查询 `shielded` 列报错）；确认 `vaimod-content` 已建 `content.sql`、`vaimod-social` 已建 `social.sql`、`vaimod-pm` 已执行 `004_announcements.sql`。

---

## 13. v56：公告独立页 + 独立管理后台 vmacp（Bearer）+ 批量审核与彻底删除释放空间 + 开发者下架/重投 + 媒体库 D1+KV 改造 + 多库多 KV + 主站登录区 + 插件自定义子页面/引擎 API（2026-12-19）

- **多库多 KV**：`wrangler.toml` 新增 `DB_MEDIA`（vaimod-media，id `cea9b9cd-0a53-494f-86e7-fde21c112068`）、`DB_AUDIT`（vaimod-audit，id `37ab5102-8a0a-4dc2-9085-2d5fa369197c`）与 `KV_MEDIA`（`3986b594ccf443f7a89f71a70c61055a`）、`KV_CACHE`（`007abc9407c142318c6d7e2165fd6f24`）；`functions/_lib/db.js` 提供 `mainDb/contentDb/socialDb/mediaDb/auditDb/kvMain/kvMedia/kvCache/mediaKvKey(id)=m:<id>`（绑定缺失回退主库/主 KV）。跨库不 JOIN：`findUsersByIds` 分批 IN 内存关联。
- **媒体库改造（参照 XinBlog）**：`database/media.sql` 建 `media` 元数据表；二进制写 `KV_MEDIA`（key `m:<id>`）；`functions/_lib/media.js`：`decodeDataUrl / mediaPublic / readMediaBytes`（KV → 旧 content.media 兼容，注意 KV 读取类型必须写 `'arrayBuffer'`，小写报 Unknown response type）/ `writeMediaBytes / readMediaMeta / deleteMediaRow / mediaUsage / digestBytes`；配额 120 张 / 25MB / 单文件 1MB（错误码 `MEDIA_FULL / MEDIA_QUOTA / MEDIA_STORAGE`），`GET /PM/api/media/:id` 返回 ETag/304、CSP `default-src 'none'; sandbox`、immutable 缓存；`/dev/media` 支持 `kind` 筛选并返回 `usage/limits`，删除返回 `freedBytes`；`/admin/media` 返回 `usage{count,bytes,legacyCount,legacy}` 与 `limits{perUser,bytesPerUser,maxBytes}`，支持 `q/kind/owner/page`，`DELETE` 释放 KV/元数据并解绑截图；旧库媒体仍按 legacy 兼容读取并在统计中显示「旧库兼容 N 张」。
- **彻底删除释放空间**：`functions/_lib/cleanup.js`：`clearPluginCache` 清 `KV_CACHE live:<slug>` + 旧 `KV pm:live:<slug>`；`purgePlugin` 删评价/版本/插件行 + 逐项判断插件归属及截图引用（排除其它插件复用）后 `deleteMediaRow`，返回 `{freedBytes, mediaDeleted, mediaFreedBytes, versionsDeleted, reviewsDeleted}`；`devDelete` 仅 `!live_version || unlisted` 可用（否则 `HAS_LIVE`），`deletePlugin` 仅 live 且非 offline/unlisted 时 `HAS_LIVE`。
- **开发者自管**：`POST /dev/plugins/:id/unpublish`（`unlisted=1`，清缓存，审计 `plugin.unpublish`；offline 返回 `OFFLINE_LOCKED`、重复 `ALREADY_UNLISTED`）；`POST /dev/plugins/:id/resubmit`（仅 rejected 或 published+unlisted，重扫源码后置 pending、清 `reject_reason/reviewed_by`，审计 `plugin.resubmit`；pending `ALREADY_PENDING`、在线 `ALREADY_ONLINE`）；全部公开接口（列表/详情/下载/评价/资料）加 `unlisted = 0`；`devUpdate` 重置 `unlisted=0`。
- **批量管理/审核**：`POST /admin/plugins/batch {ids(≤50), action: approve|reject|offline|online|block|restore|delete, note}`；`delete` 仅 `super_admin|security_admin` 且逐项走 `purgePlugin`（live 且未 offline/unlisted → `HAS_LIVE`）；`reject/block` 必填 note；逐项 try/catch 返回 `{action, okCount, failCount, results, freedBytes, mediaDeleted}`，审计 `plugin.batch_<action>`；`applyReviewAction` 抽取共用（approve 写版本+KV_CACHE `live:<slug>`、清 unlisted；online 校验 `live_version` 并清 unlisted；每步 `clearPluginCache`）；`listPlugins` 支持 `status=unlisted` 返回 `unlistedCount`。
- **审计库**：`database/audit.sql` 建 `audit_logs`；`audit()` 写 `auditDb`；`/admin/overview` 最近操作、`/admin/audit?kind=&q=>` 均读 `DB_AUDIT`（q 先主库匹配用户 id 再按 `actor_id IN` 过滤）；历史审计经 `.github/workflows/d1-migrate.yml`（手动 workflow_dispatch：db+file/command/audit_history）+ `scripts/migrate-audit-history.mjs` 从 vaimod-pm 复制到 vaimod-audit（线上已迁 30 条）。
- **独立管理后台 vmacp**：源码在仓库 `vmacp/`（同步副本 `D:/Desktop/文件/vmacp`），线上 `https://vmacp.pages.dev/`（CI `deploy-cloudflare` 自动 `pages project create/ deploy vmacp`）；`vmacp/assets/config.js` 设 `VAIMOD_API_BASE`（本地 `http://127.0.0.1:8788/PM/api`，线上 `https://vaimod.pages.dev/PM/api`）；`common.js` 支持 `VAIMOD_API_BASE`（`IS_CROSS_API`、`credentials: omit`、`ADMIN_TOKEN_KEY='vaimod_admin_token'`、`getAdminToken/setAdminToken`、401 触发 `vaimod:auth-expired`）；`admin.js` 新增 `gateLogin`（账号密码+Turnstile，`POST /auth/login` 带 `admin:true` 取 `token` 存 localStorage 后 reload）、`MARKET_URL` 跨站跳主站、Bearer 自动附加；`_headers` noindex + CSP。后端：`http.js isAdminOrigin`（内置 `https://vmacp.pages.dev` + `env.ADMIN_ORIGINS` 逗号追加）→ CORS 回显 Origin、允许 `Authorization`、**不**返回 `Access-Control-Allow-Credentials`；`getBearerToken`；`app.js` 入口对管理来源除 `/auth/login|register` 外全部（含 GET）强制 Bearer（403 `TOKEN_REQUIRED`）；`auth.js login` 仅 `body.admin===true` 时在响应附带 `token`；`getAuth` 优先 Bearer；`assertSameSite` 管理来源免同源/CSRF 但要求 Bearer；`/PM/AC/_middleware` 仍保留（同源后台）。
- **公告独立页**：公开 `GET /PM/api/announcements?page=&limit=`（仅 active 且未过期，返回 `{items,total,page,limit}`，`Cache-Control: public, max-age=20`）；新增 `public/PM/announcements/index.html` + `public/PM/assets/announcements.js`（分页、种类色条、空态）；`/PM/` 横幅保留并加「全部公告」链接；`meta.announcement` 仍返回最新一条。
- **主站登录区**：`public/assets/site.js` 追加 `initSiteAuth()`：顶栏 `header.top .hdr-tools` 注入 `#siteAuth`，`GET /PM/api/auth/me`（credentials include）：未登录显示登录/注册（→ `/PM/#login`、`/PM/#register`）；已登录显示头像/首字+昵称+角色徽章（→ `/PM/#dev`）、管理员额外「管理后台」→ `https://vmacp.pages.dev/`、退出按钮（`POST /auth/logout`）；`site.css` 配套样式与 1024/560px 响应式；全站静态页资源版本 `?v=56`。
- **UI 修复**：`pm.css` 按钮组 `.pm-card-btns/.pm-mini-btns` 加 `align-items:center;gap:8px`、`.pm-form-actions` gap，`pm-dialog-card .pm-form .pm-btn{width:auto}`（块按钮 `.pm-btn-block`）；`admin.css` 追加批量栏 `.ac-batchbar`（sticky）、用量条 `.ac-usage*`、登录门禁 `.ac-login-form`、`ac-gated` 隐藏页标题；审核台列表卡片加多选 `.ac-pick`、`unlisted → 作者已下架` 徽章、批量操作栏与「批量彻底删除」；媒体页加 kind 筛选与用量说明；审核/编辑弹窗展示删除可释放空间与媒体张数。
- **VaIMod 本体**：`src/core/plugins.ts` 支持 `pages:[{id,name,html,css,code,refresh}]`（最多 8 个，id `/^[a-z0-9][a-z0-9_-]{0,23}$/`）与 `PluginRuntimeApi{openTab,openPlugin,listPlugins,listTabs,getVariables,toast}`；解析/序列化、`ctx.api`、`ctx.openPage(id)`；`settings.ts` 支持 tab id `plug:<pluginId>:<pageId>`（`pluginTabId/pluginPageOfTab`，`isTabId` 正则）；`VaIModPanel.svelte` 计算 `pluginTabIds`、`pluginForTab`、`pluginNames`，`bootSettings` 展开全部页面，`runtimeApi` 实现并挂 `window.VaIMod.api` / `window.VaIModRuntime`（清理时删除），`<PluginTab>` 传 `runtimeApi`；`plugin-registry.ts` 补 ctx 字段；`SettingsOverlay.svelte` 子页面标签显示 `插件名 · 页面名`。
- **文档/教程**：`public/PM/docs/index.html` 新增「自定义页面（pages）与引擎 API」「开发者自管、审核与管理后台」「媒体库与多库存储」「公告页」等章节并重排编号；`public/PM/tutorial/index.html` 新增 6.5 自定义子页面示例与 §8 下架/重投/彻底删除；两页与公告页内联 module 脚本改为外链 `public/PM/assets/static.js`（`/PM/*` CSP `script-src 'self'` 拦截内联 module）。
- **验证**：`npm run check` 0 错 0 警；`SCRIPT_VERSION=v56` 构建通过；本地 `.tmp-v56/e2e56.mjs` 142/142（多库/KV、Bearer 门禁与 CORS、公告分页、媒体上传/读取/ETag/配额（25MB、120 张实测触发）/legacy 兼容、下架/重投/删除释放、批量审核 7 动作+权限+部分失败、审计与总览、静态资源）；无头 Edge `.tmp-shots/shots56.mjs` 桌面 1440 + 移动 390 共 27 张截图、全页无横向溢出、弹窗/批量栏按钮无重叠、vmacp 门禁与 Bearer 登录态正常；线上验证 `/PM/api/announcements`、`/PM/announcements/`、主站 `site.js?v=56`、vmacp HTML/config、预检 204（ACAO 无 Credentials）、无 Bearer 403 `TOKEN_REQUIRED`、伪 Bearer 401。
- **部署/运维**：线上迁移已通过手动工作流 `D1 Migrate (manual)` 完成：`vaimod-media`（`database/media.sql`）、`vaimod-audit`（`database/audit.sql`）、`vaimod-content`（`006_plugin_unlisted.sql`）、审计历史复制 30 条；后续 DDL 变更优先用该 workflow_dispatch（避免用本地 wrangler 直接连线上，本机无该账户凭据）。线上旧媒体数据仍留在 `vaimod-content.media` 走 legacy 兼容读取，未迁移到 DB_MEDIA/KV_MEDIA。

---

## 14. v57：人机验证双组件 + 30 分钟免重复验证 + 独立后台先验证后渲染 + 主站顶栏单行化 + 公告条重做/公告配图 + 官网首页滚动 Banner + 状态站 vmrts + 官方 QQ 机器人（2026-12-19）

- **人机验证双组件**：主站组件 sitekey `0x4AAAAAAG14P2u_lI1qZs7j`（`wrangler.toml` 的 `TURNSTILE_SITE_KEY`），独立后台组件 sitekey `0x4AAAAAAG3PVqO4XKjlX1OZ`（`TURNSTILE_SITE_KEY_ADMIN`，只写在 `[vars]` 里，公开信息）；服务端 `verifyTurnstile(env, request, token, {scope, action})` 按来源选密钥：管理来源（`isAdminOrigin`）用 `TURNSTILE_SECRET_KEY_ADMIN` + `action=admin_login`，其余用 `TURNSTILE_SECRET_KEY` + `action=auth`；正式密钥下强校验 action 与 hostname（`TURNSTILE_HOSTS` / `TURNSTILE_ADMIN_HOSTS`，默认 vaimod.pages.dev / vmacp.pages.dev），Cloudflare 测试密钥（1x/2x/3x）跳过严格匹配以便本地与自动化测试；错误码区分 `TURNSTILE_MISSING / TURNSTILE_FAIL / TURNSTILE_ACTION / TURNSTILE_HOST / TURNSTILE_MISCONFIGURED`。
- **CSP 放行**：Turnstile 需要 `connect-src https://challenges.cloudflare.com`（此前 /PM/* 与 vmacp 的 CSP 只放行 script/frame，导致组件初始化失败）→ `public/_headers`、`vmacp/_headers` 已补；vmacp 另放行 `img-src blob:`。
- **30 分钟免重复验证**：`security.js` 新增 `verifyTurnstileWithGrace()`：验证通过后写 KV `pm:tsok:{kind}:{sha256(identifier|ip)}`（TTL 1800s），同账号 + 同 IP 在 30 分钟内登录免重复验证（密码校验、失败锁定、限流、审计照旧）；前端不再硬性拦截「未完成验证」，改由服务端判定，未命中宽免才提示需要验证；集市人机验证区新增「重新加载人机验证」按钮（error-callback 时出现）。
- **独立后台先验证后渲染**：`public/PM/AC/index.html` 与 `vmacp/index.html` 的 `#acShell` 默认带 `ac-gated`（侧栏/页标题隐藏），`admin.js` 的 `init()` 在校验账户前先置门禁态并隐藏 `#adminApp`，校验通过（且角色 ≥ admin）才解除门禁 → 不再闪现管理员界面。
- **主站顶栏单行化**：`public/assets/site.css` 重写 header 段：`.right` 状态条移除、导航 `flex-wrap:nowrap`，1001–1180px 收紧间距，≤1000px 导航收进下拉菜单（`site.js` 注入 `.nav-toggle` 按钮 + `nav-ready/nav-open` 类，支持点击导航项关闭、Esc、外部点击关闭、>1000px 自动收起），无 JS 时回退横向滚动；`site.js`/`site.css?v=57`。
- **公告条重做 + 公告配图**：集市顶部公告改成细长条（左侧色条 + 缩略图 + 标题 + 一行摘要 + 全部公告 + 关闭），并改用 `.pm-wrap` 同宽容器对齐内容（此前 `max-width:1180px` 居中导致与正文错位），浅色主题改淡蓝底不再发白；公告新增 `image` / `link` 字段（`database/migrations/007_banners.sql`），管理员可在公告弹窗上传配图（`POST /admin/media` → DB_MEDIA + KV_MEDIA）；公告页渲染大图与「查看详情」。
- **官网首页滚动 Banner**：新增 `banners` 表 + 公开 `GET /PM/api/banners` + 管理端 `/admin/banners` CRUD + 后台「首页 Banner」页面（上传图片/标题/副标题/跳转链接/排序/启停）；`public/index.html` 增加 `#heroBanner`，`site.js` 渲染轮播（6 秒自动切换、悬停暂停、圆点导航），无 Banner 时整块隐藏。
- **状态站 vmrts.pages.dev**：仓库 `status/`（Pages 项目 `vmrts`：静态页 + Pages Functions）。`functions/_lib/status-core.js` 探测 6 个服务点（官网 / API / 集市 / 脚本 / 文档 / 后台）输出 status/latency，汇总 up/degraded/down；`/api/status`（全量）、`/api/ping`（机器人敲门查询）、`/api/status-text`（纯文本）；边缘缓存 10s，KV（可选，键前缀 `rts:`）存采样算 24h 可用率；状态页 30 秒轮询、无任何人机验证；主站页脚与集市页脚已加「服务状态」入口。
- **官方 QQ 机器人**：仓库 `qq-bot/`（零依赖 Node 实现：`ws.js` 自写 RFC6455 客户端，`index.js` 走 QQ 开放平台 Gateway（access_token + Identify + 心跳 + 重连），`commands.js` 实现 `/rts /RTS /status /状态`、`/公告`、`/版本`、`/统计`、`/可用率`、`/ping`、`/帮助`）；`--once <cmd>` 可离线打印指令结果、`--check-token` 校验凭据；systemd 单元 `vaimod-qqbot.service`。凭据只写本地 `qq-bot/.env`（已 gitignore），仓库仅保留 `.env.example`。
- **VaIMod 面板登录 about:blank**：旧实现先 `window.open('about:blank')` 再异步改地址（跨环境常失败 → 卡在空白页，用户还得再点一次「打开授权页面」）；v57 改为拿到 `verificationUri` 后**直接** `window.open(uri, '_blank', 'noopener,noreferrer')`（仍在点击的瞬态激活窗口内），界面保留「打开授权页面」按钮兜底，文案改为「已尝试在新标签页打开…」。
- **CI/部署**：`build.yml` 新增「同步后台人机验证密钥到 vaimod Pages」（GitHub secret `TURNSTILE_SECRET_KEY_ADMIN` → `wrangler pages secret put`）、「创建并部署状态站 vmrts」（复制到 `$RUNNER_TEMP/vmrts` 再 `pages deploy public`，避免误用仓库根 wrangler.toml）、「用 Cloudflare API 补 vmrts 的 KV 绑定」；新增手动工作流 `.github/workflows/turnstile.yml`（`action=list|sync`：查看/同步组件域名与用户会话时长；当前 CI token 缺 Turnstile 权限 → API 返回 10001，需在 CF 后台手动改或给 token 加权限）。
- **数据库**：新增 `database/migrations/007_banners.sql`（`announcements.image/link` + `banners` 表），线上已通过 `D1 Migrate (manual)` 执行（4 queries / 6 rows written）。
- **验证**：本地 e2e57 17/17（登录、30 分钟宽免二次登录免 token、管理端上传图片、Banner 增删改查、公开 Banner、公告带图、meta、静态资源）；无头 Edge 截图复核：主站顶栏 1440/1280/1100/1000/768/390 全部单行不换行、移动端菜单可展开、横向溢出 0；集市公告条与内容对齐且带缩略图；官网首页轮播渲染 1–2 张；独立后台首屏即门禁（`ac-gated` + `adminApp` 隐藏 + 侧栏隐藏）且人机验证区正常渲染。
- **遗留 / 待用户操作**：① CF 控制台给后台组件加域名 `vmacp.pages.dev`、给主站组件确认域名 `vaimod.pages.dev`，并把「用户会话有效期」设为 30 分钟（服务端已有 30 分钟宽免兜底）；② 主站组件对应的 secret 需与 `TURNSTILE_SECRET_KEY` 一致（若 CF Pages 环境变量仍是旧组件密钥，需在 CF 后台更新）；③ 想要我用 API 自动改组件，需给 CI 的 Cloudflare token 增加 Turnstile 读写权限；④ QQ 机器人需在 QQ 开放平台开启群聊/单聊/频道消息权限并拉进测试群，常驻运行（systemd）后才会在群里响应。


---

## 15. v59：图片可直接填 URL（插件 Logo/封面/截图 · Banner · 公告配图 · 头像）+ 集市顶栏收尾（2026-12-19）

- **图片 URL 直填**：所有需要图片的地方都支持「上传文件」或「直接填 https 图片地址」二选一：
  - 后端：`security.js` 新增 `IMAGE_URL_RE` / `validateImageUrl()`（仅 https，最长 500 字符）；`validateAvatar()` 接受 DataURL 或 https 地址；`plugins.js` 的 `validatePluginSubmission()` 允许 logo/cover 为 https、screenshots 为 `md_` id 或 https；`publicPlugin()` 的 `screenshotUrls` 对 https 原样返回（其余拼 `/PM/api/media/<id>`）。
  - 前端：`common.js` 的 `SAFE_IMAGE_RE` 放行 https，所有渲染的图片加 `referrerpolicy="no-referrer"`；投稿表单新增 `#logoUrl / #coverUrl / #shotUrl`（截图 URL 有「添加」按钮）；个人资料新增头像 URL 输入；后台公告 / Banner 弹窗新增「或填写图片 URL」；`pm.css` 新增 `.pm-url-input` 样式。
  - CSP：`/PM/*`、vmacp、状态站的 `img-src` 增加 `https:`（图片由**浏览器**直连拉取，服务端不做代理 → 无 SSRF 面；服务端只做协议与长度校验）。
  - 非法地址（`javascript:` / `data:text/html` / 非 https）一律 400 拒绝。
- **集市顶栏收尾**：① 移除导航下方的顶部公告横条（用户反馈"突兀的白条"，浅色主题下几乎发白）——公告改为导航「公告」项上的小圆点提示（有新公告时显示），公告页 `/PM/announcements/` 保留；② 「安装 VaIMod」与右侧主题切换器间距加大（导航项间距 6px、导航右内边距 18px、≤1240/1100px 逐档收紧），实测 1440/1280/1100 间距 154px 起。
- 提交：`08ef1f0`（顶栏 + 公告条）→ `a2a6524`（缓存版本号 v58）→ 本次（URL 图片 + v59 缓存版本号）。
- 验证：本地 e2e59 10/10（Banner/公告/头像接受 https 外链并原样返回、非法地址拒绝、表单含 URL 输入、CSP 放行 https）；截图确认导航单行、「公告」小圆点、投稿表单填 URL 后预览即时显示外链图。
