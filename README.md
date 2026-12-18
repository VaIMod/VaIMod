# VaIMod

Scratch变量操作面板
  
实时查看、修改并锁定角色变量。支持导入和导出配置模板。

## 功能

1.0.0 起官方内置模块为 **变量 / 云数据 / 插件集市 / 飞书**（原内置的「角色」「脚本」模块已从本体移除，后续版本不再自带）。功能全部在悬浮面板里完成，不修改作品本体。

- **变量**：实时查看并编辑当前作品的全部变量（含云变量），改动立即写回；支持新建 / 删除（进回收站）、显示别名、分组折叠、加入监视器。
- **云数据**：查看并编辑作品云数据 / 用户云数据；支持锁定——设定值与间隔后按周期自动写回，防止被作品逻辑改掉。
- **插件集市**：直接搜索官方插件集市并一键安装，也可以粘贴插件 URL 安装；已安装插件会以独立标签页出现在面板中（支持启停、自定义设置项与整包导入导出）。
- **飞书**：从变量内容（含云变量）自动捕获 webhook 登记机器人，支持文本 / @全员 / @成员 / 图片 / 卡片 / 文件等消息（默认关闭，可在设置中开启）。
- **安全**：内置防检测与反制模块，随脚本自动运行、无需配置，详见使用指南。

## 插件集市

- 集市首页：<https://vaimod.pages.dev/PM/>；审核台：<https://vaimod.pages.dev/PM/AC>
- 开发者注册（Cloudflare Turnstile 人机验证、DataURL 头像）后可在「开发者中心」上传插件源码、插件 Logo（图标）与封面。提交先经过静态安全扫描，再由管理员审核；审核通过后上线并生成可复制的插件 URL，管理员可随时下架 / 重新上架。
- 账号与权限：数据存放在 Cloudflare D1，Workers KV 承担会话热缓存、插件源码缓存与限流计数；口令使用 PBKDF2-SHA256 加盐散列存储。**首个注册账号自动成为系统唯一核心管理员「安全策略管理员」**，可授予他人超级管理员或管理员；安全策略管理员不可被降权或封禁。
- 插件集市页面为 SSR 前的纯静态壳，首屏资源加载前显示骨架屏；接口层具备限流、同源校验（防 CSRF）、输入校验与 CSP 等防护。

## 版本号

- 版本号格式 `aaa.bbb.ccc`：`ccc` 满 100 后再 +1 则归零并向 `bbb` 进位；`bbb` 满 100 后再 +1 则归零并向 `aaa` 进位。
- 自 1.0.0（「1.0.0 纪念版」）起，版本号由 `scripts/version.mjs` 按 main 分支提交计数自动计算，**无需手动修改任何版本号文件**。当前提交在 1.0.0 基线（第 96 个提交）上保持 1.0.0，之后的每个提交自动递增为 1.0.1、1.0.2……
- 直接推送 `v*` 标签时，构建使用标签名作为版本号（去掉前缀 `v`）；CI 会自动发布 GitHub Release。

## 使用

1. 安装浏览器脚本管理器（如 [Tampermonkey](https://www.tampermonkey.net/)）
2. 安装脚本：<https://vaimod.pages.dev/VaIMod.user.js>（GitHub Pages 镜像：<https://VaIMod.github.io/VaIMod/VaIMod.user.js>；或本地 `dist/VaIMod.user.js`）
3. 项目页面：<https://vaimod.pages.dev/>（镜像：<https://VaIMod.github.io/VaIMod/>）
4. 打开任意作品页，点击右下角悬浮球展开面板即可使用；面板头部齿轮是设置入口（未获取到 VM 时正文只显示等待状态，齿轮仍可用）。

内置标签页为**变量 / 云数据 / 插件集市 / 飞书**，默认显示变量 / 云数据 / 插件集市，飞书默认关闭、可在设置的「标签页」里打开；标签页可拖拽排序、单独控制显隐，安装插件后会追加插件页。

完整操作说明见 [《VaIMod 使用指南》](docs/VaIMod使用指南.md)，插件开发见 [《插件开发文档》](docs/插件开发文档.md)。

## 架构

- **Svelte 5 + Vite**：UI 框架与构建工具
- **`src/core`**：核心 SDK，负责ScratchVM
- **`src/ui`**：UI 层（Svelte 组件）

## 开发

```bash
npm install   # 安装依赖
npm run dev   # 开发模式
npm run build # 构建脚本（含混淆与站点版本注入）
npm run check # svelte-check 类型/模板检查

# 本地联调插件集市（Pages Functions + D1 + KV）
wrangler pages deploy dist --project-name vaimod --branch main  # 需要 Cloudflare 登录
```

插件集市的 Pages Functions 位于 `functions/`，D1/KV 绑定见 `wrangler.toml`，数据库结构见 `database/schema.sql`，静态页面位于 `public/PM/`。

## 免责声明

本工具仅供个人学习研究使用，禁止用于非法获利。使用产生的一切版权纠纷、法律责任均由使用者自行承担，与工具制作者无关。请尊重创作者知识产权。

## License

本项目使用 [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) 开源许可，完整协议见 [LICENSE](LICENSE)。

可自由使用、修改、二次分发，需保留原版权声明，标注原作者，按「现状」提供，不附带任何担保
