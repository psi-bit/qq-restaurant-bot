// 自动化设置：配置项定义、按游戏账号持久化、定时检测与执行
// 所有实际操作都复用 manager 封装（与页面按钮走同一条业务路径），不另发协议。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const manager = require('./manager');
const dishLib = require('./dish');
const { gourmetName } = require('./gourmet');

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
  { key: 'autoClaimMail', label: '自动领取邮件附件', group: 'social', defaultMinutes: 6 * HOUR, minMinutes: HOUR, maxMinutes: DAY,
    desc: '拉取邮箱并逐个领取未读邮件的附件奖励' },
  { key: 'autoClaimDex', label: '自动领取图鉴', group: 'social', defaultMinutes: 30, minMinutes: 1, maxMinutes: DAY,
    desc: '把每个菜系里可领取档位的奖励都领一遍' },
  { key: 'autoVisitFriends', label: '自动好友拜访', group: 'social', defaultMinutes: 60, minMinutes: 5, maxMinutes: DAY,
    desc: '每轮限额串行拜访好友，可选拜访后点赞' },
  { key: 'autoBigEater', label: '自动大胃王', group: 'business', defaultMinutes: 30, minMinutes: 5, maxMinutes: DAY,
    desc: '备菜充足时按最低档每次自动使用 1 个' },
  { key: 'autoRestOperate', label: '自动经营结算', group: 'business', defaultMinutes: 2, minMinutes: 1, maxMinutes: 20,
    desc: '结算出餐台上已成熟的菜品收益，并用空闲出餐位补菜' },

  { key: 'autoHireStaff', label: '自动雇佣员工', group: 'business', defaultMinutes: 60, minMinutes: 5, maxMinutes: DAY,
    desc: '岗位不足时从人才市场雇佣，仍受最低金币约束' },
  { key: 'autoBalanceJob', label: '自动平衡岗位', group: 'business', defaultMinutes: 60, minMinutes: 5, maxMinutes: DAY,
    desc: '按厨师/服务员目标自动调岗' },
  { key: 'autoPetDeploy', label: '宠物部署与召回', group: 'business', defaultMinutes: 30, minMinutes: 5, maxMinutes: DAY,
    desc: '未启用时部署宠物；可选空粮召回' },
  { key: 'autoShopRead', label: '商城目录只读', group: 'system', defaultMinutes: 60, minMinutes: 5, maxMinutes: DAY,
    desc: '读取商品、价格、货币与剩余限购，不产生购买' },
  { key: 'autoShopBuy', label: '商城回执购买', group: 'system', defaultMinutes: 60, minMinutes: 5, maxMinutes: DAY,
    desc: '只购买明确配置的商品并校验限购进度' },
  { key: 'autoUseItem', label: '通用道具使用', group: 'system', defaultMinutes: 60, minMinutes: 5, maxMinutes: DAY,
    desc: '只使用明确配置且已支持的道具，每次 1 个' },
];
const TASK_MAP = new Map(TASKS.map((t) => [t.key, t]));

/** 自动化功能 → 运行日志模块标签 */
const TASK_MODULE = {
  autoUpgradeLevel: '餐厅', autoUpgradeStar: '餐厅',
  autoClaimTasks: '任务', autoShareReward: '任务',
  autoAddDishes: '菜品', autoUpgradeDishes: '菜品',
  autoRenewStaff: '员工', autoHireStaff: '员工', autoBalanceJob: '员工',
  autoFeedPet: '宠物', autoPetDeploy: '宠物',
  autoFreeShop: '商城', autoShopRead: '商城', autoShopBuy: '商城', autoUseItem: '商城',
  autoBigEater: '大胃王',
  autoRestOperate: '经营',
  autoStealFriend: '好友', autoExposeFriends: '好友', autoMoochFriends: '好友', autoVisitFriends: '好友',
  autoClaimMail: '邮件',
  autoClaimDex: '图鉴',
};

function moduleOf(key) {
  return TASK_MODULE[key] || '系统';
}

/** 结果文案 → 日志级别：什么都没做算「条件跳过」，做了算「成功」 */
function logLevelOf(result) {
  const text = String(result || '');
  if (/^失败/.test(text)) return 'warn';
  if (/无需|没有|跳过|忽略|未达成|已达|暂无|未配置|已领取|不可|为空|不足|未开启|已停止/.test(text)) return 'skip';
  return 'normal';
}

