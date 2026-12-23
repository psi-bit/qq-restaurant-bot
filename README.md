# QQ经典餐厅管理台（qq-restaurant-bot）

## 项目名称

QQ经典餐厅管理台（qq-restaurant-bot）

## 项目介绍

Node.js + Vue 3 实现的 QQ 经典餐厅辅助管理台，含菜谱、员工、宠物、好友、图鉴与自动化设置。

登录与注册使用 4 位验证码：签发后 5 分钟内有效，输错不会销毁验证码，只有主动重发才作废旧码；同一邮箱两次重发需间隔 60 秒，连续输错 5 次会锁死该码。未配置 `config/mail.json` 时为演示模式，验证码直接显示在页面上。

登录失败一律回同一句「账号或密码错误」，不告诉还剩几次，也不区分账号是否存在；连错 5 次锁定 5 分钟，不存在的邮箱同样会被锁，避免用回包差异枚举账号。账号状态（过期、封禁）只在密码正确后才提示。

「设置」页顶部有「基础设置 / 账号设置」两个分区：基础设置是原有的自动化开关与检测间隔；账号设置可以修改当前登录账号的密码（新密码不能与原密码相同，也过不了 123456 这类弱口令）、开关「免验证登录」（开启后登录只要账号密码，开关时需二次确认且确定按钮 10 秒后才能按；登录页不会提示某个账号开了免验证，验证码框对所有人一致显示并可留空，是否需要验证码由服务端判断，避免被人拿来筛选防护更弱的账号），以及用注册卡密延长可登录时间、用额度卡密增加可用游戏账号数。账号过期登不进去时，可在登录页的「续费许可」里凭账号 + 注册卡密直接续期。

账号记录标记 `passwordless: true` 时为免密登录：登录接口不再校验密码，登录页密码框可留空；是否仍需邮箱验证码由 `skipEmailVerify` 决定，账号封禁、禁用与许可过期检查照常生效。

## 默认账号

`data/accounts.json` 不入库。**账号库为空（全新克隆首次启动）时**，服务端会按 `config/default-accounts.json` 自动建默认账号：

| 邮箱 | 初始密码 | 角色 | 邮箱验证码 |
| --- | --- | --- | --- |
| `2330940045@qq.com` | `admin` | 管理员 | 免验证（`skipEmailVerify`） |

- 只在空库时创建，**不会覆盖**已有账号；已存在的部署不受影响。
- 密码在本机加盐 scrypt 哈希后写入 `data/accounts.json`，仓库里不存哈希。
- 公网部署请第一时间在「设置 → 账号设置」里改掉默认密码，否则任何人都能用这组凭据登录管理员账号。

游戏账号用三值登录：在「账号」页填 `token`（32 位十六进制）、`account_value`（32 位十六进制大写）、`hash_key`（6–20 位数字）；三值由抓包工具取得，`token` 一次性有效，登录成功后自动换出长期凭证，之后靠 `account_value` + `hash_key` 重连。修改已有账号时三项留空表示沿用现有凭证。也可以只填登录 Code（`loginMode=code`），由服务器用 Code 换长期凭证。

「设置 → 游戏版本」可手动指定客户端版本号（默认 `1.169.888.1`），保存后立即生效并持久化到 `data/game-version.json`，无需重启账号。版本过低会被服务端拒绝（错误码 10027）。

## 功能现状

