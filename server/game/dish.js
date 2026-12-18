// 菜谱 / 菜系 / 槽位 / 收益计算（数据来自 tools/extract-game-config.js 导出的配置表）
'use strict';

const dishes = require('./data/ResDish.json');
const families = require('./data/ResDishFamily.json');
const slotDefs = require('./data/ResDishSlot.json');
const slotBonuses = require('./data/ResDishSlotBonus.json');
const levels = require('./data/ResLevel.json');

// 出餐速率校准（可选文件）；没有则退回配置推算
let rateConfig = null;
try { rateConfig = require('./dish-rate.json'); } catch { rateConfig = null; }

const dishMap = new Map(dishes.map((d) => [Number(d.dish_id), d]));
const familyMap = new Map(families.map((f) => [Number(f.family_id ?? f.id), f]));
const levelMap = new Map(levels.map((l) => [Number(l.level), l]));

function dishById(id) {
  return dishMap.get(Number(id)) || null;
}

/** 菜系名；未知返回 `菜系 N` */
function familyName(id) {
  const f = familyMap.get(Number(id));
  if (!f) return `菜系 ${id}`;
  return f.name || f.display_name || f.family_name || `菜系 ${id}`;
}

function levelRow(level) {
  return levelMap.get(Number(level)) || null;
}

/** 该等级解锁几个菜槽 */
function slotCount(level) {
  const row = levelRow(level);
  if (row && row.dish_slot_count) return Number(row.dish_slot_count);
  const unlocked = slotDefs.filter((s) => Number(s.unlock_level) <= Number(level || 1)).length;
  return unlocked || 1;
}

/** 每个槽的份数上限（补充食材一次补满到这个值） */
function shelfMax(level) {
  const row = levelRow(level);
  return row && row.shelf_portion_max ? Number(row.shelf_portion_max) : 5500;
}

/** 顾客到店间隔（ms），用于估算消耗速度 */
function spawnIntervalMs(level) {
  const row = levelRow(level);
  const v = row && Number(row.spawn_interval_ms);
  return v > 0 ? v : 4000;
}

/** 槽位数量加成（满槽才有），返回 bp；10000 = 100% */
function slotBonusBp(level, listedSlots) {
  const hit = slotBonuses
    .filter((b) => Number(b.listed_slots) <= listedSlots)
    .sort((a, b) => Number(b.listed_slots) - Number(a.listed_slots))[0];
  if (!hit) return { coinBp: 10000, expBp: 10000 };
  return { coinBp: Number(hit.coin_bp) || 10000, expBp: Number(hit.exp_bp) || 10000 };
}

/** 某菜系下已解锁（按餐厅等级）/ 未解锁的菜谱 */
function dishesOfFamily(familyId, restaurantLevel) {
  const lv = Number(restaurantLevel) || 0;
  const list = dishes
    .filter((d) => Number(d.family_id) === Number(familyId))
    .sort((a, b) => Number(a.sort_id) - Number(b.sort_id));
  return list.map((d) => ({
    dishId: Number(d.dish_id),
    name: d.display_name,
    level: Number(d.required_restaurant_level) || 0,
    unlocked: Number(d.required_restaurant_level) <= lv,
    sellPrice: Number(d.sell_price) || 0,
    expReward: Number(d.exp_reward) || 0,
    icon: d.icon_path || '',
  }));
}

/**
 * 从最近一次销售样本推算加成 bp。
 * 依据：经验几乎总等于菜谱基础值（加成 100%），金币高出基础售价的部分即金币加成。
 * samples: [{ coin, exp }]，在售菜的 sellPrice/expReward 用于配对。
 */