/**
 * 消费与频率策略：与模块开关分离的一组约束。
 * type: int 整数 / bool 开关 / ids 逗号分隔的 ID 列表
 *
 * 只收录第 1 期模块真正会读到的项。宁可少收，也不存用不上的死配置：
 * 换菜库存上限、空槽自动上架、低库存安全换菜要等菜单槽位逻辑补齐；
 * 商城自动购买 / 自动使用道具这两个开关与对应模块开关重复，合并成单一开关。
 */
const STRATEGY_FIELDS = [
  { key: 'minGold', label: '最低金币', desc: '消费后不得低于', type: 'int', def: 0, min: 0, max: 9999999999 },
  { key: 'minStaff', label: '最低员工数', desc: '低于该人数时触发自动雇佣，仍受雇佣上限约束', type: 'int', def: 3, min: 0, max: 30 },
  { key: 'minChef', label: '最低厨师', desc: '自动按实际灶台数配岗', type: 'int', def: 2, min: 0, max: 30 },
  { key: 'minWaiter', label: '最低服务员', desc: '忙餐厅至少保留 2 名', type: 'int', def: 2, min: 0, max: 30 },
  { key: 'renewAheadHours', label: '提前续约', desc: '合同到期前小时数', type: 'int', def: 6, min: 0, max: 720 },
  { key: 'friendsPerRound', label: '好友每轮', desc: '每轮最多拜访人数', type: 'int', def: 3, min: 1, max: 50 },
  { key: 'skipAbnormalFriend', label: '跳过异常好友', desc: '单个好友失败时继续下一位，不中断整轮', type: 'bool', def: true },
  { key: 'likeAfterVisit', label: '拜访后拍一拍', desc: '拜访完成后在好友餐厅内发一次拍一拍（CSRestPat）', type: 'bool', def: true },
  { key: 'moochPerRound', label: '蹭饭每轮', desc: '每轮最多选择开放餐厅数', type: 'int', def: 1, min: 1, max: 50 },
  { key: 'petFeedThresholdMs', label: '宠物喂食阈值', desc: '剩余食物低于该时长才补充（毫秒）', type: 'int', def: 3600000, min: 0, max: 86400000 },
  { key: 'deployPetId', label: '指定部署宠物 ID', desc: '0 表示自动选择编号最高的可用宠物', type: 'int', def: 0, min: 0, max: 9999999 },
  { key: 'petRecallOnEmpty', label: '空粮自动召回', desc: '宠物食物吃空时先召回再重新部署', type: 'bool', def: false },
  { key: 'shopBuyIds', label: '自动购买商品 ID', desc: '多个 ID 用逗号分隔；默认留空不购买', type: 'ids', def: '' },
  { key: 'useItemIds', label: '自动使用道具 ID', desc: '多个 ID 用逗号分隔；留空不使用任何道具', type: 'ids', def: '' },
];
const STRATEGY_MAP = new Map(STRATEGY_FIELDS.map((f) => [f.key, f]));
const STRATEGY_KEY = '__strategy';

