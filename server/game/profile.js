// 个人页视图：餐厅升级 / 餐厅升星 / 任务总览
// 数据源：进游戏回包（uid / level / exp / star / decorValue / decorLevel / gold）
//        + 配置表（ResLevel / ResRestDecorLevel / ResRestStar / ResTask）
//        + 回包推送（CSTaskDef.res 任务定义、CSTaskList.res / SCTaskChanged.ntf 任务状态）
'use strict';

const gameConfig = require('./config');
const { gourmetName, isGourmet } = require('./gourmet');

const levelRows = require('./data/ResLevel.json');
const decorRows = require('./data/ResRestDecorLevel.json');
const starRows = require('./data/ResRestStar.json');
const taskRows = require('./data/ResTask.json');
const itemRows = require('./data/ResItem.json');
const dishRows = require('./data/ResDish.json');

const levelByLevel = new Map(levelRows.map((r) => [Number(r.level), r]));
const itemById = new Map(itemRows.map((r) => [Number(r.item_id), r]));
const taskById = new Map(taskRows.map((r) => [Number(r.task_id), r]));
const dishById = new Map(dishRows.map((r) => [Number(r.dish_id), r]));

// 客户端 TaskModel.taskTypeFromGroup：1 每日 / 2 成长 / 3 邀请 / 4 分享 / 5 进群 / 6 频道
const TASK_TYPE = { 1: 'daily', 2: 'growth', 3: 'invite', 4: 'share', 5: 'deploy', 6: 'channel' };
// 客户端 TaskOverlay 映射：state 2=completed(可领取) 3=claimed(已领取) 其余 in_progress
const STATE_TEXT = { 1: 'in_progress', 2: 'completed', 3: 'claimed' };

const REWARD_NAME = { '1/1': '金币', '1/2': '点券', '1/3': '点券', '3/0': '经验' };
const REWARD_ICON = {
  '1/1': '/dex/currency-1-coin.png',   // 金币
  '1/3': '/dex/currency-3-v2.png',     // 点券
  '1/2': '/dex/currency-3-v2.png',     // 点券
  '3/0': '/dex/exp.png',               // 经验
};

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function rewardMeta(w) {
  const kind = num(w && w.kind);
  const asset = num(w && w.asset_id);
  const count = num(w && w.count);
  const key = `${kind}/${asset}`;
  let name = REWARD_NAME[key];
  let icon = REWARD_ICON[key] || null;
  if (!name && kind === 2) {
    name = gourmetName(asset) || (itemById.get(asset) || {}).name || `道具 ${asset}`;
    // 大胃王等道具：贴 /item/<id>.png 图标（与商城一致）
    if (isGourmet(asset)) icon = `/item/${asset}.png`;
  }
  return {
    kind, asset, count,
    name: name || `奖励 ${key}`,
    icon,
  };
}

/** Buffer 参数展开：扩建次数提升的 {before}→{after} 等 */
function bufferParams(e) {
  const out = [];
  for (const p of (e && e.params) || []) {
    const data = p && p.data;
    if (Array.isArray(data)) {
      for (const b of data) out.push(Number(b));
    } else if (Buffer.isBuffer(data)) {
      for (const b of data) out.push(Number(b));
    }
  }
  return out;
}

/** 下一级解锁内容：ResLevel effects（扩建/大胃王饭量/新菜谱，含菜名与售价） */
function unlocksOf(level) {
  const row = levelByLevel.get(level);
  if (!row) return [];
  const out = [];
  for (const e of (row.effects || [])) {
    if (e.type === 'dish') {
      const ids = (e.ids || []).map(Number);
      const dishes = ids
        .map((id) => dishById.get(id))
        .filter(Boolean)
        .map((d) => ({
          dishId: Number(d.dish_id),
          name: d.display_name || `菜 ${d.dish_id}`,
          level: Number(d.required_restaurant_level),
          cost: Number(d.stock_cost) || 0,      // 成本（备菜）
          price: Number(d.sell_price) || 0,     // 售价
          exp: Number(d.exp_reward) || 0,       // 经验
          cuisine: d.cuisine || '',
          icon: d.icon_path ? `/caipu/${d.dish_id}.png` : null,
        }));
      out.push({ kind: 'dish', text: '解锁新菜谱', tip: `${dishes.length} 道新菜`, dishes });
    } else if (e.text) {
      const params = bufferParams(e);
      let tip = e.tip_text || '';
      // 用 params 填充 {before} / {after} 等占位
      if (params.length) {
        tip = tip.replace(/\{before\}/g, String(params[0] ?? ''))
          .replace(/\{after\}/g, String(params[1] ?? ''));
      }
      const kind = /扩建/.test(e.text) ? 'expand'
        : /大胃王|饭量/.test(e.text) ? 'foodie' : 'effect';
      out.push({ kind, text: e.text, tip, params });
    }
  }
  return out.slice(0, 8);
}

