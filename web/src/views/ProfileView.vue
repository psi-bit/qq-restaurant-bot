<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  UserRound, RefreshCw, CircleAlert, Check, Star, Sparkles, Gift, Lock, TrendingUp, ChefHat,
  Crown, ListChecks, Share2, Coins, Gem, Package,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

/** 顶部切换：餐厅等级 / 全部任务 / 分享奖励 */
const tab = ref('level');
const TABS = [
  { id: 'level', label: '餐厅等级', icon: Crown },
  { id: 'tasks', label: '全部任务', icon: ListChecks },
  { id: 'share', label: '分享奖励', icon: Share2 },
];

const view = ref({
  uid: '', level: 1, exp: 0, expNeed: 0, expPercent: 0,
  star: 0, decorLevel: 0, decorValue: 0, decorNext: null, decorPercent: 0,
  daily: [], growth: [], unlocks: [], starConditions: [], starEffects: [],
});
const loading = ref(false);
const busy = ref('');
const online = ref(false);
const error = ref('');
const brokenIcons = ref({});

function onIconError(icon) {
  brokenIcons.value = { ...brokenIcons.value, [icon]: true };
}

const canOperate = computed(() => online.value && !busy.value);
const claimableTotal = computed(() => (view.value.dailyClaimable || 0) + (view.value.growthClaimable || 0));

function fmt(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—';
}

async function load(silent = true) {
  if (loading.value) return;
  loading.value = true;
  const [pRes, rRes] = await Promise.all([
    api('/api/game/profile', { auth: true }),
    api('/api/game/resources', { auth: true }),
  ]);
  loading.value = false;
  if (rRes.status === 200 && rRes.data.ok) online.value = rRes.data.status === 'online';
  if (pRes.status === 200 && pRes.data.ok) {
    error.value = '';
    const { ok, message, ...rest } = pRes.data;
    view.value = rest;
    return;
  }
  error.value = pRes.data.message || '个人数据加载失败';
  if (!silent) emit('toast', { message: error.value, error: true });
}

async function act(path, body, key) {
  if (busy.value) return;
  busy.value = key;
  const { status, data } = await api(path, { method: 'POST', auth: true, body: body || {} });
  busy.value = '';
  if (status === 200 && data.ok) {
    if (data.profile) view.value = data.profile;
    emit('toast', { message: data.message || '操作完成' });
    await load();
    return;
  }
  emit('toast', { message: data.message || '操作失败', error: true });
}

function taskStateText(t) {
  if (t.claimed) return '已领取';
  if (t.claimable) return '可领取';
  return `${fmt(t.progress)}/${fmt(t.target)}`;
}

/** 奖励无 PNG 贴图时的矢量兜底：kind 1 货币 / 2 道具 / 3 经验 */
function rewardFallbackIcon(r) {
  const kind = Number(r.kind);
  const asset = Number(r.asset);
  if (kind === 1) {
    if (asset === 1) return Coins;   // 金币
    if (asset === 2) return Gem;     // 钻石
    return Coins;                    // 点券等
  }
  if (kind === 3) return Sparkles;   // 经验
  return Package;                    // 道具
}

onMounted(() => load(false));
</script>

