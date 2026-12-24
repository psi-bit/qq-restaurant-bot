<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  PartyPopper, RefreshCw, CircleAlert, Users, Gift, Share2, History, Copy,
  Puzzle, Check, Trophy, Clock, Inbox, Sparkles, Cat, ChevronRight,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Modal from '../components/ui/Modal.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const loading = ref(false);
const busy = ref('');
const online = ref(false);
const activities = ref([]);
const activitiesAt = ref(null);
const inviterUid = ref('');
const inviteCat = ref(null);

// 活动切换：puzzle = 集拼图，cat = 邀请好友领小橘猫保安
const tab = ref('puzzle');

const inviteOpen = ref(false);
const inviteLoading = ref(false);
const shareOpen = ref(false);
const brokenIcons = ref({});
const brokenAvatars = ref({});

const act = computed(() => activities.value[0] || null);
const summary = computed(() => (act.value ? act.value.summary : {}));
const puzzle = computed(() => (act.value ? act.value.puzzle : { pieceCount: 4, litPieces: 0 }));
const stages = computed(() => (act.value ? act.value.stages : []));
const invitees = computed(() => (act.value && act.value.invitees ? act.value.invitees.list : []));
const inviteAt = computed(() => (act.value && act.value.invitees ? act.value.invitees.at : null));
const config = computed(() => (act.value && act.value.config) || {});
/** 四块拼图按游戏内点亮顺序：左上、右上、左下、右下；坐标与 512×465 整图对齐 */
const PIECES = [
  { key: 1, src: '/activity/puzzle-1.png', style: { left: '0%', top: '0%', width: '62.5%', height: '55.914%' } },
  { key: 2, src: '/activity/puzzle-2.png', style: { left: '46.094%', top: '0%', width: '53.906%', height: '66.237%' } },
  { key: 3, src: '/activity/puzzle-3.png', style: { left: '0%', top: '33.763%', width: '54.688%', height: '66.237%' } },
  { key: 4, src: '/activity/puzzle-4.png', style: { left: '37.5%', top: '44.086%', width: '62.5%', height: '55.914%' } },
];
const litPieces = computed(() => Math.max(0, Math.min(puzzle.value.pieceCount || 4, Number(puzzle.value.litPieces) || 0)));
const remainPieces = computed(() => Math.max(0, (puzzle.value.pieceCount || 4) - litPieces.value));
const stageTotal = computed(() => stages.value.length);
const canOperate = computed(() => online.value && !busy.value);
const periodState = computed(() => {
  const now = Date.now() / 1000;
  if (config.value.startTime && now < config.value.startTime) return '未开始';
  if (config.value.endTime && now > config.value.endTime) return '已结束';
  return '进行中';
});
const inviteParams = computed(() => {
  const a = act.value;
  const sig = a ? a.summary.shareSig : '';
  if (!sig) return '';
  const parts = [];
  if (inviterUid.value) parts.push(`inviter=${encodeURIComponent(inviterUid.value)}`);
  parts.push('shareid=8', 'src=puzzle', `act=${a.activityId}`, `sig=${encodeURIComponent(sig)}`);
  return parts.join('&');
});
const inviteSubtitle = computed(() => {
  if (!act.value) return '';
  const s = summary.value;
  const parts = [`达标进度 ${s.progress || 0} 人`];
  if ((s.inviteeCount || 0) !== (s.progress || 0)) parts.push(`累计受邀 ${s.inviteeCount || 0} 人`);
  return parts.join(' · ');
});

