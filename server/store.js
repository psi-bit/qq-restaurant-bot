'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { dataDir } = require('./paths');
const DATA_DIR = dataDir();
const STORE_FILE = path.join(DATA_DIR, 'accounts.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const ROLE_LABELS = {
  admin: '管理员',
  user: '普通用户',
  vip: 'VIP用户',
  svip: 'SVIP用户',
};

function roleLabel(account) {
  return ROLE_LABELS[account?.role] || account?.role || '普通用户';
}

function normalizeAccount(account) {
  if (!Array.isArray(account.quotaLots)) account.quotaLots = [];
  if (account.gameAccountQuota == null) account.gameAccountQuota = 0;
  if (account.licensePermanent == null) account.licensePermanent = false;
  if (account.bannedUntil === undefined) account.bannedUntil = null;
  if (account.bannedAt === undefined) account.bannedAt = null;
  if (account.activeGameAccountId === undefined) account.activeGameAccountId = null;
  // 免邮箱验证登录：开启后登录只要账号密码，不再校验验证码
  if (account.skipEmailVerify == null) account.skipEmailVerify = false;
  // 免密登录：开启后登录不再校验密码，配合 skipEmailVerify 即可只填邮箱直接登录
  if (account.passwordless == null) account.passwordless = false;
  return account;
}

// 封禁是否当前生效：status 为 banned 且未到期；bannedUntil 为空视为永久封禁
function isBannedNow(account) {
  if (!account || account.status !== 'banned') return false;
  if (!account.bannedUntil) return true;
  const time = new Date(account.bannedUntil).getTime();
  return Number.isFinite(time) ? time > Date.now() : true;
}

// 剩余封禁毫秒；未封禁返回 0，永久封禁返回 null
function banRemainingMs(account) {
  if (!isBannedNow(account)) return 0;
  if (!account.bannedUntil) return null;
  return Math.max(0, new Date(account.bannedUntil).getTime() - Date.now());
}

let accounts = [];
try {
  if (fs.existsSync(STORE_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    accounts = Array.isArray(parsed) ? parsed.map(normalizeAccount) : [];
  }
} catch (error) {
  console.error('[store] 账号数据读取失败，已按空库启动：', error.message);
  accounts = [];
}

// 首次启动（账号库为空）时按 config/default-accounts.json 建默认账号。
// 只在空库时执行，绝不覆盖已有账号；密码在本机加盐 scrypt 哈希后落盘，不存明文。
const SEED_FILE = path.join(__dirname, '..', 'config', 'default-accounts.json');

function seedDefaultAccounts() {
  if (accounts.length) return { seeded: 0 };
  let list = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
    list = Array.isArray(parsed) ? parsed : [];
  } catch {
    return { seeded: 0 };
  }
  const now = new Date().toISOString();
  let seeded = 0;
  for (const item of list) {
    const email = String(item.email || '').trim();
    const password = String(item.password || '');
    if (!email || !password || findByEmail(email)) continue;
    const { salt, hash } = hashPassword(password);
    accounts.push(normalizeAccount({
      id: crypto.randomUUID(),
      email,
      passwordSalt: salt,
      passwordHash: hash,
      role: item.role === 'admin' ? 'admin' : 'user',
      status: 'active',
      licenseExpiresAt: item.licensePermanent ? null : (item.licenseExpiresAt || null),
      licensePermanent: Boolean(item.licensePermanent),
      gameAccountQuota: 1,
      quotaLots: [],
      gameAccountUsed: 0,
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      registeredCardKeyId: null,
      cardKeySubmitted: false,
      cardKeyValidated: false,
      skipEmailVerify: Boolean(item.skipEmailVerify),
      passwordless: Boolean(item.passwordless),
      createdAt: now,
      updatedAt: now,
    }));
    seeded += 1;
  }
  if (seeded) {
    try {
      fs.writeFileSync(STORE_FILE, JSON.stringify(accounts, null, 2), 'utf8');
      console.warn(`[store] 已按默认配置创建 ${seeded} 个账号，请尽快修改默认密码`);
    } catch (error) {
      console.error('[store] 默认账号写入失败：', error.message);
    }
  }
  return { seeded };
}

seedDefaultAccounts();

let writeChain = Promise.resolve();

function persist() {
  const snapshot = JSON.stringify(accounts, null, 2);
  writeChain = writeChain
    .then(() => fs.promises.writeFile(STORE_FILE, snapshot, 'utf8'))
    .catch((error) => {
      console.error('[store] 账号数据写入失败：', error.message);
    });
  return writeChain;
}

function findByEmail(email) {
  const normalized = String(email || '').toLowerCase();
  return accounts.find((item) => item.email.toLowerCase() === normalized) || null;
}