<template>
  <section class="min-w-0 space-y-3">
    <header class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
      <div class="flex flex-wrap items-center gap-3">
        <span class="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
          <UserRound class="h-4.5 w-4.5" :stroke-width="1.8" />
        </span>
        <div>
          <span class="text-sm font-semibold">个人中心</span>
          <p class="font-mono text-[0.625rem] text-muted-foreground">
            {{ view.name || '—' }} · UID <span class="font-bold text-foreground tabular-nums">{{ view.uid || '—' }}</span>
          </p>
        </div>
      </div>
      <Button size="sm" variant="outline" :disabled="loading" @click="load(false)">
        <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading ? 'animate-spin' : ''" /> 刷新
      </Button>
    </header>

    <div v-if="error" class="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive">
      <CircleAlert class="h-4 w-4 shrink-0" /> {{ error }}
    </div>

    <!-- 顶部切换：餐厅等级 / 全部任务 / 分享奖励 -->
    <div class="flex gap-1.5 rounded-xl border border-border bg-card p-1.5">
      <button
        v-for="t in TABS"
        :key="t.id"
        type="button"
        class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all"
        :class="tab === t.id
          ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-[0_2px_10px_rgb(245_158_11/0.35)]'
          : 'text-muted-foreground hover:bg-muted/60'"
        @click="tab = t.id"
      >
        <component :is="t.icon" class="h-3.5 w-3.5" :stroke-width="2.2" />
        {{ t.label }}
      </button>
    </div>

    <!-- 餐厅等级：餐厅升级 + 餐厅升星 -->
    <template v-if="tab === 'level'">
    <!-- 个人信息卡片 -->
    <div class="rounded-xl border border-border bg-card">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <span class="flex items-center gap-1.5 font-mono text-[0.625rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
          <UserRound class="h-3.5 w-3.5" :stroke-width="1.8" /> 个人信息
        </span>
        <span class="flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[0.5625rem] font-semibold" :class="online ? 'bg-emerald-100/80 text-emerald-700' : 'bg-muted text-muted-foreground'">
          <span class="h-1.5 w-1.5 rounded-full" :class="online ? 'bg-emerald-500' : 'bg-muted-foreground/50'"></span>
          {{ online ? '账号在线' : '账号离线' }}
        </span>
      </div>

      <div class="grid gap-3 p-3 lg:grid-cols-2">
        <!-- 餐厅升级 -->
        <div class="flex flex-col overflow-hidden rounded-xl border border-border">
          <div class="flex items-center justify-between border-b border-border bg-gradient-to-r from-lime-100/70 to-emerald-100/40 px-3 py-2.5">
            <span class="flex items-center gap-1.5 text-xs font-semibold">
              <TrendingUp class="h-3.5 w-3.5 text-emerald-600" :stroke-width="2" /> 餐厅升级
            </span>
            <span class="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[0.625rem] font-bold tabular-nums text-emerald-700">Lv.{{ view.level }}</span>
          </div>

          <div class="flex flex-1 flex-col gap-3 p-3">
            <div class="flex items-baseline justify-between gap-2">
              <span class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">当前经验</span>
              <span class="font-mono text-[0.6875rem] tabular-nums">
                <span class="font-bold text-foreground">{{ fmt(view.exp) }}</span>
                <span class="text-muted-foreground"> / {{ fmt(view.expNeed) }}</span>
                <span class="ml-1 font-bold text-accent">{{ view.expPercent }}%</span>
              </span>
            </div>
            <div class="relative h-2.5 border border-border bg-muted">
              <div
                class="h-full bg-gradient-to-r from-emerald-400 via-accent to-amber-400 transition-[width] duration-500"
                :style="{ width: `${Math.min(100, view.expPercent)}%` }"
              />
            </div>

            <div class="rounded-lg border border-border/70 bg-muted/30 px-3 py-2">
              <p class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
                升至 Lv.{{ view.nextLevel || view.level }} 解锁
              </p>

              <!-- 解锁项（富化卡片） -->
              <div v-if="view.unlocks && view.unlocks.length" class="mt-2 space-y-2">
                <!-- 扩建次数提升 -->
                <div v-for="(u, ui) in view.unlocks" :key="ui">
                  <div v-if="u.kind === 'expand'" class="flex items-center gap-2.5 rounded-lg border border-emerald-300/50 bg-emerald-50/70 px-2.5 py-2">
                    <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-500/15 text-emerald-600">
                      <TrendingUp class="h-4 w-4" :stroke-width="2" />
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="text-xs font-semibold text-emerald-900">{{ u.text }}</p>
                      <p class="mt-0.5 font-mono text-[0.625rem] text-emerald-700/80">{{ u.tip }}</p>
                    </div>
                    <span class="shrink-0 rounded-md bg-emerald-500 px-1.5 py-0.5 font-mono text-[0.5625rem] font-bold text-white">+1</span>
                  </div>

                  <!-- 大胃王饭量 -->
                  <div v-else-if="u.kind === 'foodie'" class="rounded-lg border border-pink-300/50 bg-pink-50/70 px-2.5 py-2">
                    <div class="flex items-center gap-2">
                      <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-pink-500/15 text-pink-600">
                        <ChefHat class="h-4 w-4" :stroke-width="2" />
                      </span>
                      <p class="text-xs font-semibold text-pink-900">{{ u.text }}</p>
                    </div>
                    <p class="mt-1.5 whitespace-pre-line pl-10 font-mono text-[0.625rem] leading-relaxed text-pink-800/80">{{ u.tip }}</p>
                  </div>

                  <!-- 解锁新菜谱 -->
                  <div v-else-if="u.kind === 'dish'" class="rounded-lg border border-amber-300/50 bg-amber-50/60 px-2.5 py-2">
                    <p class="text-xs font-semibold text-amber-900">
                      解锁新菜谱 <span class="font-mono text-[0.625rem] font-normal text-amber-700/80">· {{ u.tip }}</span>
                    </p>
                    <div class="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                      <div
                        v-for="d in (u.dishes || [])"
                        :key="d.dishId"
                        class="flex items-center gap-2 rounded-md border border-amber-200/70 bg-white/80 px-2 py-1.5"
                      >
                        <img
                          v-if="d.icon && !brokenIcons[d.icon]"
                          :src="d.icon"
                          :alt="d.name"
                          class="h-8 w-8 shrink-0 rounded-md object-contain"
                          @error="onIconError(d.icon)"
                        />
                        <span v-else class="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-amber-100 text-amber-700">
                          <ChefHat class="h-4 w-4" :stroke-width="1.8" />
                        </span>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1">
                            <p class="truncate text-[0.6875rem] font-semibold text-foreground">{{ d.name }}</p>
                            <span v-if="d.cuisine" class="shrink-0 rounded bg-amber-500/15 px-1 font-mono text-[0.5rem] font-bold uppercase text-amber-700">{{ d.cuisine }}</span>
                          </div>
                          <p class="font-mono text-[0.5625rem] text-muted-foreground">
                            Lv.{{ d.level }} · 成本{{ d.cost }} / 售价{{ d.price }} · 经验{{ d.exp }}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- 其他 effect -->
                  <div v-else class="flex items-center gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-2">
                    <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <Sparkles class="h-4 w-4" :stroke-width="1.8" />
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="text-xs font-semibold">{{ u.text }}</p>
                      <p v-if="u.tip" class="mt-0.5 font-mono text-[0.625rem] text-muted-foreground">{{ u.tip }}</p>
                    </div>
                  </div>
                </div>
              </div>
              <p v-else class="mt-1 text-[0.625rem] text-muted-foreground">已达最高等级</p>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 font-mono text-[0.625rem] text-muted-foreground">
              <span>升级消耗 <span class="font-bold text-foreground tabular-nums">{{ fmt(view.upgradeCoin) }}</span> 金币</span>
              <span v-if="view.upgradeBlockers && view.upgradeBlockers.length" class="text-destructive">
                {{ view.upgradeBlockers.join(' · ') }}
              </span>
              <span v-else class="flex items-center gap-1 text-emerald-600">
                <Check class="h-3 w-3" :stroke-width="2.2" /> 条件已满足
              </span>
            </div>

            <Button
              class="mt-auto border-lime-300 bg-lime-100 text-black hover:border-lime-300 hover:bg-lime-200 hover:text-black disabled:border-border disabled:bg-muted disabled:text-muted-foreground"
              :disabled="!canOperate || !view.canUpgrade"
              @click="act('/api/game/profile/upgrade-level', {}, 'level')"
            >
              <TrendingUp class="h-3 w-3" :stroke-width="2" />
              {{ busy === 'level' ? '升级中…' : (view.maxLevel ? '已达最高等级' : '升级') }}
            </Button>
          </div>
        </div>

        <!-- 餐厅升星 -->
        <div class="flex flex-col overflow-hidden rounded-xl border border-border">
          <div class="flex items-center justify-between border-b border-border bg-gradient-to-r from-sky-100/70 to-violet-100/40 px-3 py-2.5">
            <span class="flex items-center gap-1.5 text-xs font-semibold">
              <Star class="h-3.5 w-3.5 text-amber-500" :stroke-width="2" /> 餐厅升星
            </span>
            <span class="flex items-center gap-0.5 rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[0.625rem] font-bold tabular-nums text-amber-700">
              <Star v-for="n in view.star" :key="n" class="h-3 w-3 fill-amber-500" :stroke-width="1.6" />
              {{ view.star }}★
            </span>
          </div>

          <div class="flex flex-1 flex-col gap-3 p-3">
            <!-- 星级进度：5 星点亮点灰 -->
            <div class="flex items-center justify-between rounded-lg border border-amber-200/60 bg-amber-50/60 px-3 py-2">
              <div class="flex items-center gap-1.5">
                <Star
                  v-for="n in 5"
                  :key="n"
                  class="h-5 w-5 transition-colors"
                  :class="n <= view.star ? 'fill-amber-400 text-amber-500' : 'fill-muted text-border'"
                  :stroke-width="1.6"
                />
              </div>
              <span class="font-mono text-[0.625rem] font-bold text-amber-700">{{ view.star }} / 5 星</span>
            </div>

            <div class="flex items-baseline justify-between gap-2">
              <span class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
                装修 Lv.{{ view.decorLevel }} 进度
              </span>
              <span class="font-mono text-[0.6875rem] tabular-nums">
                <span class="font-bold text-foreground">{{ fmt(view.decorValue) }}</span>
                <span class="text-muted-foreground"> / {{ view.decorNext ? fmt(view.decorNext) : '已满' }}</span>
                <span class="ml-1 font-bold text-accent">{{ view.decorPercent }}%</span>
              </span>
            </div>
            <div class="relative h-2.5 border border-border bg-muted">
              <div
                class="h-full bg-gradient-to-r from-sky-400 via-violet-400 to-rose-400 transition-[width] duration-500"
                :style="{ width: `${Math.min(100, view.decorPercent)}%` }"
              />
            </div>

            <div class="rounded-lg border border-border/70 bg-muted/30 px-3 py-2">
              <p class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
                升至 {{ view.nextStar || view.star }}★ 条件
              </p>
              <div class="mt-1.5 grid gap-1.5">
                <div
                  v-for="(c, i) in view.starConditions"
                  :key="i"
                  class="flex items-center justify-between gap-2 rounded-md px-2 py-1 font-mono text-[0.625rem]"
                  :class="c.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-destructive/5 text-destructive'"
                >
                  <span class="flex items-center gap-1.5">
                    <span class="grid h-5 w-5 place-items-center rounded-md" :class="c.ok ? 'bg-emerald-500/15 text-emerald-600' : 'bg-destructive/10 text-destructive'">
                      <Check v-if="c.ok" class="h-3 w-3" :stroke-width="2.4" />
                      <Lock v-else class="h-3 w-3" :stroke-width="2" />
                    </span>
                    {{ c.label }}
                  </span>
                  <span class="tabular-nums font-semibold">{{ fmt(c.current) }} / {{ fmt(c.need) }}</span>
                </div>
                <p v-if="!view.starConditions || !view.starConditions.length" class="text-[0.625rem] text-muted-foreground">已达最高星级</p>
              </div>
              <div v-if="view.starEffects && view.starEffects.length" class="mt-2 flex flex-wrap gap-1.5 border-t border-border/60 pt-2">
                <span
                  v-for="(e, i) in view.starEffects"
                  :key="i"
                  class="flex items-center gap-1 rounded-lg border border-violet-300/50 bg-violet-50 px-2 py-1 text-[0.625rem] font-semibold text-violet-800"
                >
                  <Sparkles class="h-3 w-3 text-violet-500" :stroke-width="2" /> {{ e }}
                </span>
              </div>
            </div>

            <Button
              class="mt-auto border-sky-300 bg-sky-100 text-black hover:border-sky-300 hover:bg-sky-200 hover:text-black disabled:border-border disabled:bg-muted disabled:text-muted-foreground"
              :disabled="!canOperate || !view.canUpgradeStar"
              @click="act('/api/game/profile/upgrade-star', {}, 'star')"
            >
              <Star class="h-3 w-3" :stroke-width="2" />
              {{ busy === 'star' ? '升星中…' : (view.maxStar ? '已达最高星级' : '升星') }}
            </Button>
          </div>
        </div>
      </div>
    </div>
    </template>

    <!-- 全部任务：成长任务 + 每日任务（不含分享奖励） -->
    <div v-else-if="tab === 'tasks'" class="rounded-xl border border-border bg-card">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <span class="flex items-center gap-1.5 font-mono text-[0.625rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
          <Sparkles class="h-3.5 w-3.5 text-amber-500" :stroke-width="1.8" /> 任务总览
        </span>
        <span class="flex items-center gap-1.5 font-mono text-[0.625rem] text-muted-foreground">
          当前可领取
          <span class="rounded-md px-1.5 py-0.5 font-bold tabular-nums" :class="claimableTotal ? 'bg-amber-100 text-amber-700' : 'bg-muted text-foreground'">{{ claimableTotal }}</span>
          个 · 已领取 {{ view.claimedCount || 0 }}
        </span>
      </div>

      <div class="grid gap-3 p-3 lg:grid-cols-2">
        <div v-for="panel in [
          { key: 'growth', title: '成长任务', list: view.growth, count: view.growthClaimable },
          { key: 'daily', title: '每日任务', list: view.daily, count: view.dailyClaimable },
        ]" :key="panel.key" class="flex min-w-0 flex-col gap-3">
          <div class="flex flex-col overflow-hidden rounded-xl border border-border">
          <div class="flex items-center justify-between border-b border-border bg-gradient-to-r from-primary/10 to-accent/10 px-3 py-2">
            <span class="flex items-center gap-1.5 text-xs font-semibold">
              <Sparkles v-if="panel.key === 'growth'" class="h-3.5 w-3.5 text-amber-500" :stroke-width="2" />
              <Gift v-else class="h-3.5 w-3.5 text-emerald-500" :stroke-width="2" />
              {{ panel.title }}
            </span>
            <span class="font-mono text-[0.5625rem] text-muted-foreground">
              {{ (panel.list || []).length }} 条<template v-if="panel.count"> · 可领 {{ panel.count }}</template>
            </span>
          </div>

          <div v-if="!panel.list || !panel.list.length" class="px-3 py-8 text-center text-xs text-muted-foreground">
            暂无任务
          </div>

          <div
            v-for="t in panel.list"
            :key="t.taskId"
            class="flex flex-col gap-2 border-b border-border/60 px-3 py-2.5 last:border-b-0"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="min-w-[9rem] flex-1">
                <p class="truncate text-xs font-semibold">{{ t.name }}</p>
                <p class="mt-0.5 truncate font-mono text-[0.5625rem] text-muted-foreground">{{ t.desc || '—' }}</p>
              </div>
              <button
                type="button"
                class="rounded-md border px-2.5 py-1 font-mono text-[0.5625rem] font-semibold transition-colors"
                :class="t.claimable && canOperate
                  ? 'border-amber-400 bg-amber-400 text-black hover:bg-amber-500'
                  : t.claimed
                    ? 'cursor-not-allowed border-border bg-muted text-muted-foreground'
                    : 'cursor-not-allowed border-border bg-muted text-muted-foreground'"
                :disabled="!t.claimable || !canOperate || Boolean(busy)"
                @click="act('/api/game/profile/task-claim', { taskId: t.taskId }, t.taskId)"
              >{{ t.claimed ? '已完成' : (t.claimable ? '领取' : '未完成') }}</button>
            </div>

            <!-- 进度条 -->
            <div v-if="t.target" class="flex items-center gap-2">
              <div class="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  class="h-full rounded-full transition-[width] duration-500"
                  :class="t.claimable || t.claimed ? 'bg-emerald-400' : 'bg-primary/70'"
                  :style="{ width: `${Math.min(100, (t.progress / t.target) * 100)}%` }"
                />
              </div>
              <span class="shrink-0 font-mono text-[0.5625rem] tabular-nums text-muted-foreground">
                {{ fmt(t.progress) }}/{{ fmt(t.target) }}
              </span>
            </div>

            <!-- 奖励图标（全部展示） -->
            <div class="flex items-center gap-1.5">
              <div
                v-for="(r, ri) in (t.rewards || [])"
                :key="`${r.kind}-${r.asset}-${ri}`"
                class="relative grid h-9 w-9 place-items-center rounded-md border border-border bg-muted/40"
                :title="`${r.name} ×${r.count}`"
              >
                <img v-if="r.icon && !brokenIcons[r.icon]" :src="r.icon" :alt="r.name" class="h-7 w-7 object-contain" @error="onIconError(r.icon)" />
                <component
                  :is="rewardFallbackIcon(r)"
                  v-else
                  class="h-6 w-6"
                  :class="Number(r.kind) === 1 && Number(r.asset) === 1 ? 'text-amber-500' : Number(r.kind) === 3 ? 'text-violet-500' : 'text-muted-foreground'"
                  :stroke-width="1.8"
                />
                <span class="absolute -bottom-1 -right-1 rounded-full border border-border bg-card px-0.5 font-mono text-[0.5rem] font-bold leading-3.5 text-foreground shadow-sm">×{{ r.count }}</span>
              </div>
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 分享奖励：独立卡片 -->
    <div v-else-if="tab === 'share'" class="rounded-xl border border-border bg-card">
      <div class="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <span class="flex items-center gap-1.5 font-mono text-[0.625rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
          <Gift class="h-3.5 w-3.5 text-emerald-500" :stroke-width="1.8" /> 分享奖励
        </span>
        <span
          class="rounded-md border px-1.5 py-0.5 font-mono text-[0.5625rem]"
          :class="view.shareTask && view.shareTask.claimed
            ? 'border-border text-muted-foreground'
            : 'border-lime-500/60 text-lime-700'"
        >{{ !view.shareTask ? '暂无' : (view.shareTask.claimed ? '已领取' : '可领取') }}</span>
      </div>

      <div v-if="view.shareTask" class="p-3">
        <div class="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-3">
          <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-emerald-100 to-teal-100 text-emerald-600 ring-1 ring-emerald-200">
            <Gift class="h-5 w-5" :stroke-width="1.8" />
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold">{{ view.shareTask.name }}</p>
            <p class="mt-0.5 truncate font-mono text-[0.625rem] text-muted-foreground">{{ view.shareTask.desc || '—' }}</p>
          </div>
        </div>

        <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <div
              v-for="(r, ri) in (view.shareTask.rewards || [])"
              :key="`${r.kind}-${r.asset}-${ri}`"
              class="relative grid h-11 w-11 place-items-center rounded-lg border border-border bg-muted/40"
              :title="`${r.name} ×${r.count}`"
            >
              <img v-if="r.icon && !brokenIcons[r.icon]" :src="r.icon" :alt="r.name" class="h-9 w-9 object-contain" @error="onIconError(r.icon)" />
              <component
                :is="rewardFallbackIcon(r)"
                v-else
                class="h-7 w-7"
                :class="Number(r.kind) === 1 && Number(r.asset) === 1 ? 'text-amber-500' : Number(r.kind) === 3 ? 'text-violet-500' : 'text-muted-foreground'"
                :stroke-width="1.8"
              />
              <span class="absolute -bottom-1 -right-1 rounded-full border border-border bg-card px-1 font-mono text-[0.5rem] font-bold leading-4 text-foreground shadow-sm">×{{ r.count }}</span>
            </div>
          </div>
          <Button
            :class="view.shareTask.claimed ? '' : '!bg-emerald-500 !text-white !shadow-[0_4px_14px_rgb(16_185_129/0.28)] hover:!brightness-105'"
            :disabled="view.shareTask.claimed || !canOperate || Boolean(busy)"
            @click="act('/api/game/profile/share-claim', {}, 'share')"
          >
            <Share2 class="h-3.5 w-3.5" :stroke-width="2" />
            {{ busy === 'share' ? '领取中…' : (view.shareTask.claimed ? '已领取' : '分享并领取') }}
          </Button>
        </div>
      </div>
      <div v-else class="px-3 py-10 text-center text-xs text-muted-foreground">暂无分享奖励</div>
    </div>
  </section>
</template>
