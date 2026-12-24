// 活动视图：把游戏回包（activities / activityInvitees）与配置表 ResActivity / ResActivityStage / ResActivityPuzzle 合并成前端可直接渲染的结构
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const activityDefs = require('./data/ResActivity.json');
const stageDefs = require('./data/ResActivityStage.json');
const puzzleDefs = require('./data/ResActivityPuzzle.json');
const items = require('./data/ResItem.json');
const taskDefs = require('./data/ResTask.json');

const itemMap = new Map(items.map((i) => [Number(i.item_id), i]));
const CURRENCY_NAME = { 1: '金币', 2: '钻石', 3: '点券' };
// 点券图标沿用图鉴页已抠好的透明图
const CURRENCY_ICON = { 3: '/dex/currency-3-v2.png' };
// 最新配置表补充的道具（server/game/data/ResItem.json 是旧表，缺这两条）
const ITEM_NAME = { 1110002: '街道·姜饼大街', 1110003: '环境·冬日松语' };
// 邀请小橘猫奖励里的「小橘猫」道具（use_type=3，领取后自动解锁宠物 pet_id=3）
const PET_ITEM = { 6003: { name: '小橘猫', icon: '/pet/icon.png' } };
const ITEM_DESC = {
  1110002: '含【街道·姜饼大街】，可在【装修模式】-【街景】中使用',
  1110003: '含【环境·冬日松语】，可在【装修模式】-【环境】中使用',
};
const ITEM_ICON_DIR = path.join(__dirname, '..', '..', 'picture', 'item');

/** 档位奖励 {kind, asset_id/assetId, count} → 带名称与图标 */
function rewardMeta(r) {
  const kind = Number(r && r.kind) || 0;
  const assetId = Number(r && (r.asset_id != null ? r.asset_id : r.assetId)) || 0;
  const count = Number(r && r.count) || 0;
  if (kind === 1) {
    return {
      kind,
      assetId,
      count,
      name: CURRENCY_NAME[assetId] || `货币 ${assetId}`,
      desc: '',
      icon: CURRENCY_ICON[assetId] || null,
    };
  }
  const hit = itemMap.get(assetId);
  const iconFile = path.join(ITEM_ICON_DIR, `${assetId}.png`);
  const pet = PET_ITEM[assetId];
  return {
    kind,
    assetId,
    count,
    name: (hit && hit.name) || (pet && pet.name) || ITEM_NAME[assetId] || `道具 ${assetId}`,
    desc: (hit && hit.desc) || (pet && '领取后自动解锁小橘猫保安') || ITEM_DESC[assetId] || '',
    icon: pet && pet.icon ? pet.icon : (kind === 2 && fs.existsSync(iconFile) ? `/item/${assetId}.png` : null),
  };
}

function activityConfig(activityId) {
  const row = (activityDefs || []).find((a) => Number(a.activity_id) === Number(activityId));
  if (!row) return null;
  return {
    activityId: Number(row.activity_id),
    templateType: Number(row.template_type) || 0,
    enabled: Boolean(row.enabled),
    sort: Number(row.hud_sort) || 0,
    startTime: row.start_time && row.start_time.seconds != null ? Number(row.start_time.seconds) : null,
    endTime: row.end_time && row.end_time.seconds != null ? Number(row.end_time.seconds) : null,
    unlockFeatureId: Number(row.unlock_feature_id) || 0,
    shareCardId: Number(row.share_card_id) || 0,
    mainImage: row.main_image || '',
    titleTextKey: row.title_text_key || '',
    ruleTextKey: row.rule_text_key || '',
  };
}

function normalizeInvitees(cache) {
  const list = Array.isArray(cache && cache.invitees) ? cache.invitees : [];
  return {
    at: (cache && cache.at) || null,
    list: list.map((i) => {
      const synced = Number(i.profileSynced) === 1;
      return {
        nickname: synced ? String(i.nickname || '') : String(i.nickname || '新朋友'),
        avatar: synced ? String(i.avatar || '') : '',
        profileSynced: Number(i.profileSynced) || 0,
        synced,
      };
    }),
  };
}