- **好友**：进游戏后自动请求 `CSFriendList` 同步名单；好友变更走 `SCFriendDataChanged` 增量合并。好友页支持只读「详情」（`CSFriendCard`，不进入好友餐厅、不产生互动）、拜访、拍一拍、偷师、揭发、蹭饭。
- **偷师 / 揭发**：会话维护「当前所在场景」状态机。进好友家走完整序列（`CSPlayerPublicGet` → `CSRestOfflineSceneEnter` → `CSRestAvatarEnter{1:目标,2:当前所在}` → `CSRestPatView` → `CSFriendCard`），好友之间切换只发 `CSRestAvatarEnter`；离场发 `CSRestOfflineSceneLeave` + `CSRestAvatarEnter{1:自己,2:离开前所在}`。偷师只挑**自己还没学会且未在潜伏**的菜（客户端行为），被拒自动换下一道；揭发不查偷取台，直接整桌揭发，支持批量在好友场景间连着揭。
- **菜谱**：今日菜单单列竖排；未达解锁等级的槽位显示为锁定（接口返回 `slotDefs` 解锁等级），不会误导成可上架。
- **商城**：商品按交付道具显示图标（`picture/item/<itemId>.png`，由 `tools/export-item-icons.js` 从游戏 ui 资源导出）；购买消耗按商品定义的真实币种（金币 / 钻石 / 点券）结算与展示。
- **任务**：进游戏后自动同步 `CSTaskDef` / `CSTaskList`；自动领取支持成长任务与每日任务，单个失败不中断。
- **运行日志**：五级（成功 / 信息 / 条件跳过 / 警告 / 致命）+ 模块标签，自动化每次检测都写日志。
- **抓包工具**（`app/`，含 mitm 脚本与抓包记录）不随仓库分发；离线验证可用 `DATA_DIR` 环境变量隔离数据目录，避免污染真实 `data/`。


## 项目截图

### 登录页

邮箱 + 密码登录，支持免密账号（密码可留空）与免验证登录；验证码在未配置 SMTP 时以演示模式直接显示。

![登录页](picture/main/login.png)

### 工作台

资源概览（金币、点券、大胃王库存）、运行日志（五级 + 模块标签）与实时状态。

![工作台](picture/main/1.png)

### 个人中心

餐厅升级、升星、成长任务与每日任务。

![个人中心](picture/main/2.png)

### 菜谱

今日菜单（单列竖排）、补菜操作、未解锁槽位锁定与菜系菜谱收集进度。

![菜谱](picture/main/3.png)

### 员工

人才市场与雇员室，可按好友雇佣、换岗、续约。

![员工](picture/main/4.png)

### 宠物

宠物详情、喂食、启用与守护记录。

![宠物](picture/main/5.png)

### 商城

每日免费福利与道具购买，商品按交付道具显示图标，按真实币种（金币 / 钻石 / 点券）结算。

![商城](picture/main/6.png)

### 好友

好友列表与访问记录；每条好友支持只读「详情」、偷师、揭发、蹭饭，可在线刷新名单。

![好友](picture/main/10.png)

### 菜品图鉴

八大菜系档位奖励与菜品收集。

![菜品图鉴](picture/main/7.png)

### 账号管理

网页账号与游戏账号的查看、切换、启动；游戏账号使用三值（token / account_value / hash_key）登录。

![账号管理](picture/main/8.png)

### 自动化

总设置、经营设置、社交设置的开关与检测间隔，逐项显示上次执行结果。

![自动化](picture/main/9.png)

### 设置

游戏版本手动设置（默认 `1.169.888.1`，保存后立即生效）、账号安全与许可信息。

![设置](picture/main/11.png)

### 卡密

管理员生成与查看注册卡密、额度卡密。

![卡密](picture/main/12.png)

## 部署方式

环境要求：Node.js >= 20、npm。游戏会话依赖协议帧模板，首次部署需先准备：

```bash
cp server/game/frames.example.json server/game/frames.json   # Windows 用 copy
```

`frames.json` 是脱敏模板（登录令牌为占位符），运行时会被导入的真实凭证覆盖。账号、会话等运行时数据保存在 `data/`，首次启动自动生成；`HTTPS=1` 时还需在 `certs/` 放置 `key.pem` 与 `cert.pem`。设置 `DATA_DIR` 可把全部持久化文件重定向到别的目录，用于本地验证或并行实例，避免污染真实数据。

抓包与令牌工具未随仓库分发。游戏账号上线需要三值（`token` / `account_value` / `hash_key`）或一次性登录 Code：账号管理里填三值或 Code，或让 App 把抓到的凭证 POST 到 `/api/app/push`，由服务器自动命名。

### Windows

```bat
git clone https://github.com/psi-bit/qq-restaurant-bot.git
cd qq-restaurant-bot
npm ci
npm run build
start.bat
```

