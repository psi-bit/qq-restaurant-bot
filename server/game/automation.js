// 自动化设置：配置项定义、按游戏账号持久化、定时检测与执行
// 所有实际操作都复用 manager 封装（与页面按钮走同一条业务路径），不另发协议。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const manager = require('./manager');
const dishLib = require('./dish');

const { dataDir } = require('../paths');
const DATA_DIR = dataDir();
const FILE = path.join(DATA_DIR, 'automation.json');
const TICK_MS = 15000;
const HOUR = 60;
const DAY = 24 * HOUR;

/** 13 个自动化功能：间隔一律以「分钟」为单位 */
const TASKS = [
  { key: 'autoUpgradeLevel', label: '餐厅自动升级', group: 'general', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '检测是否达成升级条件，达成就自动升级' },
  { key: 'autoUpgradeStar', label: '餐厅自动升星', group: 'general', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '检测是否达成升星条件，达成就自动升星' },
  { key: 'autoClaimTasks', label: '自动领取所有任务奖励', group: 'general', defaultMinutes: 12 * HOUR, minMinutes: HOUR, maxMinutes: DAY,
    desc: '把所有可领取的成长/每日任务奖励逐个领取' },
  { key: 'autoShareReward', label: '自动领取每日分享奖励', group: 'general', defaultMinutes: 12 * HOUR, minMinutes: HOUR, maxMinutes: DAY,
    desc: '未完成分享奖励时自动完成并领取' },

  { key: 'autoAddDishes', label: '自动添加食材', group: 'business', defaultMinutes: 10, minMinutes: 1, maxMinutes: DAY,
    desc: '等同点一次「自动添加」，把各槽补满' },
  { key: 'autoUpgradeDishes', label: '自动更换高等级食材', group: 'business', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '菜单等级不是当前等级/等级-1/等级-2 时，把最低级换成最高级' },
  { key: 'autoRenewStaff', label: '自动续约员工', group: 'business', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '等同点一次「一键续约」' },
  { key: 'autoFeedPet', label: '自动喂食宠物', group: 'business', defaultMinutes: 10, minMinutes: 1, maxMinutes: DAY,
    desc: '等同点一次「喂食」' },
  { key: 'autoFreeShop', label: '自动领取商城每日免费福利', group: 'business', defaultMinutes: 12 * HOUR, minMinutes: HOUR, maxMinutes: DAY,
    desc: '领取商城里的 0 点券每日福利档' },

  { key: 'autoStealFriend', label: '自动偷师好友', group: 'social', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '对按最高等级排列的第一位可偷师好友使用偷师' },
  { key: 'autoExposeFriends', label: '自动揭发好友', group: 'social', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '对所有当前可揭发的好友逐个揭发' },
  { key: 'autoMoochFriends', label: '自动蹭好友饭', group: 'social', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '对当前可蹭饭的好友中等级最高的一位使用蹭饭' },
  { key: 'autoClaimDex', label: '自动领取图鉴', group: 'social', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '把每个菜系里可领取档位的奖励都领一遍' },
];
const TASK_MAP = new Map(TASKS.map((t) => [t.key, t]));

/** 把分钟数说成人话：30分钟 / 1小时 / 12小时 / 24小时 */
function fmtMinutes(min) {
  const n = Number(min) || 0;
  if (n >= HOUR && n % HOUR === 0) return `${n / HOUR}小时`;
  if (n >= HOUR) return `${Math.floor(n / HOUR)}小时${n % HOUR}分钟`;
  return `${n}分钟`;
}

let state = {};
let timer = null;
const inFlight = new Set();

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    state = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch {
    state = {};
  }
}

function saveState() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error('[automation] 设置写入失败：', err.message);
  }
}

function clampMinutes(value, task) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n <= 0) return task.defaultMinutes;
  return Math.max(task.minMinutes, Math.min(task.maxMinutes, n));
}

/** 某个游戏账号的规范化配置（含默认值） */
function settingsOf(accountId) {
  const saved = state[accountId] || {};
  const out = {};
  for (const task of TASKS) {
    const cur = saved[task.key] || {};
    out[task.key] = {
      enabled: Boolean(cur.enabled),
      intervalMinutes: clampMinutes(cur.intervalMinutes || task.defaultMinutes, task),
      lastRunAt: Number(cur.lastRunAt) || null,
      lastResult: typeof cur.lastResult === 'string' ? cur.lastResult : '',
    };
  }
  return out;
}

function setRuntime(accountId, key, patch) {
  const all = settingsOf(accountId);
  all[key] = { ...all[key], ...patch };
  if (!state[accountId]) state[accountId] = {};
  state[accountId][key] = all[key];
  saveState();
}

