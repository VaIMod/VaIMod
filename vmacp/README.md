# VaIMod 独立管理后台（vmacp.pages.dev）

本目录是部署到 Cloudflare Pages 项目 `vmacp` 的独立管理后台静态站点，界面复用主站 `public/PM/assets/` 的 `admin.js / admin.css / common.js / pm.css`。

- 线上地址：https://vmacp.pages.dev/
- API 地址：https://vaimod.pages.dev/PM/api （由 `assets/config.js` 设置 `window.VAIMOD_API_BASE`，本地 localhost 自动指向 `http://127.0.0.1:8788/PM/api`）
- 登录方式：管理员登录表单调用 `POST /PM/api/auth/login`（`admin: true`），返回的 Bearer 令牌存入 `localStorage`，后续请求带 `Authorization: Bearer <token>`；不依赖跨站 Cookie。
- 主站 CORS 白名单内置 `https://vmacp.pages.dev`，可通过 `ADMIN_ORIGINS` 追加来源（逗号分隔）。本地联调时在主站 `.dev.vars` 添加 `ADMIN_ORIGINS=http://127.0.0.1:8789,http://localhost:8789`。

## 同步前端资源

在仓库根目录执行（每次改动 `public/PM/assets` 或 `public/PM/AC/index.html` 后）：

```bash
cp public/PM/assets/{pm.css,admin.css,common.js,admin.js} /path/to/vmacp/assets/
cp public/assets/{theme-init.js,logo.svg} /path/to/vmacp/assets/
```

`index.html` 与 `public/PM/AC/index.html` 的差异仅在资源路径（`./assets/...`）、`config.js` 引入与返回集市的外链。

## 部署

```bash
CLOUDFLARE_ACCOUNT_ID=e7e34a470b3ae9c160f16f3a314e785e npx wrangler pages deploy . --project-name=vmacp --branch=main
```

首次已创建 Pages 项目 `vmacp`；后续只需重复 deploy。也可以把本目录放入独立 Git 仓库接入 Cloudflare Pages 自动部署。
