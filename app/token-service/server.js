/**
 * 令牌服务：把电脑上抓到的 QQ 经典餐厅登录令牌通过局域网给 APK 取用。
 * 端口 3020，只读抓包记录，不接触游戏客户端。
 *
 * 启动：node app/token-service/server.js
 * 接口：
 *   GET /health          -> { ok: true }
 *   GET /token           -> { ok, token, account, capturedAt, source }
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.TOKEN_PORT || 3020);
const CAPTURE_DIR = path.join(__dirname, '..', 'capture');
const FLOWS_FILE = path.join(CAPTURE_DIR, 'flows.jsonl');
const TOKEN_FILE = path.join(CAPTURE_DIR, 'token.txt');

const TOKEN_RE = /qq1\.[A-Za-z0-9_\-.]{40,}/;

function readTokenFromFlows() {
  if (!fs.existsSync(FLOWS_FILE)) return null;
  const lines = fs.readFileSync(FLOWS_FILE, 'utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.includes('CSLogin.req')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.kind !== 'ws' || !record.from_client) continue;
    const body = String(record.content || '');
    const token = (body.match(TOKEN_RE) || [])[0];
    if (!token) continue;
    const account = (body.match(/[0-9A-F]{32}/) || [])[0] || '';
    return { token, account, capturedAt: record.at || '', source: 'flows' };
  }
  return null;
}

function readTokenFile() {
  if (!fs.existsSync(TOKEN_FILE)) return null;
  const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  if (!TOKEN_RE.test(token)) return null;
  const stat = fs.statSync(TOKEN_FILE);
  return { token, account: '', capturedAt: stat.mtime.toISOString(), source: 'token.txt' };
}

function latest() {
  const fromFlows = readTokenFromFlows();
  const fromFile = readTokenFile();
  if (fromFlows) {
    // 顺手刷新 token.txt，便于离线查看
    try {
      fs.writeFileSync(TOKEN_FILE, `${fromFlows.token}\n`, 'utf8');
    } catch {
      /* 忽略写入失败 */
    }
    return fromFlows;
  }
  return fromFile;
}

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(payload);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    });
    res.end();
    return;
  }

  if (url.pathname === '/health') {
    send(res, 200, { ok: true, service: 'token-service', port: PORT });
    return;
  }

  if (url.pathname === '/token') {
    const data = latest();
    if (!data) {
      send(res, 404, { ok: false, message: '还没有抓到登录令牌，请先在游戏里重新登录一次' });
      return;
    }
    send(res, 200, { ok: true, ...data });
    return;
  }

  send(res, 404, { ok: false, message: 'not found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`令牌服务已启动：http://0.0.0.0:${PORT}`);
  console.log(`局域网地址示例：http://<本机IP>:${PORT}/token`);
  console.log(`读取抓包记录：${FLOWS_FILE}`);
});
