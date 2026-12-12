# app/ · 游戏令牌抓取工具（与网页控制台无关）

## 目录

| 路径 | 作用 |
| --- | --- |
| `capture/mitm_addon.py` | mitmproxy 记录插件，把 HTTP/WS 流量写进 `capture/flows.jsonl` |
| `capture/start-capture.bat` | 启动抓包（8888） |
| `capture/setup-admin.bat` | 管理员脚本：装本机根证书 + 放行 8888 / 3020 |
| `capture/extract-token.js` | 从 `flows.jsonl` 提取最新登录令牌，写入 `capture/token.txt` |
| `capture/proxy-on.bat` / `proxy-off.bat` | 开 / 关 Windows 系统代理 |
| `token-service/server.js` | 局域网令牌服务（3020），给 APK 取 `/token` |
| `token-service/start-token-service.bat` | 启动令牌服务 |
| `token-app/token-helper.apk` | 安卓「餐厅令牌助手」，从电脑取令牌并复制 |
| `token-app/build.sh` | 无 Gradle 构建 APK（aapt2 + javac + d8 + apksigner） |

## 登录令牌是什么

游戏（QQ 小程序 appid 1112458959）连 `wss://release.moe.qq.com:18815`，
首帧 `CSLogin.req` 里带：

- `account_value`：账号标识（32 位十六进制，形同 QQ 头像 hash）
- `token`：`qq1.` 开头的 MSDK access token —— 这就是登录令牌

`CSLogin.res` 会回同一 token 和 `tconnd_sessid`，之后 `CSEnterGame` 进入游戏。

## 使用步骤

1. 双击 `capture/setup-admin.bat`（装证书、放行端口，需 UAC）。
2. 双击 `capture/start-capture.bat`，保持窗口开着。
3. 打开游戏；需要新令牌时重启游戏，跑 `node capture/extract-token.js`。
4. 双击 `token-service/start-token-service.bat`。
5. 手机装 `token-app/token-helper.apk`，填电脑 IP + 3020，点「获取令牌」。

## 已知限制

Android 7 及以上，用户自己安装的 CA 默认不被 App 信任（`networkSecurityConfig`
只认系统证书）。所以**免 root 的手机上抓不到游戏自己的 WSS 流量**，APK 只能从
电脑上的抓包服务取已抓到的令牌。要在手机上完全独立抓取，需要 root（系统证书）
或安卓模拟器（自带 root）。