/** 逗号分隔的 ID 列表 → 去重后的正整数数组 */
function parseIdList(raw) {
  if (Array.isArray(raw)) return [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  return [...new Set(String(raw || '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0))];
}

/** 按字段类型把任意输入规范化成合法值；非法返回 null */
function normalizeStrategyValue(field, raw) {
  if (field.type === 'bool') return Boolean(raw);
  if (field.type === 'ids') return parseIdList(raw);
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return null;
  if (n < field.min || n > field.max) return null;
  return n;
}

/** 某个游戏账号的策略（含默认值；老数据没有这一段时自动补齐） */
function strategyOf(accountId) {
  const saved = (state[accountId] && state[accountId][STRATEGY_KEY]) || {};
  const out = {};
  for (const field of STRATEGY_FIELDS) {
    const hit = Object.prototype.hasOwnProperty.call(saved, field.key) ? saved[field.key] : undefined;
    const norm = hit === undefined ? null : normalizeStrategyValue(field, hit);
    out[field.key] = norm == null
      ? (field.type === 'ids' ? parseIdList(field.def) : field.def)
      : norm;
  }
  return out;
}

/** 批量更新策略：只接受已定义字段，逐项校验范围 */
function updateStrategy(accountId, patch = {}) {
  if (!patch || typeof patch !== 'object') throw new Error('策略参数格式错误');
  const next = strategyOf(accountId);
  for (const [key, raw] of Object.entries(patch)) {
    const field = STRATEGY_MAP.get(key);
    if (!field) continue; // 未知字段直接忽略，避免前端传错键就把配置写坏
    const norm = normalizeStrategyValue(field, raw);
    if (norm == null) {
      throw new Error(`${field.label}需在 ${field.min} ~ ${field.max} 之间`);
    }
    next[key] = norm;
  }
  if (!stateLoaded) throw new Error('自动化配置尚未加载，无法保存');
  if (!state[accountId]) state[accountId] = {};
  state[accountId][STRATEGY_KEY] = next;
  saveState();
  return strategyOf(accountId);
}

/** 把分钟数说成人话：30分钟 / 1小时 / 12小时 / 24小时 */
function fmtMinutes(min) {
  const n = Number(min) || 0;
  if (n >= HOUR && n % HOUR === 0) return `${n / HOUR}小时`;
  if (n >= HOUR) return `${Math.floor(n / HOUR)}小时${n % HOUR}分钟`;
  return `${n}分钟`;
}

let state = {};
let stateLoaded = false;
let timer = null;
const inFlight = new Set();

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    state = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch {
    state = {};
  }
  stateLoaded = true;
}

/**
 * 没 loadState() 过就写盘 = 用空对象整份覆盖真实配置。
 * 这个模块会被 server/index.js 的 start() 加载，也会被脚本单独 require，
 * 所以这里硬性要求先读再写，宁可不落盘也不能吃掉用户配置。
 */
function saveState() {
  if (!stateLoaded) {
    console.error('[automation] 尚未读取配置，拒绝写入以免覆盖现有数据');
    return false;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    return true;
  } catch (err) {
    console.error('[automation] 设置写入失败：', err.message);
    return false;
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
  if (!stateLoaded) throw new Error('自动化配置尚未加载，无法保存');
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

  // 与客户端「学习并替换」一致：先学新菜（未学会时）→ 移除最低级槽位 → 买新菜补满该槽
  if (!learned.has(Number(pick.dishId))) {
    await manager.learnDish(pick.dishId, accountId);
  }
  await manager.removeSlotDish(lowest.dishId, lowest.slotId, accountId);
  const bought = await manager.buyDishStock(
    [{ dishId: pick.dishId, count: dishLib.shelfMax(level) }],
    accountId,
  );
  const after = Array.isArray(bought && bought.menu) ? bought.menu : [];
  if (!after.some((m) => Number(m.dishId) === Number(pick.dishId))) {
    throw new Error(`替换${pick.name}后菜单未生效（回包菜单：${after.map((m) => m.dishId).join('/') || '空'}）`);
  }
  return `已把${lowest.level}级菜换成${level}级${pick.name}`;
}

/** 免费档剩余次数：left 优先，其次 limitNum - bought */
function freeLeft(goods) {
  if (goods.left != null && goods.left !== '') return Number(goods.left);
  const limit = Number(goods.limitNum) || 0;
  return limit > 0 ? Math.max(0, limit - (Number(goods.bought) || 0)) : 1;
}

async function runTask(key, accountId) {
  const strategy = strategyOf(accountId);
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
      // 成长任务是链式的：领完一个服务端才下发下一个，所以要反复重读视图再领
      let claimed = 0;
      const failed = [];
      for (let round = 0; round < 5; round += 1) {
        const view = manager.profileView(accountId);
        const list = [...(view.growth || []), ...(view.daily || [])].filter((t) => t.claimable);
        if (!list.length) break;
        let progressed = false;
        for (const t of list) {
          const who = t.name || `任务 ${t.taskId}`;
          try {
            await manager.claimTask(t.taskId, accountId);
            claimed += 1;
            progressed = true;
          } catch (err) {
            // 单个任务失败不中断整轮，否则后面的成长任务永远领不到
            failed.push(`${who}：${err.message}`);
            manager.pushLog('warn', `[任务]领取「${who}」失败：${err.message}`, 'automation');
          }
        }
        if (!progressed) break;
      }
      if (!claimed && !failed.length) return '没有可领取的任务奖励';
      if (failed.length) return `已领取${claimed}个任务奖励，${failed.length}个失败（${failed.slice(0, 3).join('；')}）`;
      return `已领取${claimed}个任务奖励`;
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
      const room = ((view && view.room) || []);
      // 只续约合同即将到期的，避免每次检测都把全部员工续一遍
      const windowMs = Math.max(0, Number(strategy.renewAheadHours) || 0) * 3600000;
      const due = room.filter((s) => s.id && (Number(s.remainMs) || 0) <= windowMs);
      if (!due.length) return `没有 ${strategy.renewAheadHours} 小时内到期的合同`;
      await manager.renewStaff(due.map((s) => String(s.id)), accountId);
      return `已续约 ${due.length} 名临期员工`;
    }
    case 'autoFeedPet': {
      const view = manager.petView(accountId);
      if (!view || !view.active) return '没有在守护的宠物';
      const remain = Number((view.food || {}).remainMs) || 0;
      if (remain >= Number(strategy.petFeedThresholdMs)) return `宠物食物还够 ${Math.round(remain / 60000)} 分钟，无需补充`;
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
    case 'autoClaimMail': {
      const mails = await manager.refreshMails(accountId);
      const pending = (mails || []).filter((m) => Array.isArray(m.attachments) && m.attachments.length > 0 && m.unread);
      if (!pending.length) return '没有可领取的未读邮件附件';
      let claimed = 0;
      const failed = [];
      for (const m of pending) {
        try {
          await manager.drawMailAttach(m.mailId, accountId);
          claimed += 1;
        } catch (err) {
          failed.push(`#${m.mailId}:${err.message}`);
        }
      }
      if (!claimed) throw new Error(`邮件附件领取全部失败（${failed.slice(0, 2).join('；')}）`);
      return `已领取${claimed}封邮件附件${failed.length ? `，${failed.length}封失败` : ''}`;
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
      // 一次锁住场景，在好友场景之间直接切换（客户端就是这么连着揭发的）
      const results = await manager.exposeMany(list.map((f) => f.uid), accountId);
      for (const one of results) {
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
      const targets = list.slice().sort((a, b) => b.level - a.level).slice(0, Math.max(1, Number(strategy.moochPerRound) || 1));
      let ok = 0;
      let coin = 0;
      let lastReason = null;
      for (const f of targets) {
        const result = await manager.mooch(f.uid, accountId);
        if (result && result.ok) { ok += 1; coin += Number(result.coin) || 0; } else lastReason = result && result.reason != null ? result.reason : lastReason;
      }
      if (ok) return `已蹭饭 ${ok} 位好友，获得 ${coin} 金币`;
      return `蹭饭未成功（服务端原因码 ${lastReason != null ? lastReason : '未知'}）`;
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
    case 'autoVisitFriends': {
      const view = manager.friendView(accountId);
      const all = ((view && view.friends) || []).slice().sort((a, b) => b.level - a.level);
      if (!all.length) return '好友列表为空';
      const targets = all.slice(0, Math.max(1, Number(strategy.friendsPerRound) || 1));
      const pat = strategy.likeAfterVisit !== false;
      let done = 0;
      let failed = 0;
      let patFailed = 0;
      for (const f of targets) {
        try {
          const res = await manager.visitFriend(f.uid, accountId, { pat });
          done += 1;
          if (pat && res && res.pat && res.pat.ok === false) patFailed += 1;
        } catch (err) {
          failed += 1;
          if (!strategy.skipAbnormalFriend) return `拜访${f.name}失败：${err.message}`;
        }
      }
      if (!done) return `本轮 ${targets.length} 位好友全部拜访失败`;
      const tail = patFailed ? `（${patFailed} 位拍一拍未成功）` : '';
      return (failed ? `已拜访 ${done} 位好友，${failed} 位失败` : `已拜访 ${done} 位好友`) + tail;
    }
    case 'autoRestOperate': {
      const before = store.find(accountId) || {};
      const slots = Array.isArray(before.restSlots) ? before.restSlots : [];
      const pool = (Array.isArray(before.restSlotPool) ? before.restSlotPool : [])
        .map((x) => Number(x) || 0).filter(Boolean);
      // 1) 结算：到成熟时间的实例逐个发 CSRestOperate f3 领收益
      let collected = 0;
      let coin = 0;
      let exp = 0;
      const now = Date.now();
      for (const s of slots) {
        if (!(Number(s.id) > 0)) continue;
        const readyAt = Number(s.readyAt) || 0;
        if (readyAt > now) continue;
        try {
          const r = await manager.restCollect(s.id, accountId);
          collected += 1;
          coin += Number(r.gainedCoin) || 0;
          exp += Number(r.gainedExp) || 0;
        } catch { /* 单个失败不阻断，下轮重试 */ }
      }
      // 2) 上菜：用空闲出餐位（池子只用回包里见过的 id）补菜单里有库存的菜
      const after = store.find(accountId) || {};
      const live = Array.isArray(after.restSlots) ? after.restSlots : [];
      const menu = (Array.isArray(after.restMenu) ? after.restMenu : [])
        .filter((m) => Number(m.dishId) > 0 && Number(m.count) > 0);
      const used = new Set(live.map((s) => Number(s.id)));
      const free = pool.filter((id) => !used.has(id));
      let served = 0;
      if (free.length && menu.length) {
        const batch = Math.min(free.length, 8);
        for (let i = 0; i < batch; i += 1) {
          const dish = menu[i % menu.length];
          try {
            await manager.restServe(free[i], dish.dishId, accountId);
            served += 1;
          } catch { /* 单个失败不阻断 */ }
        }
      }
      const bits = [];
      if (collected) bits.push(`结算 ${collected} 份（+${coin} 金币 / +${exp} 经验）`);
      if (served) bits.push(`上菜 ${served} 份`);
      if (!bits.length) return '出餐台没有可结算的菜品，也没有空闲位可上菜';
      return bits.join('，');
    }
    case 'autoBigEater': {
      const info = manager.gourmetInfo(accountId);
      const byType = (info && info.byType) || {};
      // 最低档优先：萌新 → 精英 → 王牌
      const itemId = [990103, 990104, 990105].find((id) => Number(byType[gourmetName(id)] || 0) > 0);
      if (!itemId) return '没有可用的大胃王';
      const rows = menuRows(store.find(accountId));
      if (!rows.length) return '菜单为空，跳过本轮';
      if (rows.some((r) => r.count <= 0)) return '备菜不足，跳过本轮';
      await manager.useBigEater(itemId, 1, accountId);
      return `已使用 1 个${gourmetName(itemId)}`;
    }
    case 'autoHireStaff': {
      const view = manager.staffView(accountId);
      if (!view) return '员工数据未就绪';
      const cap = view.capacity || {};
      const room = (view.room || []).filter((s) => !s.expired);
      const chef = room.filter((s) => s.job === 1).length;
      const waiter = room.filter((s) => s.job === 2).length;
      const wantChef = Math.min(Number(strategy.minChef) || 0, Number(cap.chef) || 0);
      const wantWaiter = Math.min(Number(strategy.minWaiter) || 0, Number(cap.waiter) || 0);
      const wantTotal = Math.min(
        Math.max(Number(strategy.minStaff) || 0, wantChef + wantWaiter),
        Number(cap.total) || 0,
      );
      if (room.length >= wantTotal && chef >= wantChef && waiter >= wantWaiter) return '岗位已达标，无需雇佣';

      const market = (view.market || []).filter((m) => m.canHire).sort((a, b) => b.level - a.level);
      if (!market.length) return '人才市场没有可雇佣的好友';

      // 先补厨师、再补服务员，总数仍不足时补缺口更大的那一边
      const plan = [];
      for (let i = chef; i < wantChef; i += 1) plan.push(1);
      for (let i = waiter; i < wantWaiter; i += 1) plan.push(2);
      while (room.length + plan.length < wantTotal) {
        const c = chef + plan.filter((j) => j === 1).length;
        const w = waiter + plan.filter((j) => j === 2).length;
        plan.push(c <= w ? 1 : 2);
      }

      // 人才市场回包不带雇佣价格，只能用「金币是否高于最低金币」做粗粒度闸门，
      // 无法保证消费后一定不低于阈值。要精确控制得先抓包确认雇佣价格字段。
      const record = store.find(accountId);
      const gold = Number(record && record.gold) || 0;
      if (gold <= Number(strategy.minGold) || 0) return `金币 ${gold} 不高于最低金币 ${strategy.minGold}，跳过雇佣`;

      let hired = 0;
      for (let i = 0; i < plan.length && i < market.length; i += 1) {
        try {
          await manager.hireStaff(market[i].uid, plan[i], accountId);
          hired += 1;
        } catch (err) {
          if (!strategy.skipAbnormalFriend) return `雇佣${market[i].name}失败：${err.message}`;
        }
      }
      return hired ? `已雇佣 ${hired} 名员工` : '本轮没有雇佣成功';
    }
    case 'autoBalanceJob': {
      const view = manager.staffView(accountId);
      if (!view) return '员工数据未就绪';
      const cap = view.capacity || {};
      const room = (view.room || []).filter((s) => !s.expired);
      if (!room.length) return '雇员室没有员工';
      const wantChef = Math.min(Number(strategy.minChef) || 0, Number(cap.chef) || 0);
      const wantWaiter = Math.min(Number(strategy.minWaiter) || 0, Number(cap.waiter) || 0);
      let c = room.filter((s) => s.job === 1).length;
      let w = room.filter((s) => s.job === 2).length;
      if (c <= wantChef && w <= wantWaiter) return '岗位已平衡，无需调整';

      // 只动多出来的那部分：厨师超编且服务员不足就调过去，反之亦然
      const toWaiter = [];
      const toChef = [];
      for (const s of room) {
        if (s.job === 1 && c > wantChef && w < wantWaiter) { toWaiter.push(String(s.id)); c -= 1; w += 1; }
      }
      for (const s of room) {
        if (s.job === 2 && w > wantWaiter && c < wantChef) { toChef.push(String(s.id)); w -= 1; c += 1; }
      }
      let moved = 0;
      if (toWaiter.length) { await manager.changeStaffJob(toWaiter, 2, accountId); moved += toWaiter.length; }
      if (toChef.length) { await manager.changeStaffJob(toChef, 1, accountId); moved += toChef.length; }
      return moved ? `已调整 ${moved} 名员工岗位` : '没有可调整的员工';
    }
    case 'autoPetDeploy': {
      const view = manager.petView(accountId);
      if (!view) return '宠物数据未就绪';
      const remain = Number((view.food || {}).remainMs) || 0;
      if (view.active) {
        if (!strategy.petRecallOnEmpty) return '宠物已在守护中';
        if (remain > 0) return '宠物食物未吃空，保持守护';
        await manager.petRecall(accountId);
        return '宠物食物已吃空，已召回';
      }
      const available = (view.available || []).slice().sort((a, b) => Number(b.id) - Number(a.id));
      if (!available.length) return '没有可部署的宠物';
      const want = Number(strategy.deployPetId) || 0;
      const pick = want ? available.find((p) => Number(p.id) === want) : available[0];
      if (!pick) return `没有编号为 ${want} 的可用宠物`;
      await manager.petDeploy(Number(pick.id), accountId);
      return `已部署宠物${pick.name || pick.id}`;
    }
    case 'autoShopRead': {
      await manager.refreshShop(accountId);
      const view = manager.shopView(accountId);
      const n = ((view && view.items) || []).length;
      return `商城目录已刷新，共 ${n} 件商品`;
    }
    case 'autoShopBuy': {
      const ids = strategy.shopBuyIds;
      if (!ids.length) return '未配置自动购买商品 ID，跳过';
      const view = manager.shopView(accountId);
      const items = (view && view.items) || [];
      const targets = items.filter((g) => ids.includes(Number(g.shopId)));
      if (!targets.length) return `商城里没有已配置的商品（${ids.join(',')}）`;
      let bought = 0;
      for (const g of targets) {
        const limit = Number(g.limitNum) || 0;
        const done = Number(g.bought) || 0;
        const left = g.left != null ? Number(g.left) : (limit > 0 ? Math.max(0, limit - done) : 1);
        if (left <= 0) continue;
        try {
          await manager.buy(g.shopId, 1, accountId);
          bought += 1;
        } catch (err) {
          manager.pushLog('warn', `[商城购买]商品 ${g.shopId} 失败：${err.message}`, 'automation');
        }
      }
      return bought ? `已购买 ${bought} 件配置商品` : '已配置的商品都已达限购';
    }
    case 'autoUseItem': {
      const ids = strategy.useItemIds;
      if (!ids.length) return '未配置自动使用道具 ID，跳过';
      const record = store.find(accountId);
      const owned = (record && record.items) || {};
      const usable = ids.filter((id) => Number(owned[id] || 0) > 0);
      if (!usable.length) return '已配置的道具当前都没有库存';
      await manager.useItem(usable[0], 1, accountId);
      return `已使用 1 个道具 ${usable[0]}`;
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
        // 每次检测都写一条运行日志：成功 / 条件跳过 / 警告，便于对照参考站的日志密度
        manager.pushLog(logLevelOf(result), `[${moduleOf(task.key)}]${task.label}：${result}`, 'automation');
      } catch (err) {
        const text = `失败：${err.message}`;
        setRuntime(record.id, task.key, { lastResult: text });
        manager.pushLog('warn', `[${moduleOf(task.key)}]${task.label}${text}`, 'automation');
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
  STRATEGY_FIELDS,
  fmtMinutes,
  settingsOf,
  strategyOf,
  updateSetting,
  updateStrategy,
  runtimeOf,
  runTask,
  start,
  tick,
  forget,
};
