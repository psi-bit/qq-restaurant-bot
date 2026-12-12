# 安全配置说明

## 1. 会话密钥

不再有硬编码密钥。启动优先级：

1. 环境变量 `SESSION_SECRET`（建议至少 32 位随机字符串）
2. `data/session-secret`（首次启动自动生成 48 字节随机串并保存，权限 600）

如需强制指定，在启动前设置环境变量：

```bat
set SESSION_SECRET=你的随机长字符串
start.bat
```

修改密钥会使所有已登录会话失效。

## 2. 邮件验证码（QQ 邮箱 SMTP）

配置文件：`config/mail.json`（已提供，默认 `enabled: false`）。

填写步骤：

1. 登录 QQ 邮箱 → 设置 → 账号 → POP3/IMAP/SMTP 服务 → 开启
2. 获取「授权码」（不是 QQ 登录密码）
3. 编辑 `config/mail.json`：

```json
{
  "enabled": true,
  "smtp": {
    "host": "smtp.qq.com",
    "port": 465,
    "secure": true,
    "user": "你的QQ号@qq.com",
    "pass": "你的SMTP授权码"
  },
  "from": "QQ经典餐厅 <你的QQ号@qq.com>",
  "subject": "QQ经典餐厅智能助手 · 登录验证码",
  "captchaTtlMs": 300000
}
```

4. 重启服务。启用后验证码通过邮件发送，接口不再返回明文答案。
5. 未启用时自动回退到演示模式：验证码直接显示在页面上（仅适合本地开发）。

验证码与邮箱绑定，换邮箱使用同一个验证码会失败。

## 3. HTTPS

`start.bat` 默认以 HTTPS 启动，使用 `certs/key.pem` 和 `certs/cert.pem` 自签名证书。

- 本机访问：`https://localhost:3010`
- 局域网访问：`https://192.168.x.x:3010`（浏览器会提示证书不受信任，选择继续访问即可）

自签名证书仅消除明文传输，不能证明服务器身份。生产环境请换成受信任的 CA 证书。

如需开发调试用 HTTP：`start-http.bat`（会有明文风险警告）。

重新生成证书：

```bash
openssl req -x509 -newkey rsa:2048 -nodes -keyout certs/key.pem -out certs/cert.pem -days 365 -subj "/CN=QQ Restaurant Bot Local"
```

## 4. 其他已启用

- 登录/注册/验证码接口按 IP 限流
- 账号不存在时也做等价 scrypt 计算，抹平响应时间差异
- 登录与 `/api/auth/me` 均校验账号状态和许可有效期
- 登出会服务端销毁会话，旧令牌立即失效
- 令牌签名使用 `timingSafeEqual` 比较
