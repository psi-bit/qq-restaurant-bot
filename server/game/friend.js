// 好友 / 访问记录视图：数据来自好友批量推送与社交记录回包
'use strict';

const { familyName } = require('./dish');

/** SocialRecordType：1 蹭饭 2 偷师 3 揭发 4 被赶走 5 被雇佣 6 点赞 */
const RECORD_TYPE = {
  0: '未知',
  1: '蹭饭',
  2: '偷师',
  3: '揭发',
  4: '被赶走',
  5: '被雇佣',
  6: '点赞',
};

function fmtTime(atMs) {
  const n = Number(atMs) || 0;
  if (!n) return '—';
  const d = new Date(n);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function agoText(atMs) {
  const n = Number(atMs) || 0;
  if (!n) return '—';
  const diff = Date.now() - n;
  if (diff < 0) return '刚刚';
  const days = Math.floor(diff / 86400000);
  if (days >= 1) return `${days}天前`;
  const hours = Math.floor(diff / 3600000);
  if (hours >= 1) return `${hours}小时前`;
  return `${Math.max(1, Math.floor(diff / 60000))}分钟前`;
}

/** 把一条社交记录翻成一句人话（对应游戏里 record*Action 那套文案） */
function recordText(r) {
  const who = r.nickname || (r.uid ? `好友 ${String(r.uid).slice(-4)}` : '有人');
  const type = Number(r.type) || 0;
  switch (type) {
    case 1:
      if (r.petName) {
        return `${who} 来蹭饭，被「${r.petName}」拦住并追回 ${Number(r.coin) || 0} 金币`;
      }
      return `${who} 来蹭饭了${Number(r.coin) ? `，拿走 ${Number(r.coin)} 金币` : ''}`;
    case 2: return `${who} 来偷师了`;
    case 3: return `${who} 揭发了 ${r.targetNickname || '一位好友'}`;
    case 4: return `${who} 被赶走了`;
    case 5: return `${who} 被雇佣为员工`;
    case 6: return `${who} 给你的餐厅点了赞`;
    default: return `${who} 来串门了`;
  }
}

/**
 * 好友可操作状态：与客户端 friendInteractionAt 完全一致（game.js 里的实现）
 *   canMooch  = moochOpenMs > 0 && now >= moochOpenMs
 *   canExpose = startExposeMs > 0 && endExposeMs > startExposeMs && startExposeMs <= now < endExposeMs
 *   canSteal  = startStealMs > 0 && now >= startStealMs
 *   canHire   = startHireTm > 0 && now >= startHireTm
 */
function interactionAt(f, now = Date.now()) {
  const n = (v) => Number(v) || 0;
  const moochOpen = n(f && f.moochOpenMs);
  const exposeStart = n(f && f.startExposeMs);
  const exposeEnd = n(f && f.endExposeMs);
  const stealStart = n(f && f.startStealMs);
  const hireStart = n(f && f.startHireTm);
  return {
    canMooch: moochOpen > 0 && now >= moochOpen,
    canExpose: exposeStart > 0 && exposeEnd > exposeStart && now >= exposeStart && now < exposeEnd,
    canSteal: stealStart > 0 && now >= stealStart,
    canHire: hireStart > 0 && now >= hireStart,
    exposeEndMs: exposeEnd,
  };
}

function fmtLeft(ms) {
  const n = Number(ms) || 0;
  if (n <= 0) return '';
  const totalMin = Math.floor(n / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m}分`;
  return m > 0 ? `${h}小时${m}分` : `${h}小时`;
}

/**
 * 好友视图
 * @param {object} record 运行时数据（friends / socialRecords / friendsAt）
 */
function buildFriendView(record, now = Date.now()) {
  const friends = Array.isArray(record && record.friends) ? record.friends : [];
  const hiredUids = new Set((record && record.staff ? record.staff : [])
    .map((s) => String(s.uid || '0')).filter((u) => u && u !== '0'));

  const list = friends.map((f) => {
    const act = interactionAt(f, now);
    const opCount = (act.canSteal ? 1 : 0) + (act.canExpose ? 1 : 0);
    return {
      uid: String(f.uid),
      name: f.name || `好友 ${String(f.uid).slice(-4)}`,
      level: Number(f.level) || 0,
      star: Number(f.star) || 0,
      avatar: f.avatar || '',
      familyId: Number(f.familyId) || 0,
      familyName: f.familyId ? familyName(f.familyId) : '—',
      heat: Number(f.heat) || 0,
      hired: hiredUids.has(String(f.uid)),
      canSteal: act.canSteal,
      canExpose: act.canExpose,
      canMooch: act.canMooch,
      canHire: act.canHire,
      opCount,
      // 可操作状态档位：2 = 偷师+揭发都能，1 = 只能一项，0 = 都不可
      actionTier: opCount,
      exposeLeftText: act.canExpose ? fmtLeft(act.exposeEndMs - now) : '',
      exploit: act.canSteal && act.canExpose,
    };
  }).sort((a, b) => b.opCount - a.opCount || b.level - a.level);

  const records = (Array.isArray(record && record.socialRecords) ? record.socialRecords : [])
    .map((e) => {
      const r = e.record || e;
      const type = Number(r.type) || 0;
      return {
        type,
        typeText: RECORD_TYPE[type] || '记录',
        text: recordText({ ...r, type }),
        uid: String(r.uid || '0'),
        nickname: r.nickname || '',
        avatar: r.avatar || '',
        level: Number(e.level || r.level) || 0,
        timeMs: Number(r.timeMs) || 0,
        time: fmtTime(r.timeMs),
        ago: agoText(r.timeMs),
        coin: Number(r.coin) || 0,
        dishId: Number(r.dishId) || 0,
        targetNickname: r.targetNickname || '',
        petName: r.petName || '',
      };
    })
    .sort((a, b) => b.timeMs - a.timeMs);

  return {
    friends: list,
    records,
    friendCount: list.length,
    friendsAt: (record && record.friendsAt) || null,
    recordsAt: (record && record.socialRecordsAt) || null,
    hiredCount: list.filter((f) => f.hired).length,
    actionable: list.filter((f) => f.opCount > 0).length,
    bothCount: list.filter((f) => f.opCount === 2).length,
    now,
  };
}

module.exports = { buildFriendView, recordText, RECORD_TYPE, interactionAt };
