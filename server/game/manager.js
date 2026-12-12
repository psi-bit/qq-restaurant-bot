// 游戏账号会话管理：多账号并存，各自独立连接与状态
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const proto = require('./proto');
const { GameAccountSession, loadTemplates } = require('./session');

const ROOT = path.join(__dirname, '..', '..');
const FLOWS = path.join(ROOT, 'app', 'capture', 'flows.jsonl');
const FRAMES_FILE = path.join(__dirname, 'frames.json');

const sessions = new Map();

const { GOURMET_ITEMS: GOURMET_LABELS } = require('./gourmet');
const dishLib = require('./dish');
const staffLib = require('./staff');
const petLib = require('./pet');
const friendLib = require('./friend');
const dexLib = require('./dex');
const profileLib = require('./profile');

/* ------------------------- 运行日志（内存，最多 300 条） ------------------------- */
// 级别约定：normal 正常 / warn 警告 / fatal 致命
const LOG_LIMIT = 300;
const logs = [];

function pushLog(level, message, source = '') {
  logs.push({
    id: `${Date.now()}-${logs.length}`,
    at: new Date().toISOString(),
    level: level === 'fatal' || level === 'warn' ? level : 'normal',
    message: String(message || ''),
    source: source || '',
  });
  if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT);
}

function getLogs(limit = 100) {
  return logs.slice(-limit).reverse();
}

/* ------------------------- 升级速度（预留接口） ------------------------- */
// 计算方式待定：当前用「最近两次金币采样差 / 间隔秒数」估算，
// 若需要改成按等级经验曲线或按餐厅产出计算，只改这里即可。
const goldSamples = new Map(); // id -> { gold, at }

function sampleGold(id, gold) {
  if (gold == null || !Number.isFinite(Number(gold))) return;
  const now = Date.now();
  const prev = goldSamples.get(id);
  goldSamples.set(id, { gold: Number(gold), at: now });
  if (!prev) return;
  const seconds = (now - prev.at) / 1000;
  if (seconds < 3) return;
  const delta = Number(gold) - prev.gold;
  if (delta < 0) return; // 消费导致下降时不当作产出
  rates.set(id, Math.round(delta / seconds));
}

const rates = new Map();
// 手工覆盖：后续接入产出计算后可直接写死或改成函数
const GOLD_PER_SECOND_OVERRIDE = null;

function goldPerSecond(id) {
  if (GOLD_PER_SECOND_OVERRIDE != null) return GOLD_PER_SECOND_OVERRIDE;
  return rates.get(id) ?? null;
}

/* ------------------------- 大胃王数量 ------------------------- */
// 按背包里三种大胃王（990103/990104/990105）求和；无数据时返回 null
function gourmetCount() {
  const info = gourmetInfo();
  return info ? info.total : null;
}

/** 大胃王明细：总数 + 每种数量 */
function gourmetInfo(id) {
  const owner = primaryRecord(id);
  if (!owner) return null;
  if (owner.gourmet) return owner.gourmet;
  const byType = {};
  let total = 0;
  for (const id of Object.keys(GOURMET_LABELS)) {
    const count = (owner.items && owner.items[id]) || 0;
    byType[GOURMET_LABELS[id]] = count;
    total += count;
  }
  return { total, byType };
}

/** 使用大胃王：调用 CSItemUse */
async function useBigEater(itemId, count = 1, id) {
  const target = id || (shopView() || {}).accountId;
  const record = store.find(target);
  if (!record) throw new Error('账号不存在');
  if (!record.running || record.status !== 'online') throw new Error('账号未在线，无法使用大胃王');
  const session = ensureSession(record);
  if (!session.ws || session.ws.closed) await start(record.id);
  return session.useItem(itemId, count);
}

/** 当前展示账号（在线优先） */
function primaryRecord(id) {
  if (id) return store.find(id);
  const list = store.all();
  return list.find((a) => a.status === 'online' && a.running)
    || list.find((a) => a.status === 'online')
    || list.find((a) => a.gourmet && a.gourmet.total)
    || list[0]
    || null;
}

/** 菜谱页视图：菜单槽 + 收益估算 + 菜系菜谱表 */
function dishMenuView(id) {
  const record = primaryRecord(id);
  if (!record) return null;
  return { accountId: record.id, ...dishLib.buildMenuView(record) };
}

