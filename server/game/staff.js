// 员工 / 人才市场视图：数据全部来自服务端回包，配置表只用来补名字与容量上限
'use strict';

const staffConfig = require('./data/ResRestStaffClient.json');
const friendStages = require('./data/ResSystemFriendStage.json');

const configById = new Map(staffConfig.map((s) => [Number(s.staff_id), s]));

const JOB_NAME = { 1: '厨师', 2: '服务员' };
const SOURCE_NAME = { 1: '系统员工', 2: '系统员工', 3: '好友' };

function jobName(job) {
  return JOB_NAME[Number(job)] || '未知岗位';
}

function sourceName(source) {
  return SOURCE_NAME[Number(source)] || '未知来源';
}

/** 系统员工模板名（小初/小福/呱呱…）；好友员工返回空 */
function templateName(staffId) {
  const hit = configById.get(Number(staffId));
  return hit ? hit.name : '';
}

/** 按餐厅等级算可雇佣人数上限（chef/waiter） */
function capacityOf(level) {
  const lv = Number(level) || 0;
  const rows = friendStages
    .filter((r) => Number(r.min_level) <= lv)
    .sort((a, b) => Number(a.min_level) - Number(b.min_level));
  const hit = rows[rows.length - 1];
  if (!hit) return { chef: 1, waiter: 1, stage: 1 };
  return {
    chef: Number(hit.chef_count) || 0,
    waiter: Number(hit.waiter_count) || 0,
    stage: Number(hit.stage) || 0,
  };
}

/** coinBp → 百分比；好友星级未雇佣时用 star×100 预估（与回包里已雇员工一致） */
function bpToPercent(bp) {
  return Math.round((Number(bp) || 0) / 100) / 1;
}

/**
 * 员工视图
 * @param {object} record 运行时数据（staff / friends / level / staffAt）
 */
function buildStaffView(record) {
  const level = Number(record && record.level) || 1;
  const staff = Array.isArray(record && record.staff) ? record.staff : [];
  const friends = Array.isArray(record && record.friends) ? record.friends : [];
  const friendMap = new Map(friends.map((f) => [String(f.uid), f]));
  const hiredUids = new Set(staff.map((s) => String(s.uid)).filter((u) => u && u !== '0'));

  const room = staff.map((s) => {
    const friend = s.uid && s.uid !== '0' ? friendMap.get(String(s.uid)) : null;
    const name = friend && friend.name
      ? friend.name
      : (templateName(s.staffId) || (s.uid && s.uid !== '0' ? `好友 ${String(s.uid).slice(-4)}` : `员工 ${String(s.id).slice(-4)}`));
    const remainMs = Number(s.expireMs) > 0 ? Math.max(0, Number(s.expireMs) - Date.now()) : 0;
    return {
      id: String(s.id),
      job: Number(s.job) || 0,
      jobName: jobName(s.job),
      source: Number(s.source) || 0,
      sourceName: sourceName(s.source),
      staffId: Number(s.staffId) || 0,
      uid: String(s.uid || '0'),
      name,
      avatar: (friend && friend.avatar) || '',
      level: friend ? Number(friend.level) || 0 : 0,
      star: Number(s.star) || 0,
      coinBp: Number(s.coinBp) || 0,
      coinPercent: bpToPercent(s.coinBp),
      price: Number(s.price) || 0,
      expireMs: Number(s.expireMs) || 0,
      hiredMs: Number(s.hiredMs) || 0,
      remainMs,
      remainHours: Math.round((remainMs / 3600000) * 10) / 10,
      expired: Number(s.expireMs) > 0 && Number(s.expireMs) <= Date.now(),
      terms: (s.terms || []).length,
    };
  }).sort((a, b) => Number(b.expireMs) - Number(a.expireMs));

  const now = Date.now();
  const market = friends
    .filter((f) => !hiredUids.has(String(f.uid)))
    .map((f) => ({
      uid: String(f.uid),
      name: f.name || `好友 ${String(f.uid).slice(-4)}`,
      avatar: f.avatar || '',
      level: Number(f.level) || 0,
      star: Number(f.star) || 0,
      coinBp: (Number(f.star) || 0) * 100,
      coinPercent: bpToPercent((Number(f.star) || 0) * 100),
      heat: Number(f.heat) || 0,
      // 与客户端一致：startHireTm > 0 且已过时间 = 现在可雇佣
      canHire: Number(f.startHireTm) > 0 ? now >= Number(f.startHireTm) : Boolean(f.canHire),
      exp: Number(f.exp) || 0,
      familyId: Number(f.familyId) || 0,
    }))
    .sort((a, b) => b.level - a.level);

  const chef = room.filter((s) => s.job === 1 && !s.expired).length;
  const waiter = room.filter((s) => s.job === 2 && !s.expired).length;
  const capacity = capacityOf(level);
  const nextExpire = room.reduce((min, s) => (min == null || s.expireMs < min ? s.expireMs : min), null);

  return {
    level,
    market,
    room,
    hiredUids: [...hiredUids],
    capacity: {
      ...capacity,
      chefUsed: chef,
      waiterUsed: waiter,
      total: capacity.chef + capacity.waiter,
      used: room.length,
    },
    hourlyWage: room.reduce((sum, s) => sum + s.price, 0),
    nextExpireMs: nextExpire,
    friendsAt: (record && record.friendsAt) || null,
    staffAt: (record && record.staffAt) || null,
    friendCount: friends.length,
    sources: {
      room: staff.length ? 'reply' : 'empty',
      market: friends.length ? 'reply' : 'empty',
    },
  };
}

module.exports = {
  buildStaffView,
  capacityOf,
  jobName,
  templateName,
  JOB_NAME,
};
