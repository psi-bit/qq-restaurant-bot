// 游戏配置表（餐厅等级 / 装修等级）
// 数据由客户端配置包解出（AES-256-CBC + databin），落在 data/ 下，随包提交，运行时只读。
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, 'data');

function loadRows(name) {
  try {
    const raw = fs.readFileSync(path.join(DATA_DIR, `${name}.json`), 'utf8');
    const rows = JSON.parse(raw);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

const restaurantRows = loadRows('ResLevel');
const decorRows = loadRows('ResRestDecorLevel');

const restaurantByLevel = new Map(restaurantRows.map((r) => [Number(r.level), r]));
const decorByLevel = new Map(decorRows.map((r) => [Number(r.level), r]));

/** 餐厅等级 → 该级升满所需经验（经验达到即可升级） */
function restaurantExp(level) {
  const row = restaurantByLevel.get(Number(level));
  const value = row ? Number(row.required_experience) : NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** 餐厅等级 → 升级消耗金币 */
function restaurantUpgradeCoin(level) {
  const row = restaurantByLevel.get(Number(level));
  const value = row ? Number(row.upgrade_cost_coin) : NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** 装修等级 → 达到该级所需装修值（阈值） */
function decorThreshold(level) {
  const row = decorByLevel.get(Number(level));
  const value = row ? Number(row.required_decoration_value) : NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** 按装修值反推装修等级（与游戏内一致：阈值不超过装修值的最高等级） */
function decorLevelOf(value) {
  const v = Number(value);
  if (!Number.isFinite(v) || v < 0) return null;
  let level = 0;
  for (const [lv, row] of decorByLevel) {
    const need = Number(row.required_decoration_value);
    if (Number.isFinite(need) && need <= v && lv > level) level = lv;
  }
  return level;
}

/**
 * 装修进度（与客户端同一算法：拿「下一级阈值」做分母）
 * fill = min(value, next) / next
 */
function decorProgress(level, value) {
  const lv = Number(level);
  const v = Number(value);
  if (!Number.isFinite(lv) || !Number.isFinite(v)) return null;
  const next = decorThreshold(lv + 1);
  if (!next) return { level: lv, value: v, next: null, percent: 100 };
  const capped = Math.max(0, Math.min(next, v));
  return { level: lv, value: v, next, percent: (capped / next) * 100 };
}

module.exports = {
  restaurantRows,
  decorRows,
  restaurantExp,
  restaurantUpgradeCoin,
  decorThreshold,
  decorLevelOf,
  decorProgress,
};
