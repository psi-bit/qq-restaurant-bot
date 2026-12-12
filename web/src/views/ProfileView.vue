<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  UserRound, RefreshCw, CircleAlert, Check, Star, Sparkles, Gift, Lock, TrendingUp,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const view = ref({
  uid: '', level: 1, exp: 0, expNeed: 0, expPercent: 0,
  star: 0, decorLevel: 0, decorValue: 0, decorNext: null, decorPercent: 0,
  daily: [], growth: [], unlocks: [], starConditions: [], starEffects: [],
});
const loading = ref(false);
const busy = ref('');
const online = ref(false);
const error = ref('');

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

function rewardText(rewards) {
  return (rewards || []).map((r) => `${r.name}×${fmt(r.count)}`).join(' / ') || '—';
}

function taskStateText(t) {
  if (t.claimed) return '已领取';
  if (t.claimable) return '可领取';
  return `${fmt(t.progress)}/${fmt(t.target)}`;
}

onMounted(() => load(false));
</script>

<template>
  <section class="min-w-0 space-y-3">
    <header class="flex flex-wrap items-center justify-between gap-3 border border-border bg-card px-4 py-3">
      <div class="flex flex-wrap items-center gap-3">
        <div class="flex items-center gap-2">
          <UserRound class="h-4 w-4 text-accent" :stroke-width="1.8" />
          <span class="text-sm font-semibold">个人中心</span>
        </div>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          UID <span class="font-bold text-foreground tabular-nums">{{ view.uid || '—' }}</span>
        </span>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          {{ view.name || '—' }} · 餐厅 Lv.{{ view.level }} · {{ view.star }}★
        </span>
      </div>
      <Button size="sm" variant="outline" :disabled="loading" @click="load(false)">
        <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading ? 'animate-spin' : ''" /> 刷新
      </Button>
    </header>

    <div v-if="error" class="flex items-center gap-2 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive">
      <CircleAlert class="h-4 w-4 shrink-0" /> {{ error }}
    </div>

    <!-- 个人信息卡片 -->
    <div class="border border-border bg-card">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <span class="flex items-center gap-1.5 font-mono text-[0.625rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
          <UserRound class="h-3.5 w-3.5" :stroke-width="1.8" /> 个人信息
        </span>
        <span class="font-mono text-[0.5625rem] text-muted-foreground">
          {{ online ? '账号在线' : '账号离线，操作不可用' }}
        </span>
      </div>

      <div class="grid gap-3 p-3 lg:grid-cols-2">
        <!-- 餐厅升级 -->
        <div class="flex flex-col border border-border">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-2">
            <span class="flex items-center gap-1.5 text-xs font-semibold">
              <TrendingUp class="h-3.5 w-3.5 text-accent" :stroke-width="2" /> 餐厅升级
            </span>
            <span class="font-mono text-[0.625rem] font-bold tabular-nums text-accent">Lv.{{ view.level }}</span>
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

            <div class="border border-border/70 bg-muted/30 px-3 py-2">
              <p class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
                升至 Lv.{{ view.nextLevel || view.level }} 解锁
              </p>
              <div v-if="view.unlocks && view.unlocks.length" class="mt-1.5 flex flex-wrap gap-1">
                <span
                  v-for="(u, i) in view.unlocks"
                  :key="i"
                  class="border border-accent/40 bg-card px-1.5 py-0.5 font-mono text-[0.5625rem] text-foreground"
                  :title="u.tip"
                >{{ u.text }}</span>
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
        <div class="flex flex-col border border-border">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-2">
            <span class="flex items-center gap-1.5 text-xs font-semibold">
              <Star class="h-3.5 w-3.5 text-accent" :stroke-width="2" /> 餐厅升星
            </span>
            <span class="flex items-center gap-0.5 font-mono text-[0.625rem] font-bold tabular-nums text-accent">
              <Star v-for="n in view.star" :key="n" class="h-3 w-3 fill-accent" :stroke-width="1.6" />
              {{ view.star }}★
            </span>
          </div>

          <div class="flex flex-1 flex-col gap-3 p-3">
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

            <div class="border border-border/70 bg-muted/30 px-3 py-2">
              <p class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
                升至 {{ view.nextStar || view.star }}★ 条件
              </p>
              <div class="mt-1.5 grid gap-1">
                <div
                  v-for="(c, i) in view.starConditions"
                  :key="i"
                  class="flex items-center justify-between gap-2 font-mono text-[0.625rem]"
                  :class="c.ok ? 'text-emerald-600' : 'text-destructive'"
                >
                  <span class="flex items-center gap-1">
                    <Check v-if="c.ok" class="h-3 w-3" :stroke-width="2.2" />
                    <Lock v-else class="h-3 w-3" :stroke-width="2" />
                    {{ c.label }}
                  </span>
                  <span class="tabular-nums">{{ fmt(c.current) }} / {{ fmt(c.need) }}</span>
                </div>
                <p v-if="!view.starConditions || !view.starConditions.length" class="text-[0.625rem] text-muted-foreground">已达最高星级</p>
              </div>
              <div v-if="view.starEffects && view.starEffects.length" class="mt-2 flex flex-wrap gap-1 border-t border-border/60 pt-2">
                <span
                  v-for="(e, i) in view.starEffects"
                  :key="i"
                  class="border border-accent/40 bg-card px-1.5 py-0.5 font-mono text-[0.5625rem]"
                >{{ e }}</span>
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

    <!-- 任务总览卡片 -->
    <div class="border border-border bg-card">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <span class="flex items-center gap-1.5 font-mono text-[0.625rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
          <Sparkles class="h-3.5 w-3.5" :stroke-width="1.8" /> 任务总览
        </span>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          当前可领取
          <span class="font-bold tabular-nums" :class="claimableTotal ? 'text-accent' : 'text-foreground'">{{ claimableTotal }}</span>
          个 · 已领取 {{ view.claimedCount || 0 }}
        </span>
      </div>

      <div class="grid gap-3 p-3 lg:grid-cols-2">
        <div v-for="panel in [
          { key: 'growth', title: '成长任务', list: view.growth, count: view.growthClaimable },
          { key: 'daily', title: '每日任务', list: view.daily, count: view.dailyClaimable },
        ]" :key="panel.key" class="flex min-w-0 flex-col gap-3">
          <div class="flex flex-col border border-border">
          <div class="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-2">
            <span class="text-xs font-semibold">{{ panel.title }}</span>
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
            class="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2 last:border-b-0"
          >
            <div class="min-w-[9rem] flex-1">
              <p class="truncate text-xs font-medium">{{ t.name }}</p>
              <p class="truncate font-mono text-[0.5625rem] text-muted-foreground">
                {{ t.desc || taskStateText(t) }}
              </p>
            </div>
            <div class="flex min-w-[7rem] flex-col items-end gap-1">
              <span class="flex items-center gap-1 font-mono text-[0.5625rem] text-muted-foreground">
                <img v-if="t.rewards[0] && t.rewards[0].icon" :src="t.rewards[0].icon" alt="" class="h-4 w-4 object-contain" />
                <Gift v-else class="h-3 w-3" :stroke-width="2" />
                {{ rewardText(t.rewards) }}
              </span>
              <button
                type="button"
                class="border px-2 py-0.5 font-mono text-[0.5625rem] transition-colors"
                :class="t.claimable && canOperate
                  ? 'border-lime-500 bg-lime-400 text-black hover:bg-lime-500'
                  : 'cursor-not-allowed border-border bg-muted text-muted-foreground'"
                :disabled="!t.claimable || !canOperate || Boolean(busy)"
                @click="act('/api/game/profile/task-claim', { taskId: t.taskId }, t.taskId)"
              >{{ t.claimed ? '已领取' : (t.claimable ? '领取' : '未完成') }}</button>
            </div>
          </div>
          </div>

          <!-- 分享奖励：单独一张卡片，放在成长任务下面 -->
          <div v-if="panel.key === 'growth'" class="flex flex-col border border-border">
            <div class="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-2">
              <span class="flex items-center gap-1.5 text-xs font-semibold">
                <Gift class="h-3.5 w-3.5 text-accent" :stroke-width="2" /> 分享奖励
              </span>
              <span
                class="border px-1.5 py-px font-mono text-[0.5rem]"
                :class="view.shareTask && view.shareTask.claimed
                  ? 'border-border text-muted-foreground'
                  : 'border-lime-500/60 text-lime-700'"
              >{{ !view.shareTask ? '暂无' : (view.shareTask.claimed ? '已领取' : '可领取') }}</span>
            </div>

            <div v-if="view.shareTask" class="flex flex-wrap items-center gap-2 px-3 py-3">
              <div class="min-w-[9rem] flex-1">
                <p class="truncate text-xs font-medium">{{ view.shareTask.name }}</p>
                <p class="truncate font-mono text-[0.5625rem] text-muted-foreground">{{ view.shareTask.desc }}</p>
              </div>
              <div class="flex min-w-[7rem] flex-col items-end gap-1">
                <span class="flex items-center gap-1 font-mono text-[0.5625rem] text-muted-foreground">
                  <Gift class="h-3 w-3" :stroke-width="2" /> {{ rewardText(view.shareTask.rewards) }}
                </span>
                <button
                  type="button"
                  class="border px-2 py-0.5 font-mono text-[0.5625rem] transition-colors"
                  :class="!view.shareTask.claimed && canOperate
                    ? 'border-sky-400 bg-sky-100 text-black hover:bg-sky-200'
                    : 'cursor-not-allowed border-border bg-muted text-muted-foreground'"
                  :disabled="view.shareTask.claimed || !canOperate || Boolean(busy)"
                  @click="act('/api/game/profile/share-claim', {}, 'share')"
                >{{ busy === 'share' ? '领取中…' : (view.shareTask.claimed ? '已领取' : '分享并领取') }}</button>
              </div>
            </div>
            <div v-else class="px-3 py-6 text-center text-xs text-muted-foreground">暂无分享奖励</div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