/** 更新单项设置；开启时会把上次检测时间清空，让下一次 tick 立即做一次检测 */
function updateSetting(accountId, key, patch = {}) {
  const task = TASK_MAP.get(key);
  if (!task) throw new Error('未知设置项');
  const all = settingsOf(accountId);
  const cur = all[key];
  const opening = patch.enabled === true && !cur.enabled;
  if (patch.enabled != null) cur.enabled = Boolean(patch.enabled);
  if (patch.intervalMinutes != null) {
    const n = Math.floor(Number(patch.intervalMinutes));
    if (!Number.isFinite(n) || n < task.minMinutes || n > task.maxMinutes) {
      throw new Error(`检测间隔需在${fmtMinutes(task.minMinutes)}~${fmtMinutes(task.maxMinutes)}之间`);
    }
    cur.intervalMinutes = n;
  }
  if (opening) { cur.lastRunAt = null; cur.lastResult = ''; }
  if (!state[accountId]) state[accountId] = {};
  state[accountId][key] = cur;
  saveState();
  return settingsOf(accountId);
}

/* --------------------------- 12 个功能的具体执行 --------------------------- */

/** 菜单槽位 + 菜品等级（菜品等级来自 ResDish.required_restaurant_level） */
function menuRows(record) {
  return (Array.isArray(record && record.menu) ? record.menu : []).map((m) => {
    const d = dishLib.dishById(m.dishId);
    return {
      slotId: Number(m.slotId),
      dishId: Number(m.dishId),
      level: d ? (Number(d.required_restaurant_level) || 0) : 0,
      count: Number(m.count) || 0,
    };
  }).sort((a, b) => a.level - b.level || a.slotId - b.slotId);
}

/** 把最低级的那道菜换成当前账号等级对应的最高级菜 */
async function upgradeDishes(accountId) {
  const record = store.find(accountId);
  if (!record) throw new Error('账号不存在');
  const level = Number(record.level) || 1;
  const rows = menuRows(record);
  const expected = [level, level - 1, level - 2].filter((x) => x > 0);
  const actual = rows.map((x) => x.level).sort((a, b) => b - a);
  if (actual.length && actual.length === expected.length && expected.every((lv, i) => actual[i] === lv)) {
    return '菜单等级已匹配，无需更换';
  }
  const lowest = rows[0];
  if (!lowest) return '菜单为空，跳过';

  const used = new Set(rows.map((x) => x.dishId));
  const learned = new Set((Array.isArray(record.learnedDishes) ? record.learnedDishes : []).map(Number));
  const pool = dishLib.dishesOfFamily(Number(record.mainFamilyId) || 0, level)
    .filter((d) => d.level === level && !used.has(d.dishId));
  const pick = pool.find((d) => learned.has(d.dishId))
    || pool.find((d) => d.unlocked)
    || pool[0];
  if (!pick) return `没有可用的${level}级菜品`;

  await manager.removeSlotDish(lowest.dishId, lowest.slotId, accountId);
  await manager.buyDishStock([{ dishId: pick.dishId, count: dishLib.shelfMax(level) }], accountId);
  return `已把${lowest.level}级菜换成${level}级${pick.name}`;
}

/** 免费档剩余次数：left 优先，其次 limitNum - bought */
function freeLeft(goods) {
  if (goods.left != null && goods.left !== '') return Number(goods.left);
  const limit = Number(goods.limitNum) || 0;
  return limit > 0 ? Math.max(0, limit - (Number(goods.bought) || 0)) : 1;
}