/** 需要在线会话的菜谱操作统一入口 */
async function withMenuSession(id, fn) {
  const record = primaryRecord(id);
  if (!record) throw new Error('账号不存在');
  if (!record.running || record.status !== 'online') throw new Error('账号未在线，请先启动账号');
  const session = ensureSession(record);
  if (!session.ws || session.ws.closed) await start(record.id);
  return fn(session, store.find(record.id) || record);
}

async function clearMenu(id) {
  return withMenuSession(id, (session) => session.clearMenu());
}

async function removeSlotDish(dishId, slotId, id) {
  return withMenuSession(id, (session) => session.removeSlotDish(dishId, slotId));
}

async function buyDishStock(items, id) {
  return withMenuSession(id, (session) => session.buyDishStock(items));
}

async function autoAddDishes(id) {
  return withMenuSession(id, (session) => session.autoAddDishes());
}

/* ------------------------------ 员工 ------------------------------ */

/** 员工页视图：人才市场（好友候选）+ 雇员室（已雇名册） */
function staffView(id) {
  const record = primaryRecord(id);
  if (!record) return null;
  return { accountId: record.id, ...staffLib.buildStaffView(record) };
}

async function hireStaff(uid, job, id) {
  return withMenuSession(id, (session) => session.hireStaff(uid, job));
}

async function changeStaffJob(ids, job, id) {
  return withMenuSession(id, (session) => session.changeStaffJob(ids, job));
}

async function dismissStaff(staffId, id) {
  return withMenuSession(id, (session) => session.dismissStaff(staffId));
}

async function renewStaff(ids, id) {
  return withMenuSession(id, (session) => session.renewStaff(ids));
}

/* ------------------------------ 个人页 ------------------------------ */

function profileView(id) {
  const record = primaryRecord(id);
  if (!record) return null;
  return { accountId: record.id, ...profileLib.buildProfileView(record) };
}

async function upgradeLevel(id) {
  return withMenuSession(id, (session) => session.upgradeLevel());
}

async function upgradeStar(id) {
  return withMenuSession(id, (session) => session.upgradeStar());
}

async function claimTask(taskId, id) {
  return withMenuSession(id, (session) => session.claimTask(taskId));
}

async function claimShareReward(id) {
  return withMenuSession(id, (session) => session.claimShareReward());
}

/* ------------------------------ 宠物 ------------------------------ */

function petView(id) {
  const record = primaryRecord(id);
  if (!record) return null;
  return { accountId: record.id, ...petLib.buildPetView(record) };
}

async function petOpen(id) {
  return withMenuSession(id, (session) => session.petOpen());
}

async function petFeed(id) {
  return withMenuSession(id, (session) => session.petFeed());
}

async function petDeploy(petId, id) {
  return withMenuSession(id, (session) => session.petDeploy(petId));
}

async function petRecall(id) {
  return withMenuSession(id, (session) => session.petRecall());
}

async function petRecords(id) {
  return withMenuSession(id, (session) => session.petRecords());
}

/** 图鉴视图：菜系分组 + 菜品解锁状态 + 图鉴分档位 */
function dexView(id) {
  const record = primaryRecord(id);
  if (!record) return null;
  return dexLib.buildDexView(record);
}

/** 领取图鉴单档奖励 */
async function dexClaim(stage, familyId, id) {
  return withMenuSession(id, (session) => session.dexClaim(stage, familyId));
}

/**
 * 一键领取：把当前菜系所有可领档位逐个用已验证的单档协议提交。
 * 客户端 model 里 stage=0 疑似「全部领取」，但没有抓包实证，先走稳妥的逐个提交。
 */
async function dexClaimAll(familyId, id) {
  const record = primaryRecord(id);
  const view = record ? dexLib.buildDexView(record) : null;
  const group = view ? view.groups.find((g) => Number(g.familyId) === Number(familyId)) : null;
  if (!group) throw new Error('菜系不存在');
  if (!group.claimableCount) return { ok: true, stages: [], count: 0 };
  return withMenuSession(id, async (session) => {
    const stages = [];
    for (const tier of group.tiers.filter((t) => t.claimable)) {
      const one = await session.dexClaim(tier.stage, Number(familyId));
      stages.push(...one.stages);
    }
    return { ok: true, stages, count: stages.length };
  });
}

/* --------------------------- 好友 / 社交 --------------------------- */

function friendView(id) {
  const record = primaryRecord(id);
  if (!record) return null;
  return { accountId: record.id, ...friendLib.buildFriendView(record) };
}

