'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const store = require('./store');

const { dataDir } = require('./paths');
const DATA_DIR = dataDir();
const STORE_FILE = path.join(DATA_DIR, 'card-keys.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DEFAULT_QUOTA_DAYS = 30;

// 账号卡密：按时间计
const ACCOUNT_TYPES = {
  '1h': { label: '1小时卡', durationMs: 1 * HOUR },
  '1d': { label: '1天卡', durationMs: 1 * DAY },
  '3d': { label: '3天卡', durationMs: 3 * DAY },
  week: { label: '周卡', durationMs: 7 * DAY },
  halfmonth: { label: '半月卡', durationMs: 15 * DAY },
  month: { label: '月卡', durationMs: 30 * DAY },
  quarter: { label: '季卡', durationMs: 90 * DAY },
  year: { label: '年卡', durationMs: 365 * DAY },
  forever: { label: '永久卡', durationMs: null },
  custom: { label: '自定义卡', durationMs: null },
};

// 额度卡密：按额度计，时间 = 该额度的有效天数（到期只扣额度，不影响账号许可时间）
const QUOTA_TYPES = {
  q1: { label: '1额度卡', quota: 1, durationMs: DEFAULT_QUOTA_DAYS * DAY },
  q3: { label: '3额度卡', quota: 3, durationMs: DEFAULT_QUOTA_DAYS * DAY },
  q5: { label: '5额度卡', quota: 5, durationMs: DEFAULT_QUOTA_DAYS * DAY },
  q7: { label: '7额度卡', quota: 7, durationMs: DEFAULT_QUOTA_DAYS * DAY },
  q10: { label: '10额度卡', quota: 10, durationMs: DEFAULT_QUOTA_DAYS * DAY },
  custom: { label: '自定义额度卡', quota: null, durationMs: DEFAULT_QUOTA_DAYS * DAY },
};

const KINDS = {
  account: '账号卡密',
  quota: '额度卡密',
};

function catalog(kind) {
  const table = kind === 'quota' ? QUOTA_TYPES : ACCOUNT_TYPES;
  return Object.entries(table).map(([value, def]) => ({
    value,
    label: def.label,
    durationMs: def.durationMs,
    quota: def.quota ?? null,
  }));
}

let items = [];
try {
  if (fs.existsSync(STORE_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    items = Array.isArray(parsed) ? parsed : [];
  }
} catch (error) {
  console.error('[cardkeys] 卡密数据读取失败，已按空库启动：', error.message);
  items = [];
}

let writeChain = Promise.resolve();

function persist() {
  const snapshot = JSON.stringify(items, null, 2);
  writeChain = writeChain
    .then(() => fs.promises.writeFile(STORE_FILE, snapshot, 'utf8'))
    .catch((error) => {
      console.error('[cardkeys] 卡密数据写入失败：', error.message);
    });
  return writeChain;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function normalizeCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const existingCodes = new Set(items.map((item) => normalizeCode(item.code)));

function block() {
  let out = '';
  for (let i = 0; i < 4; i += 1) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return out;
}

// 16 位有分隔卡密：4-4-4-4，字母数字混合，剔除易混淆字符
function makeCode() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const code = `${block()}-${block()}-${block()}-${block()}`;
    const key = normalizeCode(code);
    if (!existingCodes.has(key)) {
      existingCodes.add(key);
      return code;
    }
  }
  throw new Error('卡密生成失败，请重试');
}

function isValidKind(kind) {
  return Object.prototype.hasOwnProperty.call(KINDS, kind);
}

function resolveDuration(type, customMs) {
  const table = ACCOUNT_TYPES[type] ? ACCOUNT_TYPES : QUOTA_TYPES;
  const def = table[type];
  if (!def) return { ok: false, message: '未知卡密类型' };
  if (type === 'custom') {
    const value = Number(customMs);
    if (!Number.isFinite(value) || value < MINUTE || value > 3650 * DAY) {
      return { ok: false, message: '自定义时长需在 1 分钟到 3650 天之间' };
    }
    return { ok: true, durationMs: Math.round(value) };
  }
  return { ok: true, durationMs: def.durationMs };
}

async function generate({ kind, type, count = 1, customMs, customQuota, admin }) {
  if (!isValidKind(kind)) return { ok: false, message: '卡密分类不合法' };
  if (!admin || !admin.id) return { ok: false, message: '缺少生成账号' };

  let durationMs = null;
  let quota = null;

  if (kind === 'account') {
    const duration = resolveDuration(type, customMs);
    if (!duration.ok) return duration;
    durationMs = duration.durationMs;
  } else {
    const def = QUOTA_TYPES[type];
    if (!def) return { ok: false, message: '未知额度卡密类型' };
    if (type === 'custom') {
      const value = Number.parseInt(customQuota, 10);
      if (!Number.isInteger(value) || value < 1 || value > 9999) {
        return { ok: false, message: '自定义额度需为 1-9999 的整数' };
      }
      quota = value;
      const duration = resolveDuration('custom', customMs ?? DEFAULT_QUOTA_DAYS * DAY);
      if (!duration.ok) return duration;
      durationMs = duration.durationMs;
    } else {
      quota = def.quota;
      durationMs = def.durationMs;
    }
  }

  const total = Math.max(1, Math.min(100, Number.parseInt(count, 10) || 1));
  const now = new Date().toISOString();
  const created = [];
  for (let i = 0; i < total; i += 1) {
    const record = {
      id: crypto.randomUUID(),
      code: makeCode(),
      kind,
      type,
      durationMs,
      quota,
      createdAt: now,
      createdBy: { id: admin.id, email: admin.email },
      usedAt: null,
      usedBy: null,
    };
    items.push(record);
    created.push(record);
  }
  await persist();
  return { ok: true, created };
}

function list({ kind, page = 1, pageSize = 20 }) {
  const filtered = items
    .filter((item) => item.kind === kind)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  const size = Math.max(1, Math.min(100, Number.parseInt(pageSize, 10) || 20));
  const current = Math.max(1, Number.parseInt(page, 10) || 1);
  const start = (current - 1) * size;

  return {
    total: filtered.length,
    page: current,
    pageSize: size,
    items: filtered.slice(start, start + size),
  };
}

// 卡密是许可的唯一凭证：删除已使用的卡密会同步回收账号获得的许可/额度。
// 账号卡：许可时间直接置为 0（epoch），账号随即无法登录；
// 额度卡：移除该卡对应的额度批次；没有批次记录时退回按数量扣基础额度。
async function remove(ids) {
  const set = new Set(Array.isArray(ids) ? ids : []);
  if (set.size === 0) return { ok: false, message: '请选择要删除的卡密' };

  const before = items.length;
  const removedItems = items.filter((item) => set.has(item.id));
  items = items.filter((item) => !set.has(item.id));
  const removed = before - items.length;

  let revoked = 0;
  const affected = [];
  for (const item of removedItems) {
    if (!item.usedBy?.id) continue;
    const account = store.findById(item.usedBy.id);
    if (!account) continue;

    if (item.kind === 'account') {
      account.licensePermanent = false;
      account.licenseExpiresAt = new Date(0).toISOString();
    } else {
      const lots = Array.isArray(account.quotaLots) ? account.quotaLots : [];
      const index = lots.findIndex((lot) => lot.cardKeyId === item.id);
      if (index >= 0) {
        lots.splice(index, 1);
        account.quotaLots = lots;
      } else {
        account.gameAccountQuota = Math.max(
          0,
          (Number(account.gameAccountQuota) || 0) - (Number(item.quota) || 0),
        );
      }
    }
    await store.updateAccount(account);
    revoked += 1;
    affected.push(account.email);
  }

  if (removed > 0) await persist();

  return {
    ok: true,
    removed,
    removedUsed: removedItems.filter((item) => item.usedAt).length,
    revoked,
    affected,
  };
}

function summary() {
  return {
    account: items.filter((item) => item.kind === 'account').length,
    quota: items.filter((item) => item.kind === 'quota').length,
  };
}

// 某账号已使用的卡密（按使用时间倒序），供账号管理页展示来源
function usedByAccount(accountId) {
  if (!accountId) return [];
  return items
    .filter((item) => item.usedBy && item.usedBy.id === accountId && item.usedAt)
    .sort((a, b) => String(b.usedAt).localeCompare(String(a.usedAt)))
    .map((item) => ({
      id: item.id,
      code: item.code,
      kind: item.kind,
      type: item.type,
      quota: item.quota,
      durationMs: item.durationMs,
      usedAt: item.usedAt,
    }));
}

// 核销：账号卡把时长写入账号许可；额度卡追加一个带到期时间的额度批次。
// expectKind 用于限定卡密类型（续费只收账号卡，额度兑换只收额度卡）。
async function redeem({ code, account, expectKind }) {
  const normalized = normalizeCode(code);
  if (!normalized) return { ok: false, message: '请输入卡密' };

  const key = items.find((item) => normalizeCode(item.code) === normalized && !item.usedAt);
  if (!key) return { ok: false, message: '卡密不存在或已被使用' };
  if (!account) return { ok: false, message: '账号不存在' };

  if (expectKind && key.kind !== expectKind) {
    return {
      ok: false,
      message: expectKind === 'account'
        ? '这是额度卡密，不能延长登录时间；请登录后在「账号设置」里兑换额度'
        : '这是注册卡密，不能兑换额度；请用它续费登录时间',
    };
  }

  if (account.role === 'admin') {
    return { ok: false, message: '管理员账号默认无限时长与无限额度，无需使用卡密' };
  }

  const nowIso = new Date().toISOString();

  if (key.kind === 'account') {
    if (key.durationMs == null) {
      account.licensePermanent = true;
      account.licenseExpiresAt = null;
    } else {
      const current = account.licenseExpiresAt ? new Date(account.licenseExpiresAt).getTime() : 0;
      const base = Number.isFinite(current) && current > Date.now() ? current : Date.now();
      account.licenseExpiresAt = new Date(base + key.durationMs).toISOString();
    }
  } else {
    // 额度批次：到期只失效这部分额度，账号许可时间不受影响
    const lots = Array.isArray(account.quotaLots) ? account.quotaLots : [];
    lots.push({
      id: crypto.randomUUID(),
      cardKeyId: key.id,
      code: key.code,
      quota: Number(key.quota) || 0,
      grantedAt: nowIso,
      expiresAt: key.durationMs == null ? null : new Date(Date.now() + key.durationMs).toISOString(),
    });
    account.quotaLots = lots;
  }

  await store.updateAccount(account);

  key.usedAt = nowIso;
  key.usedBy = { id: account.id, email: account.email };
  await persist();

  return {
    ok: true,
    kind: key.kind,
    durationMs: key.durationMs,
    quota: key.quota,
    account: store.publicView(account),
  };
}

// 注册前预检：只校验，不消耗。注册仅接受账号卡密，额度卡密提示类型错误。
function precheckForRegister(code) {
  const normalized = normalizeCode(code);
  if (!normalized) return { ok: false, message: '请输入注册卡密' };

  const item = items.find((entry) => normalizeCode(entry.code) === normalized);
  if (!item) return { ok: false, message: '卡密不存在，请检查输入是否正确' };
  if (item.kind !== 'account') {
    return { ok: false, message: '卡密类型错误，注册只能使用账号卡密' };
  }
  if (item.usedAt) return { ok: false, message: '该卡密已被使用' };

  return { ok: true, item };
}

// 注册成功后消耗卡密；并发下若卡密已被占用则返回失败，由调用方回滚账号。
async function consumeForRegister(itemId, account) {
  const item = items.find((entry) => entry.id === itemId);
  if (!item) return { ok: false, message: '卡密不存在' };
  if (item.kind !== 'account') return { ok: false, message: '卡密类型错误' };
  if (item.usedAt) return { ok: false, message: '卡密已被使用' };

  item.usedAt = new Date().toISOString();
  item.usedBy = { id: account.id, email: account.email };
  item.usedAtRegistration = true;
  await persist();
  return { ok: true, item };
}

module.exports = {
  catalog,
  generate,
  list,
  remove,
  summary,
  redeem,
  precheckForRegister,
  consumeForRegister,
  usedByAccount,
  KINDS,
  STORE_FILE,
};