async function runTask(key, accountId) {
  switch (key) {
    case 'autoUpgradeLevel': {
      const view = manager.profileView(accountId);
      if (!view || !view.canUpgrade) return '未达成升级条件，忽略';
      await manager.upgradeLevel(accountId);
      return '已自动升级餐厅';
    }
    case 'autoUpgradeStar': {
      const view = manager.profileView(accountId);
      if (!view || !view.canUpgradeStar) return '未达成升星条件，忽略';
      await manager.upgradeStar(accountId);
      return '已自动升星餐厅';
    }
    case 'autoClaimTasks': {
      const view = manager.profileView(accountId);
      const list = [...(view.daily || []), ...(view.growth || [])].filter((t) => t.claimable);
      if (!list.length) return '没有可领取的任务奖励';
      for (const t of list) await manager.claimTask(t.taskId, accountId);
      return `已领取${list.length}个任务奖励`;
    }
    case 'autoShareReward': {
      const view = manager.profileView(accountId);
      if (!view || !view.online || !view.shareTask || view.shareTask.claimed) return '分享奖励已领取或暂不可领';
      await manager.claimShareReward(accountId);
      return '已自动领取分享奖励';
    }
    case 'autoAddDishes': {
      const result = await manager.autoAddDishes(accountId);
      return result.added ? `已自动添加${result.added}份食材` : '各槽已满，无需添加';
    }
    case 'autoUpgradeDishes':
      return upgradeDishes(accountId);
    case 'autoRenewStaff': {
      const view = manager.staffView(accountId);
      const ids = ((view && view.room) || []).map((s) => String(s.id)).filter(Boolean);
      if (!ids.length) return '雇员室没有员工';
      await manager.renewStaff(ids, accountId);
      return `已一键续约${ids.length}名员工`;
    }
    case 'autoFeedPet': {
      await manager.petFeed(accountId);
      return '已喂食宠物';
    }
    case 'autoFreeShop': {
      const view = manager.shopView(accountId);
      const list = (view.items || []).filter((g) => g.free && freeLeft(g) > 0);
      if (!list.length) return '免费福利已领完或尚未刷新商城';
      for (const g of list) await manager.buy(g.shopId, 1, accountId);
      return `已领取${list.length}档免费福利`;
    }
    case 'autoStealFriend': {
      const view = manager.friendView(accountId);
      const top = ((view && view.friends) || []).slice().sort((a, b) => b.level - a.level)[0];
      if (!top) return '好友列表为空';
      if (!top.canSteal) return `最高等级好友${top.name}当前不可偷师`;
      const result = await manager.stealStart(top.uid, accountId);
      return result && result.failed ? '偷师未成功' : `已对${top.name}发起偷师`;
    }
    case 'autoExposeFriends': {
      const view = manager.friendView(accountId);
      const list = ((view && view.friends) || []).filter((f) => f.canExpose);
      if (!list.length) return '没有可揭发的好友';
      let caught = 0;
      let rejected = 0;
      for (const f of list) {
        const one = await manager.stealExpose(f.uid, accountId);
        caught += Number(one && one.hits) || 0;
        if (!one || one.ok === false) rejected += 1;
      }
      if (caught) return `已揭发${caught}位好友`;
      return rejected ? `揭发未成功，${rejected}位好友被服务端拒绝` : '当前没有可揭发的偷菜好友';
    }
    case 'autoMoochFriends': {
      const view = manager.friendView(accountId);
      const list = ((view && view.friends) || []).filter((f) => f.canMooch);
      if (!list.length) return '没有可蹭饭的好友';
      const top = list.slice().sort((a, b) => b.level - a.level)[0];
      const result = await manager.mooch(top.uid, accountId);
      if (result && result.ok) return `已蹭饭${top.name}，获得${result.coin || 0}金币`;
      return `蹭饭${top.name}未成功（服务端原因码 ${result && result.reason != null ? result.reason : '未知'}）`;
    }
    case 'autoClaimDex': {
      const view = manager.dexView(accountId);
      const groups = ((view && view.groups) || []).filter((g) => Number(g.claimableCount) > 0);
      if (!groups.length) return '没有可领取的图鉴档位';
      let count = 0;
      for (const g of groups) {
        const result = await manager.dexClaimAll(g.familyId, accountId);
        count += Number(result && result.count) || 0;
      }
      return `已领取${count}档图鉴奖励`;
    }
    default:
      throw new Error('未知设置项');
  }
}

/** 一次调度：只处理在线账号、已开启且到达检测间隔的功能 */
async function tick() {
  const now = Date.now();
  for (const record of store.all()) {
    if (!record.running || record.status !== 'online') continue;
    const settings = settingsOf(record.id);
    for (const task of TASKS) {
      const cfg = settings[task.key];
      if (!cfg.enabled) continue;
      if (cfg.lastRunAt && now - cfg.lastRunAt < cfg.intervalMinutes * 60000) continue;
      const lock = `${record.id}:${task.key}`;
      if (inFlight.has(lock)) continue;
      inFlight.add(lock);
      // 先记时间，执行期间不重复触发
      setRuntime(record.id, task.key, { lastRunAt: now });
      try {
        const result = await runTask(task.key, record.id);
        setRuntime(record.id, task.key, { lastResult: result });
      } catch (err) {
        const text = `失败：${err.message}`;
        setRuntime(record.id, task.key, { lastResult: text });
        manager.pushLog('warn', `[自动设置]${task.label}${text}`, 'automation');
      } finally {
        inFlight.delete(lock);
      }
    }
  }
}

function start() {
  loadState();
  if (timer) clearInterval(timer);
  timer = setInterval(() => { tick().catch((err) => console.error('[automation] tick 异常：', err.message)); }, TICK_MS);
  timer.unref?.();
  // 服务启动后 3 秒先跑一次，开启状态的功能立刻做一次检测
  setTimeout(() => { tick().catch(() => {}); }, 3000);
}

/** 给设置页的下次检测倒计时用 */
function runtimeOf(accountId) {
  return settingsOf(accountId);
}

/** 游戏账号被删除：丢掉它的全部自动化配置和在途锁，避免 automation.json 里堆积孤儿数据 */
function forget(accountId) {
  const id = String(accountId || '');
  if (!id) return;
  let changed = false;
  if (Object.prototype.hasOwnProperty.call(state, id)) {
    delete state[id];
    changed = true;
  }
  for (const lock of [...inFlight]) {
    if (lock.startsWith(`${id}:`)) inFlight.delete(lock);
  }
  if (changed) saveState();
}

module.exports = {
  TASKS,
  fmtMinutes,
  settingsOf,
  updateSetting,
  runtimeOf,
  runTask,
  start,
  tick,
  forget,
};
