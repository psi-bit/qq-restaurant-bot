// 游戏账号存储：令牌加密落盘，通行密钥只存 scrypt 哈希
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, 'data');
const FILE = path.join(DATA_DIR, 'game-accounts.json');
const SECRET_FILE = path.join(DATA_DIR, 'session-secret');

function loadKey() {
  let secret = '';
  try {
    secret = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  } catch {
    secret = crypto.randomBytes(32).toString('hex');
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(SECRET_FILE, secret, 'utf8');
    } catch {
      /* ignore */
    }
  }
  return crypto.createHash('sha256').update(`${secret}:game-token:v1`).digest();
}

const KEY = loadKey();

function encrypt(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(Buffer.from(text, 'utf8')), cipher.final()]);
  return [iv.toString('base64'), enc.toString('base64'), cipher.getAuthTag().toString('base64')].join('.');
}

function decrypt(payload) {
  if (!payload) return '';
  try {
    const [ivB64, dataB64, tagB64] = payload.split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function hashPasskey(passkey, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(passkey), salt, 32).toString('hex');
  return { salt, hash };
}

function verifyPasskey(passkey, salt, hash) {
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(String(passkey), salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(hash, 'hex'));
}

let items = [];
function load() {
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    items = Array.isArray(parsed) ? parsed : [];
  } catch {
    items = [];
  }
}

function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(items, null, 2), 'utf8');
  } catch (err) {
    console.error('[game-store] 写入失败', err.message);
  }
}

function all() {
  return items;
}

function find(id) {
  return items.find((item) => item.id === id) || null;
}

function findByAccountValue(value) {
  return items.find((item) => item.accountValue === value) || null;
}

function avatarOf(accountValue) {
  return accountValue
    ? `https://thirdqq.qlogo.cn/qqapp/1112458959/${accountValue}/640`
    : '';
}

function create({ name, passkey, accountValue, token, hashKey, wsToken, ownerId }) {
  const { salt, hash } = hashPasskey(passkey);
  const now = new Date().toISOString();
  const record = {
    id: crypto.randomUUID(),
    // 归属网页账号：谁名下，谁（以及管理员）能看到这个游戏账号
    ownerId: ownerId ? String(ownerId) : null,
    name: String(name).trim(),
    passkeySalt: salt,
    passkeyHash: hash,
    accountValue: String(accountValue || '').toUpperCase(),
    tokenEnc: encrypt(String(token || '')),
    hashKey: String(hashKey || ''),
    wsTokenEnc: encrypt(String(wsToken || '')),
    avatarUrl: avatarOf(accountValue),
    running: false,
    status: 'idle',
    lastError: '',
    playerName: '',
    level: null,
    exp: null,
    expMax: null,
    items: {},
    gourmet: { total: 0, byType: {} },
    shop: [],
    shopUpdatedAt: null,
    gold: null,
    coupon: null,
    createdAt: now,
    updatedAt: now,
    startedAt: null,
  };
  items.push(record);
  save();
  return record;
}

function update(id, patch, passkey) {
  const record = find(id);
  if (!record) return null;
  if (patch.name !== undefined) record.name = String(patch.name).trim();
  if (patch.ownerId !== undefined) record.ownerId = patch.ownerId ? String(patch.ownerId) : null;
  if (patch.accountValue !== undefined) {
    record.accountValue = String(patch.accountValue).toUpperCase();
    record.avatarUrl = avatarOf(record.accountValue);
  }
  if (patch.token) record.tokenEnc = encrypt(String(patch.token));
  if (patch.hashKey !== undefined) record.hashKey = String(patch.hashKey);
  if (patch.wsToken) record.wsTokenEnc = encrypt(String(patch.wsToken));
  if (passkey) {
    const { salt, hash } = hashPasskey(passkey);
    record.passkeySalt = salt;
    record.passkeyHash = hash;
  }
  record.updatedAt = new Date().toISOString();
  save();
  return record;
}

function remove(id) {
  const before = items.length;
  items = items.filter((item) => item.id !== id);
  if (items.length === before) return false;
  save();
  return true;
}

function patchRuntime(id, patch) {
  const record = find(id);
  if (!record) return null;
  Object.assign(record, patch);
  record.updatedAt = new Date().toISOString();
  save();
  return record;
}

function credentials(record) {
  return {
    token: decrypt(record.tokenEnc),
    wsToken: decrypt(record.wsTokenEnc),
    hashKey: record.hashKey || '',
    accountValue: record.accountValue || '',
  };
}

/** 对外视图：绝不含 token / wsToken / 哈希 */
function publicView(record) {
  if (!record) return null;
  return {
    id: record.id,
    ownerId: record.ownerId || null,
    name: record.name,
    accountValue: record.accountValue,
    accountShort: record.accountValue ? `${record.accountValue.slice(0, 6)}…${record.accountValue.slice(-4)}` : '',
    avatarUrl: record.avatarUrl,
    running: Boolean(record.running),
    status: record.status || 'idle',
    lastError: record.lastError || '',
    playerName: record.playerName || '',
    level: record.level ?? null,
    exp: record.exp ?? null,
    expMax: record.expMax ?? null,
    decorLevel: record.decorLevel ?? null,
    decorValue: record.decorValue ?? null,
    mainFamilyId: record.mainFamilyId ?? null,
    star: record.star ?? null,
    menu: record.menu || [],
    learnedDishes: record.learnedDishes || [],
    items: record.items || {},
    gourmet: record.gourmet || { total: 0, byType: {} },
    shop: record.shop || [],
    shopUpdatedAt: record.shopUpdatedAt || null,
    gold: record.gold ?? null,
    coupon: record.coupon ?? null,
    hasToken: Boolean(record.tokenEnc),
    hasWsToken: Boolean(record.wsTokenEnc),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    startedAt: record.startedAt,
  };
}

load();

module.exports = {
  all,
  find,
  findByAccountValue,
  create,
  update,
  remove,
  patchRuntime,
  publicView,
  credentials,
  verifyPasskey,
  avatarOf,
  hashPasskey,
  FILE,
};
