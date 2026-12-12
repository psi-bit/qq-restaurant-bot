# QQ经典餐厅管理台（qq-restaurant-bot）

## 项目名称

QQ经典餐厅管理台（qq-restaurant-bot）

## 项目介绍

Node.js + Vue 3 实现的 QQ 经典餐厅辅助管理台，含菜谱、员工、宠物、好友、图鉴与自动化设置。

## 项目截图

> 截图位置预留，待补充。

<!-- 将截图放入 docs/ 目录后，取消下方注释并按需增删 -->
<!-- ![主页](docs/screenshot-home.png) -->
<!-- ![菜谱](docs/screenshot-recipes.png) -->
<!-- ![设置](docs/screenshot-settings.png) -->

## 部署方式

环境要求：Node.js >= 20、npm。游戏会话依赖协议帧模板，首次部署需先准备：

```bash
cp server/game/frames.example.json server/game/frames.json   # Windows 用 copy
```

`frames.json` 是脱敏模板（登录令牌为占位符），运行时会被导入的真实凭证覆盖。账号、会话等运行时数据保存在 `data/`，首次启动自动生成；`HTTPS=1` 时还需在 `certs/` 放置 `key.pem` 与 `cert.pem`。

### Windows

```bat
git clone https://github.com/psi-bit/qq-restaurant-bot.git
cd qq-restaurant-bot
npm ci
npm run build
start.bat
```

- `start.bat`：HTTPS 模式（需 `certs/` 证书），`https://localhost:3010`
- `start-http.bat`：HTTP 开发模式，`http://localhost:3010`（密码明文传输，仅限本机）
- `dev.bat`：Vite 前端热更新（`http://localhost:5173`），需后端已启动
- 抓包与系统代理：`app\capture\proxy-on.bat` / `proxy-off.bat`，令牌工具见 `app/README.md`

### Linux

```bash
git clone https://github.com/psi-bit/qq-restaurant-bot.git
cd qq-restaurant-bot
npm ci
npm run build
cp server/game/frames.example.json server/game/frames.json
node server/index.js
```

可选环境变量：`PORT`（默认 3010）、`HOST`（默认 0.0.0.0）、`HTTPS=1`（启用 HTTPS，需证书）、`SESSION_SECRET`（会话签名密钥）。后台常驻可用 `systemd` 或 `pm2`：

```bash
PORT=3010 pm2 start server/index.js --name qq-restaurant-bot
```

抓包工具依赖 mitmproxy（Python 3）：`pip install mitmproxy` 后运行
`mitmdump -p 8888 -s app/capture/mitm_addon.py`。

### Docker

在项目根目录创建 `Dockerfile`：

```dockerfile
FROM node:20-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3010 HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/web/dist ./web/dist
COPY server ./server
COPY picture ./picture
COPY config ./config
RUN cp server/game/frames.example.json server/game/frames.json && mkdir -p data certs
EXPOSE 3010
CMD ["node", "server/index.js"]
```

同目录创建 `.dockerignore`，**务必排除运行时凭据**，避免把令牌打进镜像：

```gitignore
.git
node_modules
web/dist
data
certs
server/game/frames.json
app/capture/flows.jsonl
app/capture/flows.legacy.jsonl
app/capture/mitm-console.log
app/capture/token.txt
.workbuddy
```

构建并运行（默认 HTTP；启用 HTTPS 需挂载证书并加 `-e HTTPS=1`）：

```bash
docker build -t qq-restaurant-bot .
docker run -d --name qq-restaurant-bot -p 3010:3010 \
  -v "$PWD/data:/app/data" -v "$PWD/certs:/app/certs" \
  qq-restaurant-bot
```

访问 `http://localhost:3010`。

## 项目架构

后端为单进程 Node.js HTTP/HTTPS 服务，同时托管前端静态产物与游戏协议会话；前端为 Vue 3 + Vite 单页应用，通过 `/api/*` 与后端通信。游戏侧使用自研 protobuf 帧经 WebSocket 与服务端交互，抓包工具负责获取登录令牌与请求帧模板。