function findById(id) {
  return accounts.find((item) => item.id === id) || null;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

function verifyPassword(password, salt, hash) {
  try {
    const candidate = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

async function createAccount({ email, password, cardKeyId, licenseExpiresAt, licensePermanent }) {
  if (findByEmail(email)) {
    return { ok: false, message: '该邮箱已注册' };
  }
  const { salt, hash } = hashPassword(password);
  const now = new Date();
  const permanent = Boolean(licensePermanent);
  const record = normalizeAccount({
    id: crypto.randomUUID(),
    email,
    passwordSalt: salt,
    passwordHash: hash,
    role: 'user',
    status: 'active',
    // 许可只能由注册卡密决定：永久卡为 null，其余为注册时刻 + 卡密时长
    licenseExpiresAt: permanent ? null : licenseExpiresAt,
    licensePermanent: permanent,
    // 基础额度（永久有效），额度卡带来的额度另记在 quotaLots，带到期时间
    gameAccountQuota: 1,
    quotaLots: [],
    gameAccountUsed: 0,
    failedAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    registeredCardKeyId: cardKeyId || null,
    cardKeySubmitted: Boolean(cardKeyId),
    cardKeyValidated: Boolean(cardKeyId),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  accounts.push(record);
  await persist();
  return { ok: true, account: record };
}

async function removeAccount(id) {
  const before = accounts.length;
  accounts = accounts.filter((item) => item.id !== id);
  if (accounts.length === before) return false;
  await persist();
  return true;
}

function all() {
  return accounts;
}

// 重置密码：只允许置为固定默认值，不提供自定义改密入口
async function setPassword(account, plain) {
  const { salt, hash } = hashPassword(plain);
  account.passwordSalt = salt;
  account.passwordHash = hash;
  account.passwordResetAt = new Date().toISOString();
  await updateAccount(account);
  return account;
}

async function setStatus(account, status) {
  account.status = status;
  await updateAccount(account);
  return account;
}

async function setRole(account, role) {
  account.role = role;
  await updateAccount(account);
  return account;
}

// 封禁：写入到期时间，时间到自动视为解封；解封则清空封禁字段
async function setBan(account, { banned, until }) {
  if (banned) {
    account.status = 'banned';
    account.bannedAt = new Date().toISOString();
    account.bannedUntil = until || null;
  } else {
    account.status = 'active';
    account.bannedAt = null;
    account.bannedUntil = null;
  }
  await updateAccount(account);
  return account;
}

// 额度批次：额度卡兑换的额度按批次记录，各自带到期时间。
// 到期只扣除该批次额度，不影响账号许可（licenseExpiresAt）。
function activeQuotaLots(account) {
  const now = Date.now();
  return (account.quotaLots || []).filter((lot) => {
    if (!lot.expiresAt) return true;
    const time = new Date(lot.expiresAt).getTime();
    return Number.isFinite(time) && time > now;
  });
}

function effectiveQuota(account) {
  const base = Number(account.gameAccountQuota) || 0;
  const extra = activeQuotaLots(account)
    .reduce((sum, lot) => sum + (Number(lot.quota) || 0), 0);
  return base + extra;
}

function nextQuotaExpiry(account) {
  let next = null;
  for (const lot of activeQuotaLots(account)) {
    if (!lot.expiresAt) continue;
    const time = new Date(lot.expiresAt).getTime();
    if (!Number.isFinite(time)) continue;
    if (next === null || time < next) next = time;
  }
  return next === null ? null : new Date(next).toISOString();
}

async function updateAccount(record) {
  record.updatedAt = new Date().toISOString();
  await persist();
  return record;
}

// 当前正在查看的游戏账号（切换账号）：只影响这个网页账号自己
async function setActiveGameAccount(account, gameAccountId) {
  account.activeGameAccountId = gameAccountId ? String(gameAccountId) : null;
  await updateAccount(account);
  return account;
}

function publicView(account) {
  if (!account) return null;
  const unlimited = account.role === 'admin';
  const banned = isBannedNow(account);
  return {
    email: account.email,
    role: account.role,
    roleLabel: roleLabel(account),
    status: account.status,
    banned,
    bannedUntil: banned ? account.bannedUntil : null,
    banRemainingMs: banned ? banRemainingMs(account) : 0,
    licenseExpiresAt: unlimited ? null : account.licenseExpiresAt,
    licensePermanent: Boolean(account.licensePermanent) || unlimited,
    unlimitedLicense: unlimited,
    // 有效额度 = 基础额度 + 未过期的额度批次
    gameAccountQuota: unlimited ? null : effectiveQuota(account),
    gameAccountBaseQuota: unlimited ? null : (Number(account.gameAccountQuota) || 0),
    quotaExpiresAt: unlimited ? null : nextQuotaExpiry(account),
    unlimitedQuota: unlimited,
    gameAccountUsed: account.gameAccountUsed,
    activeGameAccountId: account.activeGameAccountId || null,
    skipEmailVerify: Boolean(account.skipEmailVerify),
    passwordless: Boolean(account.passwordless),
    lastLoginAt: account.lastLoginAt,
  };
}

module.exports = {
  findByEmail,
  findById,
  all,
  createAccount,
  removeAccount,
  updateAccount,
  setActiveGameAccount,
  setPassword,
  setStatus,
  setRole,
  setBan,
  roleLabel,
  isBannedNow,
  banRemainingMs,
  ROLE_LABELS,
  verifyPassword,
  seedDefaultAccounts,
  publicView,
  effectiveQuota,
  activeQuotaLots,
  nextQuotaExpiry,
  STORE_FILE,
};
