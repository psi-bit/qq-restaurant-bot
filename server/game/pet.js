// 宠物视图：宠物详情（图标/技能/猫粮进度）+ 守护记录，数据来自服务端回包
'use strict';

const pets = require('./data/ResPet.json');
const skills = require('./data/ResPetSkill.json');

/** 猫粮上限：客户端常量 PET_FOOD_CAP_MS = 24h */
const FOOD_CAP_MS = 86400000;

const petMap = new Map(pets.map((p) => [Number(p.pet_id), p]));
const skillMap = new Map(skills.map((s) => [Number(s.skill_id), s]));

/** ResPet.initial_skills 是 packed varint（Buffer 形式），取出技能 id */
function skillIdOf(pet) {
  if (!pet || !Array.isArray(pet.initial_skills)) return 0;
  const entry = pet.initial_skills[0];
  const buf = entry && entry.data ? Buffer.from(entry.data) : null;
  if (!buf || !buf.length) return 0;
  let v = 0;
  let shift = 0;
  for (const b of buf) {
    v += (b & 0x7f) * 2 ** shift;
    shift += 7;
    if (!(b & 0x80)) break;
  }
  return v;
}

/** 配置与回包里的概率都是万分之一（bp）：1000 → 10% */
function permilleText(v) {
  const n = Number(v) || 0;
  if (!n) return '0%';
  const pct = n / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/** 宠物 → 名字 / 图标 / 技能（技能概率以回包 guardRate 为准，回包没有才用配置） */
function petDetail(petId, guardRateFromReply) {
  const pet = petMap.get(Number(petId)) || null;
  if (!pet) return null;
  const skillId = skillIdOf(pet);
  const skill = skillMap.get(skillId) || null;
  const permille = Number(guardRateFromReply) > 0
    ? Number(guardRateFromReply)
    : Number(skill ? skill.param_1 : pet.guard_rate);
  const desc = skill
    ? String(skill.skill_desc || '').replace(/\{0\}/g, permilleText(permille))
    : '';
  return {
    id: Number(pet.pet_id),
    name: pet.name,
    icon: '/pet/icon.png',
    rarity: Number(pet.rarity) || 0,
    guardRate: permille,
    guardText: permilleText(permille),
    skill: skill ? { id: skillId, name: skill.skill_name, desc, icon: '/pet/skill.png' } : null,
  };
}

function daysAgo(atMs) {
  const n = Number(atMs) || 0;
  if (!n) return '—';
  const diff = Date.now() - n;
  if (diff < 0) return '刚刚';
  const days = Math.floor(diff / 86400000);
  if (days >= 1) return `${days}天前`;
  const hours = Math.floor(diff / 3600000);
  if (hours >= 1) return `${hours}小时前`;
  const mins = Math.max(1, Math.floor(diff / 60000));
  return `${mins}分钟前`;
}

function fmtTime(atMs) {
  const n = Number(atMs) || 0;
  if (!n) return '—';
  const d = new Date(n);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 宠物视图
 * @param {object} record 运行时数据（pet / petRecords / petTodayRecovered）
 */
function buildPetView(record) {
  const state = (record && record.pet) || {};
  const petId = Number(state.petId) || 0;
  const now = Date.now();
  const foodEndMs = Number(state.foodEndMs) || 0;
  const replyRemain = Number(state.foodRemainMs) || 0;
  const remainMs = replyRemain > 0
    ? Math.max(0, replyRemain - Math.max(0, now - (Number(state.stateAt) || now)))
    : Math.max(0, foodEndMs - now);
  const capMs = FOOD_CAP_MS;
  const percent = Math.max(0, Math.min(100, Math.round((remainMs / capMs) * 1000) / 10));

  const rawRecords = Array.isArray(record && record.petRecords) ? record.petRecords : [];
  const friendMap = new Map((Array.isArray(record && record.friends) ? record.friends : [])
    .map((f) => [String(f.uid), f.name]));
  const records = rawRecords.map((r) => ({
    seq: String(r.seq || ''),
    atMs: Number(r.atMs) || 0,
    time: fmtTime(r.atMs),
    daysAgo: daysAgo(r.atMs),
    visitorUid: String(r.visitorUid || '0'),
    visitorName: r.visitorName
      || friendMap.get(String(r.visitorUid))
      || (r.visitorUid ? `好友 ${String(r.visitorUid).slice(-4)}` : '未知访客'),
    visitorAvatar: r.visitorAvatar || '',
    visitorLevel: Number(r.visitorLevel) || 0,
    gold: Number(r.gold) || 0,
    success: Number(r.success) === 1,
    petName: r.petName || '',
  })).sort((a, b) => b.atMs - a.atMs);

  const todayRecovered = Number(record && record.petTodayRecovered) || 0;

  // 未启用守护时 pet 为空，但配置表里 enable=1 的宠物仍然可以启用
  const available = pets
    .filter((p) => Number(p.enable) === 1)
    .map((p) => petDetail(Number(p.pet_id), 0))
    .filter(Boolean);

  return {
    active: petId > 0,
    available,
    pet: petDetail(petId, state.guardRate),
    food: {
      remainMs,
      capMs,
      percent,
      endMs: foodEndMs,
      endText: fmtTime(foodEndMs),
      remainText: remainMs > 0 ? `${Math.floor(remainMs / 3600000)}小时${Math.floor((remainMs % 3600000) / 60000)}分` : '已吃空',
      capText: '24小时',
      low: percent < 20,
    },
    todayRecovered,
    records,
    recordAt: (record && record.petRecordsAt) || null,
    stateAt: (record && record.petAt) || null,
  };
}

module.exports = {
  buildPetView,
  petDetail,
  skillIdOf,
  FOOD_CAP_MS,
  permilleText,
};