async function socialRecords(id) {
  return withMenuSession(id, (session) => session.socialRecords());
}

async function stealStart(uid, id) {
  return withMenuSession(id, (session) => session.stealStart(uid));
}

async function stealExpose(uid, id) {
  return withMenuSession(id, (session) => session.stealExpose(uid));
}

async function mooch(uid, id) {
  return withMenuSession(id, (session) => session.mooch(uid));
}

/** 商城数据：商品列表 + 余额 + 拥有数量 */
function shopView(id) {
  const owner = primaryRecord(id);
  if (!owner) return { items: [], coupon: null, gold: null, gourmet: null, updatedAt: null };
  return {
    accountId: owner.id,
    items: owner.shop || [],
    coupon: owner.coupon ?? null,
    gold: owner.gold ?? null,
    gourmet: owner.gourmet || { total: 0, byType: {} },
    updatedAt: owner.shopUpdatedAt || null,
    online: owner.status === 'online',
  };
}

/** 刷新商城（重新向游戏拉商品定义） */
async function refreshShop(id) {
  const target = id || (shopView() || {}).accountId;
  const record = store.find(target);
  if (!record) throw new Error('账号不存在');
  const session = ensureSession(record);
  if (!session.ws || session.ws.closed) await start(record.id);
  return session.refreshShop();
}

/** 购买商品 */
async function buy(shopId, count = 1, id) {
  const target = id || shopView().accountId;
  const record = store.find(target);
  if (!record) throw new Error('账号不存在');
  const session = ensureSession(record);
  if (!session.ws || session.ws.closed) await start(record.id);
  return session.buy(shopId, count);
}

function getSession(id) {
  return sessions.get(id) || null;
}

function ensureSession(record) {
  let session = sessions.get(record.id);
  if (!session) {
    session = new GameAccountSession(record);
    // 会话事件 → 运行日志；金币采样 → 升级速度估算
    session.onEvent = (level, message) => pushLog(level, message, 'session');
    session.onStats = (patch) => {
      if (patch && patch.gold != null) sampleGold(record.id, patch.gold);
    };
    sessions.set(record.id, session);
  }
  return session;
}

async function start(id) {
  const record = store.find(id);
  if (!record) throw new Error('账号不存在');
  const session = ensureSession(record);
  try {
    await session.start();
    return session.snapshot();
  } catch (err) {
    pushLog('fatal', `账号${record.name}启动失败：${err.message}`, 'session');
    throw err;
  }
}

function stop(id) {
  const session = sessions.get(id);
  if (session) session.stop();
  else store.patchRuntime(id, { status: 'stopped', running: false, lastError: '未在运行' });
  const record = store.find(id);
  pushLog('warn', `账号${record ? record.name : id}已停止运行，不再保持游戏连接`, 'session');
  return store.publicView(record);
}

function remove(id) {
  const record = store.find(id);
  const session = sessions.get(id);
  if (session) session.stop('账号已删除');
  sessions.delete(id);
  goldSamples.delete(id);
  rates.delete(id);
  pushLog('warn', `账号${record ? record.name : id}已删除，令牌与配置一并移除`, 'session');
  return store.remove(id);
}

function list() {
  return store.all().map((record) => store.publicView(record));
}

function snapshot(id) {
  const session = sessions.get(id);
  return session ? session.snapshot() : store.publicView(store.find(id));
}