| 路径 | 基本作用 |
| --- | --- |
| `server/index.js` | 服务入口：路由表、静态资源（含 `/caipu` `/pet` `/dex` 图标）、HTTP/HTTPS 启动、自启动与自动化调度 |
| `server/api.js` | 全部 HTTP 接口实现：登录鉴权、账号管理、各功能页操作与设置接口 |
| `server/security.js` / `server/store.js` | 会话签名与网页账号、卡密、会话的存储 |
| `server/game/session.js` | 核心：WebSocket 连接、协议帧收发、玩家/菜单/员工/好友/任务解析与全部游戏操作 |
| `server/game/proto.js` / `ws.js` | protobuf 帧编解码（含 BigInt 精度）与 WebSocket 帧读写、`waitFor` 回包匹配 |
| `server/game/manager.js` / `store.js` | 业务封装与账号作用域、游戏账号运行时状态持久化 |
| `server/game/automation.js` | 12 项自动化配置、间隔校验、15 秒调度 tick 与场景锁执行器 |
| `server/game/{dish,staff,pet,friend,dex,profile,gourmet,config}.js` | 各功能页的数据视图构建与配置映射 |
| `server/game/data/Res*.json` | 从客户端配置表导出的菜品、宠物、任务、图鉴等静态数据 |
| `server/game/frames.example.json` | 脱敏后的请求帧模板（复制为 `frames.json` 使用） |
| `web/src/views/*.vue` | 主页及各功能页：账号、菜谱、商城、员工、宠物、好友、图鉴、个人、设置 |
| `web/src/components/` / `api.js` | 通用 UI 组件、图表与前端请求封装 |
| `web/dist/` | Vite 构建产物（本地生成，不入库） |
| `picture/{caipu,pet,dex}/` | 菜谱、宠物、图鉴图标资源，由后端静态路由提供 |
| `app/capture/` | mitmproxy 抓包插件、系统代理开关、令牌提取脚本 |
| `app/token-app/` / `app/token-service/` | 安卓令牌助手与局域网令牌服务 |
| `app/game-client/` / `tools/` | 帧解析辅助与图标、配置表导出工具 |
| `config/` / `certs/` / `data/` | 安全与邮件配置、HTTPS 证书、运行时数据（后三者含凭据，不入库） |
| `vite.config.mjs` / `tailwind.config.js` / `package.json` | 前端构建、样式与依赖声明 |

## 代码结构

按 git 跟踪的手写源码统计（排除 `package-lock.json` 与 `server/game/data/Res*.json` 等导出数据），共 88 个文本文件、约 16140 行：

| 类型 | 文件数 | 行数 | 行数占比 | 用途 |
| --- | --- | --- | --- | --- |
| JavaScript（.js/.mjs） | 41 | 8872 | 54.8% | 后端协议、接口、调度与工具脚本 |
| Vue 单文件组件（.vue） | 28 | 6260 | 38.8% | 前端页面与组件 |
| Java | 1 | 347 | 2.1% | 安卓令牌助手 |
| Markdown | 3 | 133 | 0.8% | 说明文档 |
| 批处理 / Shell（.bat/.sh） | 9 | 202 | 1.3% | Windows 启动与代理脚本、APK 构建 |
| Python | 1 | 121 | 0.7% | mitmproxy 抓包插件 |
| CSS | 1 | 94 | 0.6% | 全局样式 |
| JSON / HTML / XML | 4 | 111 | 0.7% | 配置示例、页面入口、安卓清单 |

技术栈：Node.js（原生 http/https/ws 风格协议处理）+ Vue 3 + Vite + Tailwind CSS + protobuf 帧编解码；辅助工具涉及 Python、Java、Shell。若把导出的 `Res*.json` 数据表与 `package-lock.json` 一并计入，文本文件共 108 个、60696 行，其中 JSON 占 73.5%、JavaScript 14.6%、Vue 10.3%。另有 647 个二进制资源（PNG 图标、APK 等，约 16.4 MB），仓库合计 755 个文件。

## 版权声明

QQ餐厅版权归属腾讯与本人无关。使用此项目纯属你自愿使用，并非我强制你使用；你因使用此工具导致的后果均由你承担。本人制作此项目仅用于学习 node 和 vue，不用于非法途径。任何人使用此项目必须自行承担损失和法律风险，本人不承担任何法律责任。