- `start.bat`：HTTPS 模式（需 `certs/` 证书），`https://localhost:3010`。**后台常驻**：双击后服务脱离控制台运行，关掉黑窗口也不会停；只有 `stop.bat` 能停止。
- `stop.bat`：按 `data/server.pid` 结束后台服务并清理记录。重复执行 `start.bat` 不会拉起第二个实例，重复执行 `stop.bat` 也不会报错。
- `start-http.bat`：HTTP 开发模式（前台窗口），`http://localhost:3010`（密码明文传输，仅限本机）
- `dev.bat`：Vite 前端热更新（`http://localhost:5173`），需后端已启动

后台进程的 PID 写在 `data/server.pid`，标准输出与错误分别写入 `data/server.out.log`、`data/server.err.log`；可用 `node tools/service.js status` 查状态。启停逻辑集中在 `tools/service.js`（`spawn({ detached: true })` + `taskkill /T /F`），不依赖 PowerShell。

批处理必须是 CRLF 行尾：纯 LF 的 `.bat` 会被 cmd.exe 按块错位解析，报「'xxx' 不是内部或外部命令」。仓库用 `.gitattributes` 将 `*.bat` 标为 `-text`，`git clone`、`git pull` 与 GitHub ZIP 下载都会保留 CRLF。若从别处另存导致行尾丢失，在项目根目录执行 `node tools/service.js fix-eol` 可一次修复全部 `.bat`。

直接下载源码 ZIP 解压后双击 `start.bat` 也可以：脚本会在缺少 `node_modules`、`web/dist` 或 `server/game/frames.json` 时自动执行 `npm ci`、`npm run build` 与模板复制，不需要手工准备依赖和构建产物。若启动时报 `Cannot find module 'nodemailer'`，说明 `npm ci` 被跳过或失败，手动执行一次 `npm ci` 再重启即可；邮件功能未启用时后端现在会照常启动。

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

同目录创建 `.dockerignore`，**务必排除运行时凭据与抓包数据**，避免把 SMTP 邮箱/授权码、登录令牌或抓包记录打进镜像（Dockerfile 会 `COPY config ./config`，若漏掉 `config/mail.json` 就会带上真实邮箱和授权码）：

```gitignore
.git
node_modules
web/dist
data
certs
app
config/mail.json
server/game/frames.json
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

### 客户端接入（App 会话令牌）

每次网页登录会生成一枚 16 位纯字母的会话令牌，显示在左侧栏最下方，可显示、复制与重置。
后续制作手机 App 时，客户端凭这枚令牌直接读取该网页账号名下所有游戏账号的令牌信息，无需网页登录态、也无需再启动独立的抓包令牌服务：

```http
GET /api/app/token
X-App-Token: AbCdEfGhIjKlMnOp
```

也可用 `Authorization: Bearer <会话令牌>`。返回 `items[]`，每项含 `name`、`accountValue`、`token`（`qq1.` 开头）、`wsToken`、`hashKey`、`status` 与 `updatedAt`。配套接口：`GET /api/app/session`（网页端读取/展示）、`POST /api/app/session/rotate`（重置）。

令牌随登录会话过期（7 天），退出登录、账号封禁/删除或重置后旧令牌立即失效。该令牌等价于游戏登录凭证，等同于密码保管，不要公开或写进客户端代码。

App 也可以把抓到的登录 Code 直接推给服务器，由服务器建号并自动命名：

```http
POST /api/app/push
X-App-Token: AbCdEfGhIjKlMnOp
Content-Type: application/json