/** 从最近一次抓包记录里提取登录凭证，供页面“导入”用 */
function importLatest() {
  if (!fs.existsSync(FLOWS)) throw new Error('没有抓包记录，请先启动抓包并重开游戏');
  const lines = fs.readFileSync(FLOWS, 'utf8').split('\n');
  let record = null;
  let url = '';
  let loginIndex = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.includes('CSLogin.req')) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed.kind !== 'ws' || !parsed.from_client || !parsed.content_b64) continue;
    record = parsed;
    url = parsed.url || '';
    loginIndex = i;
    break;
  }
  if (!record) throw new Error('抓包记录里没有登录帧，请重开一次游戏');

  // 登录帧自身的地址是「续连」用的（token= 为空）；
  // 首次进场的握手地址带 token=，需要从登录帧往前找最近的一条。
  const HANDSHAKE = /[?&]token=[0-9a-fA-F]{16,}/;
  const pickHandshake = (from, step) => {
    for (let i = from; i >= 0 && i < lines.length; i += step) {
      const line = lines[i];
      if (!HANDSHAKE.test(line)) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed.kind !== 'ws' || !parsed.url) continue;
        if (!HANDSHAKE.test(parsed.url)) continue;
        return parsed.url;
      } catch {
        continue;
      }
    }
    return '';
  };
  const handshakeUrl = pickHandshake(loginIndex, -1) || pickHandshake(loginIndex, 1);
  if (handshakeUrl) url = handshakeUrl;

  const frame = Buffer.from(record.content_b64, 'base64');
  const body = proto.parse(frame.subarray(12 + frame.readUInt32LE(0)));
  let accountValue = '';
  let token = '';
  for (const field of body) {
    if (field.wire !== 2) continue;
    const text = field.bytes.toString('latin1');
    if (/^[0-9A-Fa-f]{32}$/.test(text)) accountValue = text.toUpperCase();
    if (text.startsWith('qq1.')) token = text;
  }

  let wsToken = '';
  let hashKey = '';
  try {
    // hash_key / account_value 从登录帧自身地址取（续连地址携带）
    const loginUrl = new URL(record.url || '');
    hashKey = loginUrl.searchParams.get('hash_key') || '';
    if (!accountValue) accountValue = (loginUrl.searchParams.get('account_value') || '').toUpperCase();
  } catch {
    /* ignore */
  }
  try {
    // 首次进场的握手令牌只在带 token= 的地址上
    const handshake = new URL(url);
    wsToken = handshake.searchParams.get('token') || '';
    if (!hashKey) hashKey = handshake.searchParams.get('hash_key') || '';
  } catch {
    /* ignore */
  }

  if (!accountValue || !token) throw new Error('登录帧里没解析到账号或令牌，请重开游戏再抓一次');

  // 顺带把三类帧缓存成模板（新账号复用）
  try {
    if (!fs.existsSync(FRAMES_FILE)) {
      const pick = (needle) => {
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          if (!lines[i].includes(needle)) continue;
          const p = JSON.parse(lines[i]);
          if (p.kind === 'ws' && p.from_client && p.content_b64) return p;
        }
        return null;
      };
      const enter = pick('CSEnterGame.req');
      const heartbeat = pick('CSHeartbeat.req');
      if (enter && heartbeat) {
        fs.writeFileSync(FRAMES_FILE, JSON.stringify({
          login: { b64: record.content_b64, url },
          enter: { b64: enter.content_b64, url: enter.url },
          heartbeat: { b64: heartbeat.content_b64, url: heartbeat.url },
        }, null, 2));
      }
    }
  } catch {
    /* 模板写入失败不回滚导入 */
  }

  return {
    accountValue,
    token,
    hashKey,
    wsToken: wsToken && /^[0-9a-f]{32}$/i.test(wsToken) ? wsToken : '',
    avatarUrl: store.avatarOf(accountValue),
    capturedAt: record.at,
  };
}

/** 服务启动时把标记为运行中的账号拉起来 */
async function bootAutoStart() {
  const running = store.all().filter((item) => item.running);
  for (const record of running) {
    try {
      const session = ensureSession(record);
      await session.start();
      console.log(`[game] 已恢复账号「${record.name}」`);
    } catch (err) {
      console.log(`[game] 账号「${record.name}」恢复失败：${err.message}`);
      store.patchRuntime(record.id, { status: 'error', lastError: err.message, running: false });
    }
  }
}

module.exports = {
  getLogs,
  gourmetInfo,
  useBigEater,
  dishMenuView,
  clearMenu,
  removeSlotDish,
  buyDishStock,
  autoAddDishes,
  staffView,
  hireStaff,
  changeStaffJob,
  dismissStaff,
  renewStaff,
  profileView,
  upgradeLevel,
  upgradeStar,
  claimTask,
  claimShareReward,
  petView,
  petOpen,
  petFeed,
  petDeploy,
  petRecall,
  petRecords,
  dexView,
  dexClaim,
  dexClaimAll,
  friendView,
  socialRecords,
  stealStart,
  stealExpose,
  mooch,
  shopView,
  refreshShop,
  buy,
  goldPerSecond,
  gourmetCount,
  pushLog,
  list,
  start,
  stop,
  remove,
  snapshot,
  ensureSession,
  importLatest,
  bootAutoStart,
  loadTemplates,
};