function fmtDate(sec) {
  if (!sec) return '—';
  const d = new Date(Number(sec) * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtTime(raw) {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function applyPayload(data) {
  if (!data) return;
  if (Array.isArray(data.activities)) activities.value = data.activities;
  if (data.activitiesAt !== undefined) activitiesAt.value = data.activitiesAt;
  if (typeof data.inviterUid === 'string' && data.inviterUid) inviterUid.value = data.inviterUid;
  if (typeof data.online === 'boolean') online.value = data.online;
  if (data.inviteCat && typeof data.inviteCat === 'object') inviteCat.value = data.inviteCat;
}

async function load(silent = true) {
  if (loading.value) return;
  loading.value = true;
  const { status, data } = await api('/api/game/activity', { auth: true });
  loading.value = false;
  if (status === 200 && data.ok) {
    applyPayload(data);
    return;
  }
  if (!silent) emit('toast', { message: data.message || '活动数据加载失败', error: true });
}

async function post(path, body, fallbackMessage) {
  if (busy.value) return null;
  busy.value = path;
  const { status, data } = await api(path, { method: 'POST', body: body || {}, auth: true });
  busy.value = '';
  if (status === 200 && data.ok) {
    applyPayload(data);
    if (fallbackMessage) emit('toast', { message: data.message || fallbackMessage });
    return data;
  }
  emit('toast', { message: data.message || '操作失败', error: true });
  return null;
}

const refresh = () => post('/api/game/activity/refresh', {}, '活动已同步');
const claim = (row) => post('/api/game/activity/claim', { activityId: act.value.activityId, stageId: row.stageId }, `已领取「${row.title}」奖励`);

const claimInvite = (row) => post('/api/game/activity/invitecat/claim', { taskId: row.taskId }, `已领取「${row.title}」奖励`);
const refreshInvite = () => post('/api/game/activity/invitecat/refresh', {}, '邀请任务已同步');

async function fetchInvitees(silentError = false) {
  if (!act.value || inviteLoading.value) return;
  if (!online.value) {
    if (!silentError && !invitees.value.length) {
      emit('toast', { message: '账号离线，启动账号后才能向游戏拉取邀请记录' });
    }
    return;
  }
  inviteLoading.value = true;
  const { status, data } = await api('/api/game/activity/invitees', {
    method: 'POST',
    body: { activityId: act.value.activityId },
    auth: true,
  });
  inviteLoading.value = false;
  if (status === 200 && data.ok) applyPayload(data);
  else if (!silentError) emit('toast', { message: data.message || '读取邀请记录失败', error: true });
}

function openInvites() {
  inviteOpen.value = true;
  fetchInvitees(true);
}

async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    emit('toast', { message: '已复制邀请参数' });
    return;
  } catch { /* 退回 execCommand */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    emit('toast', { message: '已复制邀请参数' });
  } catch {
    emit('toast', { message: '复制失败，请手动选择文本复制', error: true });
  }
}

function onAvatarError(index) {
  brokenAvatars.value = { ...brokenAvatars.value, [index]: true };
}

function onIconError(icon) {
  brokenIcons.value = { ...brokenIcons.value, [icon]: true };
}

onMounted(async () => {
  await load(false);
  // 缓存为空且账号在线时，进页面自动向游戏拉一次活动列表
  if (online.value && !activities.value.length) post('/api/game/activity/refresh', {});
});
</script>

<template>
  <section class="min-w-0 space-y-3">
    <header class="flex flex-wrap items-center justify-between gap-3 border border-border bg-card px-4 py-3">
      <div class="flex min-w-0 items-center gap-2.5">
        <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent">
          <PartyPopper class="h-5 w-5" :stroke-width="1.9" />
        </span>
        <div class="min-w-0">
          <h2 class="text-sm font-bold leading-tight">活动中心</h2>
          <p class="mt-0.5 truncate text-[0.6875rem] text-muted-foreground">集拼图 · 邀请好友领小橘猫</p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <span
          class="flex items-center gap-1 font-mono text-[0.625rem]"
          :class="online ? 'text-muted-foreground' : 'text-destructive'"
        >
          <CircleAlert v-if="!online" class="h-3 w-3" :stroke-width="2" />
          {{ online ? '账号在线' : '账号离线，仅显示缓存' }}
        </span>
        <Button size="sm" variant="outline" :disabled="loading || Boolean(busy)" @click="refresh">
          <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading || busy ? 'animate-spin' : ''" /> 刷新
        </Button>
      </div>
    </header>

    <!-- 活动切换按钮 -->
    <div class="flex gap-2 rounded-xl border border-border bg-card p-1.5">
      <button
        type="button"
        class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all"
        :class="tab === 'puzzle'
          ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-[0_2px_10px_rgb(245_158_11/0.35)]'
          : 'text-muted-foreground hover:bg-muted/60'"
        @click="tab = 'puzzle'"
      >
        <Puzzle class="h-3.5 w-3.5" :stroke-width="2.2" /> 拉新朋友收集拼图
      </button>
      <button
        type="button"
        class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all"
        :class="tab === 'cat'
          ? 'bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-[0_2px_10px_rgb(249_115_22/0.35)]'
          : 'text-muted-foreground hover:bg-muted/60'"
        @click="tab = 'cat'"
      >
        <Cat class="h-3.5 w-3.5" :stroke-width="2.2" /> 邀请好友领小橘猫保安
      </button>
    </div>

    <!-- 空状态 -->
    <div v-if="!act && !inviteCat" class="flex flex-col items-center gap-2 border border-border bg-card px-4 py-12 text-center">
      <Inbox class="h-7 w-7 text-muted-foreground" :stroke-width="1.6" />
      <p class="text-sm font-semibold">暂无活动数据</p>
      <p class="max-w-md text-xs leading-relaxed text-muted-foreground">
        {{ online ? '账号在线，点右上角「刷新」向游戏拉取活动列表；也可以先在游戏里打开一次「集拼图」或「邀请好友」活动。' : '账号离线时只能查看缓存，启动账号后点「刷新」拉取活动。' }}
      </p>
    </div>

    <template v-else>
      <!-- 集拼图活动（默认 tab） -->
      <template v-if="tab === 'puzzle' && act">
        <!-- 活动横幅 -->
        <div class="activity-hero relative overflow-hidden rounded-xl border border-amber-300/80 px-4 py-4 sm:px-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <img
            :src="'/activity/puzzle-title.png'"
            alt="拉新朋友收集拼图"
            class="h-10 w-auto max-w-full select-none drop-shadow-[0_2px_0_rgba(255,255,255,0.65)] sm:h-12"
            draggable="false"
          />
          <div class="flex flex-wrap items-center gap-1.5">
            <span
              class="rounded-full border px-2 py-0.5 text-[0.625rem] font-bold"
              :class="periodState === '进行中' ? 'border-emerald-500/40 bg-emerald-50 text-emerald-700' : 'border-border bg-white/70 text-muted-foreground'"
            >
              {{ periodState }}
            </span>
            <span class="flex items-center gap-1 rounded-full bg-white/75 px-2 py-0.5 font-mono text-[0.625rem] text-amber-900/80">
              <Clock class="h-3 w-3" :stroke-width="2" />
              {{ fmtDate(config.startTime) }} ~ {{ fmtDate(config.endTime) }}
            </span>
          </div>
        </div>
        <p class="mt-2.5 max-w-2xl text-xs leading-relaxed text-amber-950/80">
          每成功邀请 <b>1 位新朋友</b> 就能点亮 <b>1 块拼图</b>；邀请人数达到对应档位即可领取奖励，集齐 4 块拼图还能领取街景奖励。
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <span class="flex items-center gap-1.5 rounded-lg border border-amber-300/70 bg-white/80 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-amber-950">
            <Users class="h-3.5 w-3.5 text-orange-500" :stroke-width="2" />
            已邀请好友
            <b class="font-mono text-sm text-orange-600">{{ summary.progress || 0 }}</b>
            位
          </span>
          <span class="flex items-center gap-1.5 rounded-lg border border-amber-300/70 bg-white/80 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-amber-950">
            <Puzzle class="h-3.5 w-3.5 text-orange-500" :stroke-width="2" />
            已点亮拼图
            <b class="font-mono text-sm text-orange-600">{{ litPieces }}/{{ puzzle.pieceCount || 4 }}</b>
          </span>
          <span class="flex items-center gap-1.5 rounded-lg border border-amber-300/70 bg-white/80 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-amber-950">
            <Trophy class="h-3.5 w-3.5 text-orange-500" :stroke-width="2" />
            已领档位
            <b class="font-mono text-sm text-orange-600">{{ act.claimedCount }}/{{ stageTotal }}</b>
          </span>
        </div>
        <p v-if="activitiesAt" class="mt-2 font-mono text-[0.5625rem] text-amber-900/60">上次同步 {{ fmtTime(activitiesAt) }}</p>
      </div>

      <div class="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        <!-- 左：拼图板 -->
        <article class="space-y-3 rounded-xl border border-border bg-card p-4">
          <div class="flex items-center justify-between gap-2">
            <h3 class="flex items-center gap-1.5 text-sm font-bold">
              <Sparkles class="h-3.5 w-3.5 text-amber-500" :stroke-width="2" /> 我的拼图
            </h3>
            <span class="font-mono text-[0.625rem] text-muted-foreground">
              已点亮 {{ litPieces }}/{{ puzzle.pieceCount || 4 }} 块<template v-if="summary.puzzlePieces"> · 已获得 {{ summary.puzzlePieces }} 块</template>
            </span>
          </div>

          <div class="mx-auto w-full max-w-[380px]">
            <div class="puzzle-board relative aspect-[512/465] w-full overflow-hidden rounded-2xl">
              <img
                v-for="p in PIECES"
                :key="p.key"
                :src="p.src"
                :alt="`拼图碎片 ${p.key}`"
                class="puzzle-piece absolute select-none"
                :class="p.key <= litPieces ? 'is-lit' : 'is-locked'"
                :style="p.style"
                draggable="false"
              />
              <div class="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-amber-900/10" />
            </div>
            <div class="mt-2 flex items-center justify-between gap-2 text-[0.6875rem] text-muted-foreground">
              <span>
                {{ litPieces >= (puzzle.pieceCount || 4) ? '拼图已集齐' : `再邀请 ${remainPieces} 位新朋友即可集齐拼图` }}
              </span>
              <span class="font-mono">{{ litPieces }} / {{ puzzle.pieceCount || 4 }}</span>
            </div>
          </div>

          <!-- 已邀请人数 -->
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5">
            <div class="flex items-center gap-2 text-xs">
              <span class="grid h-7 w-7 place-items-center rounded-full bg-primary/10 text-primary">
                <Users class="h-3.5 w-3.5" :stroke-width="2" />
              </span>
              <span>
                现在已拉 <b class="font-mono text-sm text-primary">{{ summary.progress || 0 }}</b> 位好友
                <span class="text-muted-foreground">（档位进度）</span>
              </span>
            </div>
            <span class="font-mono text-[0.625rem] text-muted-foreground">累计受邀 {{ summary.inviteeCount || 0 }} 人</span>
          </div>

          <!-- 底部按钮：与游戏内一致：邀请记录 + 邀请好友 -->
          <div class="flex gap-2">
            <Button variant="outline" class="flex-1" @click="openInvites">
              <History class="h-3.5 w-3.5" :stroke-width="2" /> 邀请记录
              <span class="font-mono text-[0.625rem] text-muted-foreground">({{ invitees.length }})</span>
            </Button>
            <Button
              class="flex-1 !bg-emerald-500 !text-white !shadow-[0_4px_14px_rgb(16_185_129/0.28)] hover:!brightness-105"
              @click="shareOpen = true"
            >
              <Share2 class="h-3.5 w-3.5" :stroke-width="2" /> 邀请好友
            </Button>
          </div>
        </article>

        <!-- 右：档位奖励 -->
        <article class="space-y-2.5 rounded-xl border border-border bg-card p-4">
          <div class="flex items-center justify-between gap-2">
            <h3 class="flex items-center gap-1.5 text-sm font-bold">
              <Gift class="h-3.5 w-3.5 text-orange-500" :stroke-width="2" /> 邀请好友档位奖励
            </h3>
            <span
              class="rounded-full px-2 py-0.5 font-mono text-[0.625rem]"
              :class="act.claimableCount ? 'bg-primary/10 font-bold text-primary' : 'text-muted-foreground'"
            >
              可领取 {{ act.claimableCount }} · 已领取 {{ act.claimedCount }}
            </span>
          </div>
          <p class="text-[0.6875rem] leading-relaxed text-muted-foreground">
            每成功邀请 1 位新朋友达标一档；括号内为「当前达标人数 / 所需邀请人数」。奖励以游戏内实际到账为准。
          </p>

          <div class="max-h-[540px] space-y-2 overflow-y-auto pr-0.5">
            <div
              v-for="row in stages"
              :key="row.stageId"
              class="stage-row flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors"
              :class="row.status === 'claimable'
                ? 'border-primary/60 bg-primary/[0.045]'
                : row.status === 'claimed'
                  ? 'border-border bg-muted/25'
                  : 'border-border bg-card'"
            >
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-xs font-bold" :class="row.status === 'claimed' ? 'text-muted-foreground' : 'text-foreground'">
                    {{ row.title }}
                  </span>
                  <span class="rounded border border-border px-1 py-px font-mono text-[0.5625rem] text-muted-foreground">第 {{ row.stageId }} 档</span>
                </div>
                <div class="mt-1 flex items-center gap-2 font-mono text-[0.6875rem]">
                  <span v-if="row.progressText" :class="row.status === 'claimable' ? 'font-bold text-primary' : 'text-muted-foreground'">
                    {{ row.progressText }}
                  </span>
                  <span v-if="row.status === 'claimable'" class="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-px text-[0.5625rem] font-bold text-primary">
                    <Sparkles class="h-2.5 w-2.5" :stroke-width="2.2" /> 可领取
                  </span>
                  <span v-else-if="row.status === 'claimed'" class="font-sans text-[0.625rem] text-muted-foreground">已领取</span>
                  <span v-else class="font-sans text-[0.625rem] text-muted-foreground">未达成</span>
                </div>
              </div>

              <div class="flex shrink-0 items-center gap-1.5">
                <div
                  v-for="(r, ri) in row.rewards"
                  :key="`${r.kind}-${r.assetId}-${ri}`"
                  class="relative grid h-12 w-12 place-items-center rounded-lg border border-border bg-muted/40"
                  :title="`${r.name}${r.desc ? '：' + r.desc : ''}（×${r.count}）`"
                >
                  <img
                    v-if="r.icon && !brokenIcons[r.icon]"
                    :src="r.icon"
                    :alt="r.name"
                    class="h-10 w-10 object-contain"
                    draggable="false"
                    @error="onIconError(r.icon)"
                  />
                  <span v-else class="px-1 text-center text-[0.5625rem] font-bold leading-tight text-muted-foreground">{{ r.name }}</span>
                  <span class="absolute -bottom-1 -right-1 rounded-full border border-border bg-card px-1 font-mono text-[0.5625rem] font-bold leading-4 text-foreground shadow-sm">
                    ×{{ r.count }}
                  </span>
                </div>
              </div>

              <div class="w-[68px] shrink-0 text-right">
                <Button
                  v-if="row.status === 'claimable'"
                  size="sm"
                  :disabled="!canOperate"
                  @click="claim(row)"
                >
                  <Gift class="h-3 w-3" :stroke-width="2" /> 领取
                </Button>
                <span v-else-if="row.status === 'claimed'" class="inline-flex items-center gap-1 text-[0.625rem] font-semibold text-emerald-600">
                  <Check class="h-3 w-3" :stroke-width="2.4" /> 已领取
                </span>
                <span v-else class="text-[0.625rem] text-muted-foreground">未达成</span>
              </div>
            </div>
          </div>
        </article>
      </div>
      </template>

      <!-- 邀请好友领小橘猫保安 tab -->
      <template v-else-if="tab === 'cat' && inviteCat">
      <!-- 邀请好友领小橘猫（任务系统 group=3） -->
      <article class="invite-cat-hero relative overflow-hidden rounded-xl border border-orange-300/70 px-4 py-4 sm:px-5">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          <span class="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-2xl bg-white/80 ring-1 ring-orange-200">
            <img
              :src="'/pet/icon.png'"
              alt="小橘猫"
              class="h-full w-full object-contain"
              draggable="false"
            />
          </span>
          <div class="min-w-0">
            <h3 class="text-sm font-bold leading-tight text-orange-950">{{ inviteCat.title }}</h3>
            <p class="mt-0.5 text-[0.6875rem] text-orange-900/70">{{ inviteCat.subtitle }} · 成功邀请 3 位好友注册可获得小橘猫</p>
          </div>
        </div>
        <div class="flex items-center gap-1.5">
          <span class="flex items-center gap-1 rounded-full bg-white/75 px-2 py-0.5 font-mono text-[0.625rem] text-orange-900/80">
            <Users class="h-3 w-3" :stroke-width="2" />
            已邀请 <b class="text-orange-600">{{ inviteCat.invited }}</b> 位
          </span>
          <Button size="sm" variant="outline" :disabled="Boolean(busy) || loading" @click="refreshInvite">
            <RefreshCw class="h-3 w-3" :stroke-width="2" :class="busy || loading ? 'animate-spin' : ''" /> 同步任务
          </Button>
        </div>
      </div>

      <p v-if="inviteCat.syncedAt" class="mt-2 font-mono text-[0.5625rem] text-orange-900/50">上次同步 {{ fmtTime(inviteCat.syncedAt) }}</p>

      <div class="mt-3 space-y-2">
        <div
          v-for="row in inviteCat.tiers"
          :key="row.taskId"
          class="flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors"
          :class="row.status === 'claimable'
            ? 'border-orange-400/70 bg-white/85'
            : row.status === 'claimed'
              ? 'border-orange-200/60 bg-white/55'
              : 'border-orange-200/60 bg-white/70'"
        >
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-bold" :class="row.status === 'claimed' ? 'text-orange-900/50' : 'text-orange-950'">
                {{ row.title }}
              </span>
              <span v-if="row.name" class="rounded border border-orange-200/70 bg-white/70 px-1 py-px text-[0.5625rem] text-orange-900/55">
                {{ row.name }}
              </span>
              <span class="rounded border border-orange-200/70 bg-white/70 px-1 py-px font-mono text-[0.5625rem] text-orange-900/60">
                邀请 {{ row.target }} 人
              </span>
            </div>
            <div class="mt-1 flex items-center gap-2 font-mono text-[0.6875rem]">
              <span v-if="row.status !== 'claimed'" :class="row.status === 'claimable' ? 'font-bold text-orange-600' : 'text-orange-900/50'">
                ({{ Math.min(row.progress, row.target) }}/{{ row.target }})
              </span>
              <span v-if="row.status === 'claimable'" class="inline-flex items-center gap-0.5 rounded-full bg-orange-500/15 px-1.5 py-px text-[0.5625rem] font-bold text-orange-600">
                <Sparkles class="h-2.5 w-2.5" :stroke-width="2.2" /> 可领取
              </span>
              <span v-else-if="row.status === 'claimed'" class="font-sans text-[0.625rem] text-orange-900/50">已领取</span>
              <span v-else class="font-sans text-[0.625rem] text-orange-900/50">未达成</span>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <div
              v-for="(r, ri) in row.rewards"
              :key="`${r.kind}-${r.assetId}-${ri}`"
              class="relative grid h-12 w-12 place-items-center rounded-lg border border-orange-200/70 bg-white/80"
              :title="`${r.name}${r.desc ? '：' + r.desc : ''}（×${r.count}）`"
            >
              <img
                v-if="r.icon && !brokenIcons[r.icon]"
                :src="r.icon"
                :alt="r.name"
                class="h-10 w-10 object-contain"
                draggable="false"
                @error="onIconError(r.icon)"
              />
              <span v-else class="px-1 text-center text-[0.5625rem] font-bold leading-tight text-orange-900/60">{{ r.name }}</span>
              <span class="absolute -bottom-1 -right-1 rounded-full border border-orange-200 bg-white px-1 font-mono text-[0.5625rem] font-bold leading-4 text-orange-950 shadow-sm">
                ×{{ r.count }}
              </span>
            </div>
          </div>

          <div class="w-[68px] shrink-0 text-right">
            <Button
              v-if="row.status === 'claimable'"
              size="sm"
              :disabled="!canOperate"
              @click="claimInvite(row)"
            >
              <Gift class="h-3 w-3" :stroke-width="2" /> 领取
            </Button>
            <span v-else-if="row.status === 'claimed'" class="inline-flex items-center gap-1 text-[0.625rem] font-semibold text-orange-900/50">
              <Check class="h-3 w-3" :stroke-width="2.4" /> 已领取
            </span>
            <span v-else class="text-[0.625rem] text-orange-900/50">未达成</span>
          </div>
        </div>
      </div>

      <p class="mt-3 text-[0.625rem] leading-relaxed text-orange-900/60">
        网页端无法直接调起 QQ 分享；在游戏内「邀请好友」把链接发给新朋友，对方进入游戏即累计 1 位。邀请达标后点「领取」发送 CSTaskClaim 领取奖励，奖励以游戏内实际到账为准。
      </p>
    </article>
    </template>

    <!-- 当前 tab 无对应数据时的提示 -->
    <div v-else class="flex flex-col items-center gap-2 border border-border bg-card px-4 py-12 text-center">
      <Inbox class="h-7 w-7 text-muted-foreground" :stroke-width="1.6" />
      <p class="text-sm font-semibold">{{ tab === 'cat' ? '暂无邀请小橘猫活动数据' : '暂无集拼图活动数据' }}</p>
      <p class="max-w-md text-xs leading-relaxed text-muted-foreground">
        {{ online
          ? (tab === 'cat' ? '账号在线，点右上角「刷新」或卡片内「同步任务」向游戏拉取邀请任务。' : '账号在线，点右上角「刷新」向游戏拉取集拼图活动。')
          : '账号离线时只能查看缓存，启动账号后点「刷新」拉取活动。' }}
      </p>
    </div>
    </template>

    <!-- 邀请记录弹窗 -->
    <Modal
      :open="inviteOpen"
      title="邀请记录"
      :subtitle="inviteSubtitle"
      width="max-w-md"
      @close="inviteOpen = false"
    >
      <div v-if="inviteLoading" class="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
        <RefreshCw class="h-3.5 w-3.5 animate-spin" :stroke-width="2" /> 正在向游戏同步邀请记录…
      </div>
      <div v-else-if="!invitees.length" class="flex flex-col items-center gap-1.5 py-8 text-center">
        <Users class="h-6 w-6 text-muted-foreground" :stroke-width="1.6" />
        <p class="text-xs font-semibold">还没有邀请记录</p>
        <p class="text-[0.6875rem] leading-relaxed text-muted-foreground">
          {{ online ? '把拼图分享给新朋友，对方进入游戏后就会出现在这里。' : '账号离线时只能查看缓存，启动账号后可刷新记录。' }}
        </p>
      </div>
      <ul v-else class="space-y-1.5">
        <li
          v-for="(p, i) in invitees"
          :key="i"
          class="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2"
        >
          <span class="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-xs font-bold text-muted-foreground">
            <img
              v-if="p.avatar && !brokenAvatars[i]"
              :src="p.avatar"
              :alt="p.nickname"
              class="h-full w-full object-cover"
              referrerpolicy="no-referrer"
              @error="onAvatarError(i)"
            />
            <template v-else>{{ (p.nickname || '新').slice(0, 1) }}</template>
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-semibold">{{ p.nickname || '新朋友' }}</p>
            <p class="mt-0.5 text-[0.5625rem] text-muted-foreground">
              {{ p.synced ? '已同步头像与昵称' : '新朋友（资料未同步，仅显示占位）' }}
            </p>
          </div>
          <span class="shrink-0 font-mono text-[0.625rem] text-muted-foreground">#{{ i + 1 }}</span>
        </li>
      </ul>
      <template #footer>
        <span class="mr-auto self-center font-mono text-[0.5625rem] text-muted-foreground">
          {{ inviteAt ? `同步于 ${fmtTime(inviteAt)}` : '暂无同步记录' }}
        </span>
        <Button size="sm" variant="outline" :disabled="inviteLoading || !online" @click="fetchInvitees(false)">
          <RefreshCw class="h-3 w-3" :stroke-width="2" :class="inviteLoading ? 'animate-spin' : ''" /> 刷新记录
        </Button>
      </template>
    </Modal>

    <!-- 邀请好友弹窗 -->
    <Modal
      :open="shareOpen"
      title="邀请好友"
      subtitle="拉新朋友收集拼图"
      width="max-w-md"
      @close="shareOpen = false"
    >
      <div v-if="act" class="space-y-3">
        <div class="rounded-xl border border-emerald-500/35 bg-emerald-50/70 px-3.5 py-3 text-xs leading-relaxed text-emerald-900">
          网页端无法直接调起 QQ / 微信分享。请打开游戏（QQ 小游戏）进入「集拼图」，点底部的
          <b>邀请好友</b> 把拼图分享给新朋友；每成功邀请 1 位新朋友，就会点亮 1 块拼图。
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div class="rounded-xl border border-border bg-muted/30 px-3 py-2.5">
            <p class="text-[0.625rem] text-muted-foreground">已邀请好友（达标）</p>
            <p class="mt-1 font-mono text-lg font-bold text-foreground">{{ summary.progress || 0 }} <span class="text-[0.625rem] font-normal text-muted-foreground">位</span></p>
          </div>
          <div class="rounded-xl border border-border bg-muted/30 px-3 py-2.5">
            <p class="text-[0.625rem] text-muted-foreground">已点亮拼图</p>
            <p class="mt-1 font-mono text-lg font-bold text-foreground">{{ litPieces }}/{{ puzzle.pieceCount || 4 }} <span class="text-[0.625rem] font-normal text-muted-foreground">块</span></p>
          </div>
        </div>

        <div v-if="inviteParams" class="rounded-xl border border-border bg-card px-3.5 py-3">
          <div class="flex items-center justify-between gap-2">
            <p class="text-[0.6875rem] font-semibold">邀请参数（分享回传）</p>
            <Button size="sm" variant="outline" @click="copyText(inviteParams)">
              <Copy class="h-3 w-3" :stroke-width="2" /> 复制
            </Button>
          </div>
          <code class="mt-2 block break-all rounded-lg bg-muted/50 px-2.5 py-2 font-mono text-[0.625rem] leading-relaxed text-muted-foreground">{{ inviteParams }}</code>
          <p class="mt-1.5 text-[0.5625rem] leading-relaxed text-muted-foreground">
            这是本次活动的邀请签名与活动编号；在客户端点「邀请好友」时由游戏自动携带，不能直接在浏览器打开。
          </p>
        </div>
        <p v-else class="text-[0.625rem] text-muted-foreground">
          暂未拿到本次活动的邀请签名（shareSig），请先点右上角「刷新」同步活动数据。
        </p>
      </div>
      <template #footer>
        <Button size="sm" variant="outline" @click="shareOpen = false">关闭</Button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.activity-hero {
  background:
    radial-gradient(120% 140% at 100% 0%, rgb(254 215 170 / 0.85) 0%, transparent 55%),
    radial-gradient(90% 120% at 0% 100%, rgb(253 230 138 / 0.7) 0%, transparent 60%),
    linear-gradient(135deg, #fff7e6 0%, #ffe9c7 55%, #ffdba8 100%);
}
.puzzle-board {
  background: #f2e4cb;
  box-shadow: inset 0 2px 10px rgb(120 72 20 / 0.16), 0 8px 22px rgb(120 72 20 / 0.12);
}
.puzzle-piece {
  display: block;
  transition: filter 0.45s cubic-bezier(0.165, 0.84, 0.44, 1), opacity 0.45s ease;
  will-change: filter;
}
.puzzle-piece.is-lit {
  filter: none;
  opacity: 1;
}
.puzzle-piece.is-locked {
  filter: grayscale(1) brightness(0.98) contrast(0.9);
  opacity: 0.92;
}
.invite-cat-hero {
  background:
    radial-gradient(120% 140% at 100% 0%, rgb(254 215 170 / 0.9) 0%, transparent 55%),
    radial-gradient(90% 120% at 0% 100%, rgb(254 202 142 / 0.7) 0%, transparent 60%),
    linear-gradient(135deg, #fff3e0 0%, #ffe4c0 55%, #ffd3a0 100%);
}
</style>
