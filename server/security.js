'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SECRET_FILE = path.join(DATA_DIR, 'session-secret');
const SESSION_FILE = path.join(DATA_DIR, 'sessions.json');
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
// App 接入令牌：每次登录会话一个，未来客户端靠它读取该账号的游戏登录令牌
const APP_TOKEN_PREFIX = 'qrs_';

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// 会话密钥：环境变量优先；否则使用本地随机生成并持久化，绝不再用硬编码默认值
function loadSecret() {
  const fromEnv = process.env.SESSION_SECRET;
  if (fromEnv && fromEnv.length >= 32) return fromEnv;
  if (fs.existsSync(SECRET_FILE)) {
    const saved = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (saved.length >= 32) return saved;
  }
  const generated = crypto.randomBytes(48).toString('base64url');
  fs.writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
  return generated;
}

const SESSION_SECRET = loadSecret();

let sessions = {};
try {
  if (fs.existsSync(SESSION_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) sessions = parsed;
  }
} catch {
  sessions = {};
}

function persistSessions() {
  const now = Date.now();
  for (const [sid, session] of Object.entries(sessions)) {
    if (!session || session.exp < now) delete sessions[sid];
  }
  fs.writeFileSync(SESSION_FILE, JSON.stringify(sessions, null, 2), { mode: 0o600 });
}

function newAppToken() {
  return APP_TOKEN_PREFIX + crypto.randomBytes(24).toString('base64url');
}

function createSession(accountId) {
  const sid = crypto.randomUUID();
  sessions[sid] = {
    sub: accountId,
    exp: Date.now() + SESSION_TTL,
    appToken: newAppToken(),
    createdAt: new Date().toISOString(),
  };
  persistSessions();
  return sid;
}

function getSession(sid) {
  if (!sid || !sessions[sid]) return null;
  if (sessions[sid].exp < Date.now()) {
    delete sessions[sid];
    persistSessions();
    return null;
  }
  return sessions[sid];
}

/** 当前会话的 App 接入令牌；旧版会话文件没有该字段时按需补发 */
function sessionAppToken(sid) {
  const session = getSession(sid);
  if (!session) return '';
  if (!session.appToken) {
    session.appToken = newAppToken();
    persistSessions();
  }
  return session.appToken;
}

/** 重置当前会话的 App 接入令牌，旧令牌立刻失效 */
function rotateAppToken(sid) {
  const session = getSession(sid);
  if (!session) return '';
  session.appToken = newAppToken();
  persistSessions();
  return session.appToken;
}

/** 用 App 接入令牌反查会话（供客户端调用，不走网页登录态） */
function getSessionByAppToken(token) {
  if (!token || typeof token !== 'string' || !token.startsWith(APP_TOKEN_PREFIX)) return null;
  const candidate = Buffer.from(token);
  for (const [sid, session] of Object.entries(sessions)) {
    if (!session || !session.appToken) continue;
    const expected = Buffer.from(session.appToken);
    if (expected.length !== candidate.length) continue;
    if (!crypto.timingSafeEqual(expected, candidate)) continue;
    if (session.exp < Date.now()) {
      delete sessions[sid];
      persistSessions();
      return null;
    }
    return { sid, session };
  }
  return null;
}

function deleteSession(sid) {
  if (!sid) return;
  delete sessions[sid];
  persistSessions();
}

// 按账号销毁全部会话：封禁、删除、重置密码后立即踢下线
function deleteSessionsFor(accountId) {
  let removed = 0;
  for (const [sid, session] of Object.entries(sessions)) {
    if (session && session.sub === accountId) {
      delete sessions[sid];
      removed += 1;
    }
  }
  if (removed > 0) persistSessions();
  return removed;
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function readToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  if (signature.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!decoded.exp || decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

// 按 IP 的简单滑动窗口限流
const rateBuckets = new Map();
function rateLimit(key, ip, limit, windowMs) {
  const bucketKey = `${key}:${ip}`;
  const now = Date.now();
  let bucket = rateBuckets.get(bucketKey);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(bucketKey, bucket);
  }
  bucket.count += 1;
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (v.resetAt <= now) rateBuckets.delete(k);
  }
  return bucket.count <= limit;
}

function clientIp(req) {
  return req.socket?.remoteAddress || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
}

module.exports = {
  SESSION_SECRET,
  createSession,
  getSession,
  sessionAppToken,
  rotateAppToken,
  getSessionByAppToken,
  deleteSession,
  deleteSessionsFor,
  signToken,
  readToken,
  rateLimit,
  clientIp,
};
