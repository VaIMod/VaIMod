# VaIMod 官方 QQ 机器人

通过 QQ 开放平台（官方机器人）Gateway 接收消息，用「状态查询 Worker」敲门查询 VaIMod 运行状态并回给用户。

## 指令

| 指令 | 说明 |
| --- | --- |
| `/rts` `/RTS` `/status` `/状态` | 查询 VaIMod 服务状态（官网 / 集市 / API / 后台 / 脚本 / 文档的可用性与延迟） |
| `/公告` `/announce` | 最新公告（取自主站公告接口） |
| `/版本` `/version` | 当前发布版本与脚本地址 |
| `/统计` `/stats` | 已上线插件数、注册开发者数 |
| `/可用率` `/uptime` | 近 24 小时可用率 |
| `/ping` | 机器人与状态接口延迟 |
| `/帮助` `/help` | 指令列表 |

## 快速开始

```bash
cd qq-bot
export QQ_APP_ID=你的AppID
export QQ_APP_SECRET=你的AppSecret
node index.js
```

零依赖：只用 Node 内置模块（自带极简 WebSocket 客户端），Node ≥ 18 即可运行。

### 调试

```bash
# 只校验凭据是否可用（会请求 QQ 开放平台换 access_token）
node index.js --check-token

# 不连 QQ，直接输出某条指令的回复文本
node index.js --once rts
node index.js --once 公告
```

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `QQ_APP_ID` | 必填 | QQ 开放平台 AppID |
| `QQ_APP_SECRET` | 必填 | QQ 开放平台 AppSecret（**不要提交到仓库**） |
| `QQ_SANDBOX` | — | 设为 `1` 时连沙箱 `sandbox.api.sgroup.qq.com` |
| `QQ_API_BASE` | 自动 | 直接指定 API 根地址（正式 `https://api.sgroup.qq.com`） |
| `STATUS_API` | `https://vmrts.pages.dev/api/ping` | 状态查询 Worker 的敲门接口 |
| `MARKET_API` | `https://vaimod.pages.dev/PM/api` | 插件集市 API |
| `QQ_LOG_LEVEL` | — | 设为 `debug` 输出更多日志 |

## QQ 开放平台配置要点

1. 登录 [QQ 开放平台](https://q.qq.com/) → 创建机器人 → 拿到 AppID / AppSecret。
2. 在「接口权限 / 消息接收」中开启 **群聊消息**、**单聊消息**、**频道消息**（本机器人订阅 intents：`GUILDS / GUILD_MESSAGES / GROUP_AND_C2C_EVENT / PUBLIC_MESSAGES`）。
3. 沙箱期先在「沙箱配置」里添加测试群 / 测试频道，把机器人拉进去；正式环境需通过审核并发布。
4. 消息权限与频控按平台规则配置（平台对主动消息有频率限制，本机器人只在收到指令后回复，不主动发消息）。

## 常驻运行（systemd）

```bash
sudo cp qq-bot/vaimod-qqbot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vaimod-qqbot
sudo journalctl -u vaimod-qqbot -f
```

服务文件默认读取 `/opt/vaimod-qqbot/.env`，请先创建该文件并写入 AppID / AppSecret。

## 安全提示

- AppSecret 属于凭据：只放环境变量或 systemd 的 `EnvironmentFile`，**不要写进仓库或日志**。
- 机器人只做「被动应答」，不主动推送、不执行任何来自消息内容的指令（避免被当成命令注入通道）。

## 网络受限环境的代理提示

若本机/服务器需要通过 HTTP(S) 代理访问外网（QQ 开放平台、状态接口），Node 18–22 的 `fetch` 默认**不读取** `HTTPS_PROXY` 环境变量：

```bash
# Node 22.15+ / 24+ 支持环境变量代理
NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7890 node index.js
# 或者显式指定全局代理（undici）
node --import ./proxy-setup.mjs index.js
```

在能直连公网的环境（常见 VPS / 家里宽带）无需任何额外配置。
