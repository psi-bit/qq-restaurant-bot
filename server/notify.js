'use strict';

// QMsg 酱 通知推送：https://qmsg.zendee.cn/docs
// 用 API Key 绑定机器人后，向绑定 QQ 推送消息（掉线通知等）。
// 只依赖 Node 内置模块，无需第三方依赖，避免源码包直接启动时缺依赖。

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

const CONFIG_FILE = path.join(__dirname, '..', 'config', 'notification.json');

const DEFAULTS = {
  apiKey: '',
  title: '[QQ经典餐厅]账号掉线通知',
  content: '您的账号已经掉线，token凭证可能失效，请前往网页端查看！',
};

const QMSG_SEND = 'qmsg.zendee.cn';
const SEND_PATH = '/v3/jsend/';

function loadConfig() {
  let raw = {};
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) || {};
    } catch {
      raw = {};
    }
  }
  return {
    apiKey: String(raw.apiKey || '').trim(),
    title: String(raw.title || '').trim() || DEFAULTS.title,
    content: String(raw.content || '').trim() || DEFAULTS.content,
  };
}

function saveConfig(cfg) {
  const data = {
    apiKey: String(cfg.apiKey || '').trim(),
    title: String(cfg.title || '').trim(),
    content: String(cfg.content || '').trim(),
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(data, null, 2));
  return data;
}

/** 是否已绑定（有 API Key） */
function isBound() {
  return Boolean(loadConfig().apiKey);
}

/** 对外的公开视图：key 只回显后 4 位，避免前端拿到完整 key */
function publicView() {
  const cfg = loadConfig();
  const key = cfg.apiKey;
  return {
    bound: Boolean(key),
    apiKeyMasked: key ? `****${key.slice(-4)}` : '',
    title: cfg.title,
    content: cfg.content,
    defaultTitle: DEFAULTS.title,
    defaultContent: DEFAULTS.content,
  };
}

/**
 * 发送一条通知。msg 为空或未绑定时直接跳过（不报错）。
 * @returns {Promise<{sent:boolean, reason?:string, msgId?:number}>}
 */
function sendMessage(message) {
  const cfg = loadConfig();
  const msg = String(message || '').trim();
  if (!cfg.apiKey) return Promise.resolve({ sent: false, reason: '未绑定 API Key' });
  if (!msg) return Promise.resolve({ sent: false, reason: '消息为空' });
  return new Promise((resolve) => {
    const body = JSON.stringify({ msg });
    const req = https.request({
      host: QMSG_SEND,
      path: `${SEND_PATH}${encodeURIComponent(cfg.apiKey)}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 8000,
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(data); } catch { /* ignore */ }
        if (parsed && parsed.success) {
          resolve({ sent: true, msgId: parsed.data });
        } else {
          resolve({ sent: false, reason: (parsed && parsed.message) || `HTTP ${res.statusCode}` });
        }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ sent: false, reason: '推送超时' }); });
    req.on('error', (e) => resolve({ sent: false, reason: e.message }));
    req.write(body);
    req.end();
  });
}

/** 拼接标题 + 内容后发送一条通知 */
function notify(title, content) {
  const cfg = loadConfig();
  const t = String(title || cfg.title || '').trim();
  const c = String(content || cfg.content || '').trim();
  return sendMessage(`${t}\n${c}`);
}

/** 发送账号掉线通知（用配置里的默认标题/内容） */
function notifyOffline() {
  return notify();
}

/** 测试发送：用于绑定后验证 Key 是否有效 */
function testSend() {
  const cfg = loadConfig();
  return notify(cfg.title, cfg.content);
}

module.exports = {
  loadConfig,
  saveConfig,
  isBound,
  publicView,
  sendMessage,
  notify,
  notifyOffline,
  testSend,
  DEFAULTS,
};
