// 图鉴（菜谱收集）视图：分组、菜品解锁状态、图鉴分与档位奖励
// 数据：ResDexGroup / ResDexEntry / ResDexReward / ResDish 配置 + 玩家已学菜谱（回包 learnedDishes）
'use strict';

const groups = require('./data/ResDexGroup.json');
const entries = require('./data/ResDexEntry.json');
const rewards = require('./data/ResDexReward.json');
const dishes = require('./data/ResDish.json');
const items = require('./data/ResItem.json');
const { dexStageClaimed } = require('./session');

const dishMap = new Map(dishes.map((d) => [Number(d.dish_id), d]));
const itemMap = new Map(items.map((i) => [Number(i.item_id), i]));

const CURRENCY_NAME = { 1: '金币', 2: '钻石', 3: '点券' };
const CURRENCY_SHORT = { 1: '金', 2: '钻', 3: '券' };
// 从游戏截图抠出的透明奖励图标（白色圆角框与底纹已去除）
const REWARD_ICON = {
  '1/3': '/dex/currency-3-v2.png',
  '4/120003': '/dex/item-120003.png',
};
// ResItem 里查不到的道具名，按游戏内文案补
const ITEM_NAME = { 120003: '菜品金币加成+1%' };

/** 奖励条目 → 名称、真实图标（无图时用短字符兜底） */
function rewardMeta(w) {
  const kind = Number(w && w.kind) || 0;
  const asset = Number(w && w.asset_id) || 0;
  const count = Number(w && w.count) || 0;
  if (kind === 1) {
    return {
      kind, asset, count,
      name: CURRENCY_NAME[asset] || `货币${asset}`,
      short: CURRENCY_SHORT[asset] || '币',
      icon: REWARD_ICON[`${kind}/${asset}`] || null,
    };
  }
  const hit = itemMap.get(asset);
  return {
    kind, asset, count,
    name: (hit && hit.name) || ITEM_NAME[asset] || `道具${asset}`,
    short: '具',
    icon: REWARD_ICON[`${kind}/${asset}`] || null,
  };
}

function familyTiers(familyId) {
  return rewards
    .filter((r) => Number(r.family_id) === Number(familyId))
    .sort((a, b) => Number(a.need_points) - Number(b.need_points));
}

/**
 * 图鉴视图
 * @param {object} record 运行时数据（learnedDishes / level）
 */
function buildDexView(record) {
  const learned = new Set((Array.isArray(record && record.learnedDishes) ? record.learnedDishes : []).map(Number));
  const level = Number(record && record.level) || 1;
  // 已领取状态来自 SCDexChanged.ntf 的位图；没收到推送时一律不当成「可领取」
  const dexFamilies = new Map((Array.isArray(record && record.dexFamilies) ? record.dexFamilies : [])
    .map((f) => [Number(f.familyId), f]));

  const list = (Array.isArray(groups) ? groups : [])
    .slice()
    .sort((a, b) => Number(a.sort) - Number(b.sort))
    .map((g) => {
      const rows = entries
        .filter((e) => Number(e.group_id) === Number(g.group_id))
        .sort((a, b) => Number(a.sort) - Number(b.sort));

      const dishList = rows.map((e) => {
        const dishId = Number(e.target_id);
        const dish = dishMap.get(dishId) || {};
        return {
          dishId,
          name: dish.display_name || `菜品 ${dishId}`,
          requiredLevel: Number(dish.required_restaurant_level) || 1,
          points: Number(e.points) || 0,
          kind: dish.kind || '',
          familyId: Number(dish.family_id) || 0,
          sellPrice: Number(dish.sell_price) || 0,
          expReward: Number(dish.exp_reward) || 0,
          stockCost: Number(dish.stock_cost) || 0,
          cuisine: dish.cuisine || '',
          learned: learned.has(dishId),
          // 等级不够时卡片标灰并提示还差多少级
          reachable: level >= (Number(dish.required_restaurant_level) || 1),
          icon: `/caipu/${dishId}.png`,
        };
      });

      const unlocked = dishList.filter((d) => d.learned);
      const points = unlocked.reduce((sum, d) => sum + d.points, 0);
      const maxPoints = dishList.reduce((sum, d) => sum + d.points, 0);

      const fam = dexFamilies.get(Number(g.family_id)) || null;
      const claimedHex = fam ? (fam.claimedHex || '') : '';
      const dexKnown = Boolean(fam);
      const tiers = familyTiers(g.family_id).map((r) => {
        const need = Number(r.need_points) || 0;
        const stage = Number(r.stage) || 0;
        const reached = points >= need;
        const claimed = dexKnown && dexStageClaimed(claimedHex, stage);
        return {
          stage,
          need,
          reached,
          claimed,
          claimable: reached && !claimed && dexKnown,
          ratio: maxPoints > 0 ? Math.min(100, (need / maxPoints) * 100) : 0,
          rewards: (r.rewards || []).map(rewardMeta),
        };
      });
      const reachedTiers = tiers.filter((t) => t.reached);
      const next = tiers.find((t) => !t.reached) || null;

      return {
        id: Number(g.group_id),
        name: g.name,
        familyId: Number(g.family_id) || 0,
        total: dishList.length,
        unlocked: unlocked.length,
        points,
        maxPoints,
        percent: maxPoints > 0 ? Math.round((points / maxPoints) * 1000) / 10 : 0,
        maxStage: reachedTiers.length,
        totalStages: tiers.length,
        next,
        // 进度条填充：按「下一档」而不是满分算，视觉上更接近真实推进
        barPercent: next
          ? Math.round((points / next.need) * 1000) / 10
          : (maxPoints > 0 ? 100 : 0),
        nextGap: next ? Math.max(0, next.need - points) : 0,
        dexKnown,
        dexPoints: fam ? Number(fam.points) || 0 : null,
        claimedCount: tiers.filter((t) => t.claimed).length,
        claimableCount: tiers.filter((t) => t.claimable).length,
        tiers,
        dishes: dishList,
      };
    });

  const current = list[0] || null;
  return {
    accountId: record && record.id,
    level,
    learnedCount: learned.size,
    totalDishes: list.reduce((sum, g) => sum + g.total, 0),
    totalUnlocked: list.reduce((sum, g) => sum + g.unlocked, 0),
    totalPoints: list.reduce((sum, g) => sum + g.points, 0),
    claimableTotal: list.reduce((sum, g) => sum + g.claimableCount, 0),
    dexAt: (record && record.dexAt) || null,
    currentId: current ? current.id : 0,
    groups: list,
  };
}

module.exports = { buildDexView };