{ "code": "抓到的登录 Code 或含 code= 的完整链接", "qq": "可选" }
```

命名取 1-99999 里最小的空闲序号，删除空出的号会被下一个补上（现有 1、2、4、5 时下一个是 3）。建好的账号不会自动上线，需要在「账号」页手动启动。限流 30 次/分钟/IP。

## 项目架构

后端为单进程 Node.js HTTP/HTTPS 服务，同时托管前端静态产物与游戏协议会话；前端为 Vue 3 + Vite 单页应用，通过 `/api/*` 与后端通信。游戏侧使用自研 protobuf 帧经 WebSocket 与服务端交互，登录令牌与请求帧模板需自行准备。

| 路径 | 基本作用 |
| --- | --- |
| `server/index.js` | 服务入口：路由表、静态资源（含 `/caipu` `/pet` `/dex` `/item` 图标）、HTTP/HTTPS 启动、自启动与自动化调度 |
| `server/api.js` | 全部 HTTP 接口实现：登录鉴权、账号管理、各功能页操作与设置接口 |
| `server/security.js` / `server/store.js` | 会话签名、App 会话令牌与网页账号、卡密、会话的存储；`store.js` 另含空库时的默认账号种子 |
| `server/paths.js` | 数据目录解析：默认 `<项目根>/data`，可用 `DATA_DIR` 重定向 |
| `server/game/session.js` | 核心：WebSocket 连接、协议帧收发、玩家/菜单/员工/好友/任务解析与全部游戏操作，含场景状态机（进/切/离好友场景）与偷师、揭发、蹭饭 |
| `server/game/proto.js` / `ws.js` | protobuf 帧编解码（含 BigInt 精度）与 WebSocket 帧读写、`waitFor` 回包匹配 |
| `server/game/manager.js` / `store.js` | 业务封装与账号作用域、游戏账号运行时状态持久化 |
| `server/game/automation.js` | 22 项自动化配置、间隔校验、15 秒调度 tick 与运行日志写入 |
| `server/game/provider.js` | 协议端通道（OneBot 风格 HTTP）：连通性测试与按 QQ 号取小程序登录 Code |
| `server/game/{dish,staff,pet,friend,dex,profile,gourmet,config}.js` | 各功能页的数据视图构建与配置映射 |
| `server/game/data/Res*.json` | 从客户端配置表导出的菜品、宠物、任务、图鉴等静态数据 |
| `server/game/frames.example.json` | 脱敏后的请求帧模板（复制为 `frames.json` 使用） |
| `web/src/views/*.vue` | 主页及各功能页：账号、菜谱、商城、员工、宠物、好友、图鉴、个人、设置 |
| `web/src/components/` / `api.js` | 通用 UI 组件、图表与前端请求封装 |
| `web/dist/` | Vite 构建产物（本地生成，不入库） |
| `picture/{caipu,pet,dex,item}/` | 菜谱、宠物、图鉴与商城道具图标资源，由后端静态路由提供 |
| `tools/` | 帧解析辅助、图标与配置表导出工具，以及 `service.js` 后台服务启停控制 |
| `config/` | 安全与邮件配置示例，以及 `default-accounts.json` 默认账号种子 |
| `certs/` / `data/` | HTTPS 证书与运行时数据（含凭据，不入库） |
| `vite.config.mjs` / `tailwind.config.js` / `package.json` | 前端构建、样式与依赖声明 |

## 代码结构

按 git 跟踪的手写源码统计（排除 `package-lock.json` 与 `server/game/data/Res*.json` 等导出数据），共 88 个文本文件、约 19597 行：

| 类型 | 文件数 | 行数 | 行数占比 | 用途 |
| --- | --- | --- | --- | --- |
| JavaScript（.js/.mjs） | 42 | 11037 | 56.3% | 后端协议、接口、调度与工具脚本 |
| Vue 单文件组件（.vue） | 30 | 7729 | 39.4% | 前端页面与组件 |
| Markdown | 3 | 349 | 1.8% | 说明文档 |
| CSS | 1 | 234 | 1.2% | 全局样式与设计令牌 |
| 批处理（.bat） | 4 | 107 | 0.5% | Windows 后台启停与开发脚本 |
| JSON 配置 | 3 | 75 | 0.4% | 默认账号种子与配置示例 |
| 其他（HTML / .gitignore / .gitattributes / .example） | 5 | 66 | 0.3% | 页面入口与仓库元数据 |

技术栈：Node.js（原生 http/https、protobuf 帧编解码）+ Vue 3 + Vite + Tailwind CSS，前端构建与启动脚本涉及少量批处理、CSS 与 Markdown。若把导出的 `Res*.json` 数据表与 `package-lock.json` 一并计入，文本文件共 108 个、64152 行，其中 JSON 占 69.6%、JavaScript 17.2%、Vue 12.0%。另有 662 个二进制资源（PNG 图标与项目截图等，约 21.9 MB），仓库合计 770 个文件。

## 版权声明

QQ餐厅版权归属腾讯与本人无关。使用此项目纯属你自愿使用，并非我强制你使用；你因使用此工具导致的后果均由你承担。本人制作此项目仅用于学习 node 和 vue，不用于非法途径。任何人使用此项目必须自行承担损失和法律风险，本人不承担任何法律责任。
