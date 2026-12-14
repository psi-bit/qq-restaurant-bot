// 协议端通道（预留接口）：向用户自备的 OneBot 兼容协议端取小程序登录 code
//
// 本项目**不内置、不分发**任何第三方 QQ 协议端。上游 NapCatQQ 已于 2026-11 停止维护、
// 仓库清空且无许可证，因此这里只做对接：你在自己的机器上跑一个协议端，把地址填进
// config/provider.json，本模块负责按 OneBot v11 HTTP 约定调用它。
//
// 约定（OneBot v11 HTTP）：
//   POST {baseUrl}/{action}   Body: JSON   Header: Authorization: Bearer {accessToken}
//   响应: { status: "ok", retcode: 0, data: { ... } }
//
// 取 code 的 action 名各协议端不同，所以做成可配置（codeAction）。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const ROOT = path.join(__dirname, '..', '..');
const CONFIG_FILE = path.join(ROOT, 'config', 'provider.json');

const DEFAULTS = {
  enabled: false,
  baseUrl: '',
  accessToken: '',
  // 取小程序登录 code 的 action 名，按你用的协议端改
  codeAction: 'get_mini_app_code',
  // 从响应里取 code 的字段路径，逗号分隔，按顺序尝试
  codeField: 'data.code,code',
  // 小程序 appid，协议端可能需要
  appid: '1112458959',
  timeoutMs: 30000,
};

function loadConfig() {
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const merged = { ...DEFAULTS, ...raw };
  merged.baseUrl = String(merged.baseUrl || '').trim().replace(/\/+$/, '');
  if (!merged.baseUrl) return null;
  return merged;
}

/** 对外配置视图：绝不回显 accessToken 明文 */
function publicConfig() {
  const config = loadConfig();
  if (!config) return { configured: false, enabled: false, ...DEFAULTS, accessToken: '', hasToken: false };
  return {
    configured: true,
    enabled: Boolean(config.enabled),
    baseUrl: config.baseUrl,
    accessToken: '',
    hasToken: Boolean(config.accessToken),
    codeAction: config.codeAction,
    codeField: config.codeField,
    appid: config.appid,
    timeoutMs: config.timeoutMs,
  };
}

function saveConfig(patch) {
  const current = loadConfig() || { ...DEFAULTS };
  const next = { ...current };
  for (const key of ['enabled', 'baseUrl', 'codeAction', 'codeField', 'appid', 'timeoutMs']) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  // 留空表示不修改已存令牌；传 null 表示清空
  if (patch.accessToken === null) next.accessToken = '';
  else if (typeof patch.accessToken === 'string' && patch.accessToken.trim()) next.accessToken = patch.accessToken.trim();

  next.baseUrl = String(next.baseUrl || '').trim().replace(/\/+$/, '');
  next.codeAction = String(next.codeAction || DEFAULTS.codeAction).trim() || DEFAULTS.codeAction;
  next.codeField = String(next.codeField || DEFAULTS.codeField).trim() || DEFAULTS.codeField;
  next.appid = String(next.appid || DEFAULTS.appid).trim() || DEFAULTS.appid;
  next.timeoutMs = Math.min(Math.max(Number(next.timeoutMs) || DEFAULTS.timeoutMs, 1000), 180000);

  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return publicConfig();
}

function request(config, action, payload) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(`${config.baseUrl}/${action}`);
    } catch {
      reject(new Error('协议端地址不合法'));
      return;
    }
    const body = Buffer.from(JSON.stringify(payload || {}), 'utf8');
    const lib = url.protocol === 'https:' ? https : http;
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': body.length,
    };
    if (config.accessToken) headers.Authorization = `Bearer ${config.accessToken}`;

    const req = lib.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers,
        // 协议端常跑在局域网自签证书后面
        rejectUnauthorized: false,
        timeout: config.timeoutMs,
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > 1024 * 1024) {
            req.destroy(new Error('协议端响应过大'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            reject(new Error(`协议端返回的不是 JSON（HTTP ${res.statusCode}）`));
            return;
          }
          resolve({ status: res.statusCode, json });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('协议端响应超时')));
    req.on('error', reject);
    req.end(body);
  });
}

/** 按 codeField 的候选路径依次取值 */
function pickCode(json, codeField) {
  for (const rawPath of String(codeField || '').split(',')) {
    const keyPath = rawPath.trim();
    if (!keyPath) continue;
    let node = json;
    for (const seg of keyPath.split('.')) {
      if (node === null || typeof node !== 'object') {
        node = undefined;
        break;
      }
      node = node[seg];
    }
    if (typeof node === 'string' && node.trim()) return node.trim();
  }
  return '';
}

/** 连通性测试：调 OneBot 标准 get_login_info */
async function test(override = {}) {
  const base = loadConfig() || { ...DEFAULTS };
  const config = { ...base, ...override };
  if (!config.baseUrl) throw new Error('协议端地址不能为空');
  const startedAt = Date.now();
  const { status, json } = await request(config, 'get_login_info', {});
  const ok = status === 200 && json && (json.status === 'ok' || json.retcode === 0);
  return {
    ok: Boolean(ok),
    httpStatus: status,
    elapsedMs: Date.now() - startedAt,
    retcode: json && json.retcode,
    message: ok ? '连接正常' : (json && (json.msg || json.wording)) || `HTTP ${status}`,
    bot: ok && json.data ? { userId: json.data.user_id, nickname: json.data.nickname } : null,
  };
}

/** 向协议端取指定 QQ 的小程序登录 code */
async function fetchCode(qq, override = {}) {
  const target = String(qq || '').trim();
  if (!/^\d{5,12}$/.test(target)) throw new Error('QQ 号需为 5-12 位数字');

  const base = loadConfig() || { ...DEFAULTS };
  const config = { ...base, ...override };
  if (!config.baseUrl) throw new Error('尚未配置协议端，请先在「协议端通道」里填写地址');

  const { status, json } = await request(config, config.codeAction, {
    qq: target,
    user_id: Number(target),
    appid: config.appid,
  });
  if (status !== 200) throw new Error(`协议端返回 HTTP ${status}`);
  if (json && json.status !== 'ok' && json.retcode !== 0) {
    throw new Error(String(json.msg || json.wording || `retcode ${json.retcode}`));
  }
  const code = pickCode(json, config.codeField);
  if (!code) {
    throw new Error(`协议端没有返回 code，请确认 action「${config.codeAction}」与取值路径「${config.codeField}」是否正确`);
  }
  return code;
}

module.exports = {
  CONFIG_FILE,
  DEFAULTS,
  loadConfig,
  publicConfig,
  saveConfig,
  test,
  fetchCode,
};