/** 单个活动（STActivityView + 配置）→ 页面视图 */
function buildActivity(state, inviteCache) {
  const id = Number(state && state.activityId) || 0;
  const config = activityConfig(id);
  const puzzleCfg = (puzzleDefs || []).find((p) => Number(p.activity_id) === id) || null;

  const progress = Number(state && state.progress) || 0;
  const inviteeCount = Number(state && state.inviteeCount) || 0;
  const seenProgress = Number(state && state.seenProgress) || 0;
  const maxTarget = Number(state && state.maxTarget) || 0;
  const puzzlePieces = Number(state && state.puzzlePieces) || 0;
  const pieceCount = Number(state && state.puzzlePieceCount) || Number(puzzleCfg && puzzleCfg.piece_count) || 4;
  const litPieces = Math.max(0, Math.min(pieceCount, puzzlePieces || 0));

  const stateStages = new Map(((state && state.stages) || []).map((s) => [Number(s.stageId), s]));
  const rows = (stageDefs || [])
    .filter((s) => Number(s.activity_id) === id)
    .sort((a, b) => Number(a.stage_id) - Number(b.stage_id))
    .map((cfg) => {
      const stageId = Number(cfg.stage_id) || 0;
      const target = Number(cfg.target) || 0;
      const st = stateStages.get(stageId) || {};
      const claimCount = Number(st.claimCount) || 0;
      const status = st.claimable ? 'claimable' : (claimCount > 0 ? 'claimed' : 'progress');
      const current = target > 0 ? Math.min(progress, target) : progress;
      return {
        stageId,
        target,
        current,
        progressText: target > 0 ? `(${current}/${target})` : '',
        title: target > 0 ? `成功邀请 ${target} 个好友` : `第 ${stageId} 档奖励`,
        status,
        claimCount,
        claimLimit: Number(cfg.claim_limit) || 0,
        rewards: (cfg.rewards || []).map(rewardMeta),
      };
    });

  return {
    activityId: id,
    templateType: config ? config.templateType : 0,
    config,
    summary: {
      unlocked: Boolean(state && state.unlocked),
      progress,
      inviteeCount,
      maxTarget,
      seenProgress,
      giftReceived: Boolean(state && state.giftReceived),
      pendingWelcomePopup: Boolean(state && state.pendingWelcomePopup),
      firstPieceSource: Number(state && state.firstPieceSource) || 0,
      shareSig: String((state && state.shareSig) || ''),
    },
    puzzle: {
      pieces: puzzlePieces,
      pieceCount,
      seenPieces: seenProgress,
      litPieces,
      targets: puzzleCfg && Array.isArray(puzzleCfg.piece_targets) ? puzzleCfg.piece_targets.map(Number) : [],
      seedFirstPiece: Boolean(puzzleCfg && puzzleCfg.seed_first_piece),
    },
    stages: rows,
    claimedCount: rows.filter((r) => r.status === 'claimed').length,
    claimableCount: rows.filter((r) => r.status === 'claimable').length,
    invitees: normalizeInvitees(inviteCache),
  };
}

/** 运行时记录 → 活动页视图 */
function buildActivityView(record) {
  const states = Array.isArray(record && record.activities) ? record.activities : [];
  const cache = (record && record.activityInvitees) || {};
  const activities = states
    .map((s) => buildActivity(s, cache[String(s && s.activityId)] || null))
    .sort((a, b) => (Number(a.config && a.config.sort) || 0) - (Number(b.config && b.config.sort) || 0) || a.activityId - b.activityId);
  return {
    activities,
    activitiesAt: (record && record.activitiesAt) || null,
    pendingWelcomes: Array.isArray(record && record.pendingWelcomes) ? record.pendingWelcomes : [],
  };
}

/**
 * 「邀请好友领小橘猫保安」：不是独立活动协议，而是复用任务系统的 group=3 邀请任务。
 * 客户端 InviteTaskBridge 的 getInviteTiers = getAllActiveTasks 过滤 taskIsInvite(group===3)，
 * inviteSuccessCount = 这些任务里最大的 progress，claimInviteReward 走 claimTaskReward(=CSTaskClaim)。
 * 档位定义取 ResTask 表 group=3 的 10 条（task_id 11~20），进度/状态取 taskStates（STTaskState）。
 * STTaskState.state：1=进行中 2=completed(可领取) 3=claimed(已领取)。
 */
function buildInviteCatView(record) {
  const rows = (taskDefs || [])
    .filter((t) => Number(t.group) === 3)
    .sort((a, b) => Number(a.sort) - Number(b.sort) || Number(a.task_id) - Number(b.task_id));
  if (!rows.length) return null;

  const states = new Map(((record && record.taskStates) || []).map((s) => [Number(s.taskId), s]));
  const defsByName = new Map(((record && record.taskDefs) || []).map((d) => [Number(d.taskId), d]));

  const tiers = rows.map((cfg) => {
    const taskId = Number(cfg.task_id) || 0;
    const target = Number(cfg.target) || 0;
    const st = states.get(taskId) || {};
    const progress = Number(st.progress) || 0;
    const state = Number(st.state) || 0;
    // 2=可领取 3=已领取，其余为进行中
    const status = state === 3 ? 'claimed' : (state === 2 ? 'claimable' : 'progress');
    const def = defsByName.get(taskId) || {};
    // 客户端档位主文案是 desc（「累计邀请 N 位好友」），任务名（邀请有礼N/小橘猫保安）作副标题
    const label = String(def.desc || cfg.desc || `累计邀请 ${target} 位好友`);
    const name = String(def.name || cfg.name || '');
    return {
      taskId,
      target,
      progress,
      status,
      title: label,
      name,
      rewards: (cfg.rewards || []).map(rewardMeta),
    };
  });

  const invited = tiers.reduce((max, t) => Math.max(max, Number(t.progress) || 0), 0);
  const claimedCount = tiers.filter((t) => t.status === 'claimed').length;
  const claimableCount = tiers.filter((t) => t.status === 'claimable').length;
  const maxTarget = tiers.reduce((max, t) => Math.max(max, Number(t.target) || 0), 0);

  return {
    kind: 'invite-cat',
    title: '邀请好友领小橘猫保安',
    subtitle: '邀好友 得猫咪',
    invited,
    maxTarget,
    claimableCount,
    claimedCount,
    tiers,
    syncedAt: (record && record.taskStatesAt) || null,
  };
}

module.exports = { buildActivityView, buildActivity, buildInviteCatView, rewardMeta, activityConfig };