function estimateBonusBp(samples, selling) {
  if (!Array.isArray(samples) || !samples.length || !selling.length) return null;
  const ratios = [];
  const expRatios = [];
  for (const s of samples) {
    // 找最接近的菜（经验精确匹配优先，其次金币比例最接近 1）
    let best = null;
    for (const d of selling) {
      const expRatio = d.expReward ? s.exp / d.expReward : null;
      const coinRatio = d.sellPrice ? s.coin / d.sellPrice : null;
      if (!coinRatio) continue;
      let score = Math.abs(coinRatio - 1.3);
      if (expRatio != null) score += Math.abs(expRatio - 1) * 0.5;
      if (!best || score < best.score) best = { score, coinRatio, expRatio };
    }
    if (best) {
      ratios.push(best.coinRatio);
      if (best.expRatio != null) expRatios.push(best.expRatio);
    }
  }
  if (!ratios.length) return null;
  const median = (arr) => {
    const a = arr.slice().sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  return {
    coinBp: Math.round(median(ratios) * 10000),
    expBp: expRatios.length ? Math.round(median(expRatios) * 10000) : 10000,
    sampleCount: samples.length,
  };
}

/**
 * 从销售回包样本里量出稳定出餐速率（份/小时）。
 * 只看相邻两份的间隔中位数：<1.5s 是客户端补结算（离线一次性回放），
 * >60s 的空隙是「断货/离线」造成的空窗，都不参与计算。
 */
function measureSteadyRate(samples) {
  const ms = (samples || [])
    .map((x) => Number(x && x.readyMs))
    .filter((x) => Number.isFinite(x) && x > 0)
    .sort((a, b) => a - b);
  if (ms.length < 6) return null;

  const gaps = [];
  for (let i = 1; i < ms.length; i += 1) {
    const d = ms[i] - ms[i - 1];
    if (d >= 1500 && d <= 60000) gaps.push(d);
  }
  if (gaps.length < 5) return null;

  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  if (!median) return null;
  const perHour = Math.round(3600000 / median);
  if (!Number.isFinite(perHour) || perHour < 30 || perHour > 7200) return null;
  return perHour;
}

/**
 * 菜单视图：槽位明细 + 加成 + 每小时收益 + 剩余经营时间
 * @param {object} record 账号运行时数据（menu / salesSamples / level）
 */
function buildMenuView(record) {
  const level = Number(record && record.level) || 1;
  const menu = (record && record.menu) || [];
  const max = shelfMax(level);
  const slots = menu
    .slice()
    .sort((a, b) => Number(a.slotId) - Number(b.slotId))
    .map((s) => {
      const d = dishById(s.dishId);
      return {
        slotId: Number(s.slotId),
        dishId: Number(s.dishId) || 0,
        name: d ? d.display_name : '',
        icon: d ? d.icon_path : '',
        count: Number(s.count) || 0,
        max,
        sellPrice: d ? Number(d.sell_price) : 0,
        expReward: d ? Number(d.exp_reward) : 0,
        stockCost: d ? Number(d.stock_cost) || 0 : 0,
      };
    })
    .filter((s) => s.dishId > 0);

  const totalPortions = slots.reduce((sum, s) => sum + s.count, 0);
  const selling = slots.filter((s) => s.sellPrice > 0);

  const bonusMeasured = estimateBonusBp(record && record.salesSamples, selling);
  const bonus = bonusMeasured || { ...slotBonusBp(level, slots.length), sampleCount: 0 };

  // 消耗速度：回包实测 > 人工校准 > 配置顾客间隔
  let portionsPerHour = 0;
  let rateSource = 'config';

  const samples = (record && record.salesSamples) || [];
  const measured = measureSteadyRate(samples);
  const calibrated = rateConfig && Number(rateConfig.portionsPerHour) > 0
    ? Number(rateConfig.portionsPerHour) : null;

  if (measured) {
    portionsPerHour = measured;
    rateSource = 'measured';
  } else if (calibrated) {
    portionsPerHour = calibrated;
    rateSource = 'calibrated';
  } else {
    portionsPerHour = 3600000 / spawnIntervalMs(level);
  }

  // 按份数比例分摊到各槽（等价于按菜品在菜单里的占比）
  const avgCoin = totalPortions > 0
    ? slots.reduce((sum, s) => sum + s.sellPrice * s.count, 0) / totalPortions
    : (selling.length ? selling.reduce((a, s) => a + s.sellPrice, 0) / selling.length : 0);
  const avgExp = totalPortions > 0
    ? slots.reduce((sum, s) => sum + s.expReward * s.count, 0) / totalPortions
    : (selling.length ? selling.reduce((a, s) => a + s.expReward, 0) / selling.length : 0);

  const coinPerPortion = avgCoin * (bonus.coinBp / 10000);
  const expPerPortion = avgExp * (bonus.expBp / 10000);

  return {
    level,
    cuisine: { id: Number(record && record.mainFamilyId) || 0, name: familyName(record && record.mainFamilyId) },
    slots,
    // 槽位解锁表：未达等级的槽位必须显示为锁定，不能让用户以为可以上架
    slotDefs: slotDefs.map((s) => {
      const unlockLevel = Number(s.unlock_level) || 1;
      return { slotId: Number(s.slot_id), unlockLevel, unlocked: level >= unlockLevel };
    }),
    slotCount: slotCount(level),
    totalPortions,
    shelfMax: max,
    bonus: {
      coinBp: bonus.coinBp,
      expBp: bonus.expBp,
      coinPercent: Math.round((bonus.coinBp - 10000) / 100),
      expPercent: Math.round((bonus.expBp - 10000) / 100),
      sampleCount: bonus.sampleCount || 0,
    },
    hourly: {
      coin: Math.round(portionsPerHour * coinPerPortion),
      exp: Math.round(portionsPerHour * expPerPortion),
      portions: Math.round(portionsPerHour),
    },
    remainMs: portionsPerHour > 0 ? Math.round((totalPortions / portionsPerHour) * 3600000) : null,
    rateSource,
    // 数据来源声明：reply = 服务端回包算出，config = 配置表推算，local = 本地估算
    sources: {
      portions: (record && record.menuSource) === 'local' ? 'local' : 'reply',
      bonus: bonusMeasured ? 'reply' : 'config',
      rate: rateSource,
    },
    portionsAt: (record && record.menuAt) || null,
    dishes: dishesOfFamily(Number(record && record.mainFamilyId) || 0, level),
  };
}

module.exports = {
  dishById,
  familyName,
  levelRow,
  slotCount,
  shelfMax,
  spawnIntervalMs,
  slotBonusBp,
  dishesOfFamily,
  estimateBonusBp,
  measureSteadyRate,
  buildMenuView,
};