/** 任务状态 + 定义 + 配置奖励 → 面板行 */
function buildTasks(record) {
  const defs = Array.isArray(record && record.taskDefs) ? record.taskDefs : [];
  const states = Array.isArray(record && record.taskStates) ? record.taskStates : [];
  const defById = new Map(defs.map((d) => [Number(d.taskId), d]));

  const rows = states.map((s) => {
    const id = Number(s.taskId);
    const def = defById.get(id) || {};
    const cfg = taskById.get(id) || {};
    return {
      taskId: id,
      name: def.name || cfg.name || `任务 ${id}`,
      desc: def.desc || cfg.desc || '',
      group: num(def.group, num(cfg.group)),
      type: TASK_TYPE[num(def.group, num(cfg.group))] || 'other',
      target: num(def.target, num(cfg.target)),
      progress: num(s.progress),
      state: num(s.state),
      status: STATE_TEXT[num(s.state)] || 'in_progress',
      claimable: num(s.state) === 2,
      claimed: num(s.state) === 3,
      sort: num(def.sort, num(cfg.sort)),
      rewards: (cfg.rewards || []).map(rewardMeta),
    };
  });

  const byPriority = (a, b) => (Number(b.claimable) - Number(a.claimable))
    || (Number(a.claimed) - Number(b.claimed)) || (a.sort - b.sort) || (a.taskId - b.taskId);

  // 成长任务只列还没做的（未领取）；每日任务列当天全部，包含已完成的
  const growth = rows.filter((r) => r.type === 'growth' && !r.claimed).sort(byPriority);
  const daily = rows.filter((r) => r.type === 'daily').sort(byPriority);
  // 分享奖励（group 4）：单独一张卡片，不在成长/每日列表里
  const share = rows.find((r) => r.type === 'share');
  return {
    shareTask: share ? {
      taskId: share.taskId, name: share.name, desc: share.desc,
      status: share.status, claimable: share.claimable, claimed: share.claimed,
      progress: share.progress, target: share.target,
      rewards: share.rewards,
    } : null,
    daily,
    growth,
    dailyClaimable: daily.filter((t) => t.claimable).length,
    growthClaimable: growth.filter((t) => t.claimable).length,
    claimedCount: rows.filter((r) => r.claimed).length,
    totalStates: rows.length,
    defsCount: defs.length,
    statesAt: (record && record.taskStatesAt) || null,
  };
}

/**
 * 个人页视图
 * @param {object} record 账号运行时数据
 */
function buildProfileView(record) {
  const r = record || {};
  const level = num(r.level, 1);
  const exp = num(r.exp);
  const gold = num(r.gold);
  const star = num(r.star);
  const decorLevel = num(r.decorLevel);
  const decorValue = num(r.decorValue);

  // 经验条门槛 = ResLevel[level+1].required_experience（客户端 expBarNeedForLevel）
  const nextRow = levelByLevel.get(level + 1) || null;
  const curRow = levelByLevel.get(level) || {};
  const expNeed = nextRow ? num(nextRow.required_experience) : num(curRow.required_experience);
  const expPercent = expNeed > 0 ? Math.round(Math.min(1, exp / expNeed) * 1000) / 10 : 0;
  const upgradeCoin = num(curRow.upgrade_cost_coin);
  const upgradeDecorNeed = num(curRow.required_decor_level);
  const expOk = expNeed > 0 && exp >= expNeed;
  const decorOk = upgradeDecorNeed <= 0 || decorLevel >= upgradeDecorNeed;
  const coinOk = upgradeCoin <= 0 || gold >= upgradeCoin;
  const upgradeBlockers = [];
  if (!expOk) upgradeBlockers.push(`经验还差 ${Math.max(0, expNeed - exp)}`);
  if (!decorOk) upgradeBlockers.push(`装修需 Lv.${upgradeDecorNeed}`);
  if (!coinOk) upgradeBlockers.push(`金币还差 ${upgradeCoin - gold}`);

  // 装修进度条（客户端 progressFill01：当前装修值 / 下一级阈值）
  const decor = gameConfig.decorProgress(decorLevel, decorValue)
    || { value: decorValue, next: null, percent: 100 };

  // 升星：ResRestStar 下一星级
  const nextStar = starRows.find((x) => num(x.star) === star + 1) || null;
  const starConditions = nextStar ? [
    { label: '餐厅等级', current: level, need: num(nextStar.required_rest_level), ok: level >= num(nextStar.required_rest_level) },
    { label: '装修等级', current: decorLevel, need: num(nextStar.required_decor_level), ok: decorLevel >= num(nextStar.required_decor_level) },
    { label: '升级金币', current: gold, need: num(nextStar.upgrade_cost_coin), ok: gold >= num(nextStar.upgrade_cost_coin) },
  ] : [];
  const starEffects = (nextStar && nextStar.effects ? nextStar.effects : [])
    .map((e) => e.text).filter(Boolean);

  const tasks = buildTasks(r);
  return {
    accountId: r.id || null,
    uid: r.uid || '',
    name: r.playerName || '',
    online: r.status === 'online',

    level, exp, expNeed, expPercent,
    expFull: expOk,
    upgradeCoin, upgradeDecorNeed, upgradeBlockers,
    canUpgrade: Boolean(nextRow) && expOk && decorOk && coinOk,
    maxLevel: !nextRow,
    unlocks: unlocksOf(level + 1),
    nextLevel: nextRow ? level + 1 : null,

    star,
    nextStar: nextStar ? num(nextStar.star) : null,
    decorLevel, decorValue,
    decorNext: decor.next,
    decorPercent: Math.round(num(decor.percent) * 10) / 10,
    maxDecor: decor.next == null,
    starConditions, starEffects,
    canUpgradeStar: Boolean(nextStar) && starConditions.every((c) => c.ok),
    maxStar: !nextStar,

    ...tasks,
  };
}

module.exports = { buildProfileView, buildTasks, rewardMeta, unlocksOf, TASK_TYPE };
