# VaIMod 独立管理后台（vmacp.pages.dev）

本目录是部署到 Cloudflare Pages 项目 `vmacp` 的独立管理后台静态站点，界面复用主站 `public/PM/assets/` 的 `admin.js / admin.css / common.js / pm.css`。

- 线上地址：https://vmacp.pages.dev/
- API 地址：https://vaimod.pages.dev/PM/api （由 `assets/config.js` 设置 `window.VAIMOD_API_BASE`，本地 localhost 自动指向 `http://127.0.0.1:8788/PM/api`）
- 登录方式：管理员登录表单调用 `POST /PM/api/auth/login`（`admin: true`），返回的 Bearer 令牌存入 `localStorage`，后续请求带 `Authorization: Bearer <token>`；不依赖跨站 Cookie。
- 主站 CORS 白名单内置 `https://vmacp.pages.dev`，可通过 `ADMIN_ORIGINS` 追加来源（逗号分隔）。本地联调时在主站 `.dev.vars` 添加 `ADMIN_ORIGINS=http://127.0.0.1:8789,http://localhost:8789`。

## 与主站前端资源同步

本目录已纳入主仓库（`vmacp/`），与 `public/PM/assets/` 的 `pm.css / admin.css / common.js / admin.js` 保持同版本（当前 `?v=56`）。改动这些文件后同时更新两处：

```bash
cp public/PM/assets/{pm.css,admin.css,common.js,admin.js} vmacp/assets/
```

`vmacp/index.html` 与 `public/PM/AC/index.html` 的差异仅在资源路径（`./assets/...`）、`config.js` 引入与返回集市的外链。

## 部署

- 自动：每次 push 到 `VaIMod/VaIMod` 的 `main` 分支，GitHub Actions（`.github/workflows/build.yml` 的 `deploy-cloudflare`）会自动执行 `pages project create vmacp --production-branch=main`（已存在则忽略）并 `pages deploy vmacp --project-name=vmacp --branch=main`。
- 手动：在仓库根目录执行 `CLOUDFLARE_ACCOUNT_ID=<account> npx wrangler pages deploy vmacp --project-name=vmacp --branch=main`。
