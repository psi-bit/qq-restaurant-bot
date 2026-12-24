<script setup>
import { ref, computed, onMounted, watch, nextTick } from 'vue';
import {
  BookMarked, RefreshCw, CircleAlert, Lock, Check, Sparkles, Package, Gift,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import { api } from '../api';

const props = defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const view = ref({
  groups: [], currentId: 0, level: 1, learnedCount: 0, totalDishes: 0, totalUnlocked: 0, totalPoints: 0,
});
const activeId = ref(0);
const loading = ref(false);
const error = ref('');
const brokenIcons = ref({});
const tierStrip = ref(null);
const nextTierEl = ref(null);
const claiming = ref(false);
const online = ref(false);
/** 领取按钮：游戏账号在线 + 有可领档位 + 不在提交中 */
const canOperate = computed(() => online.value && !claiming.value);

const groups = computed(() => view.value.groups || []);
const group = computed(() => groups.value.find((g) => g.id === activeId.value) || groups.value[0] || null);
const dishes = computed(() => (group.value ? group.value.dishes : []));

// 解锁的排前面、未解锁的排后面；各自按解锁等级从低到高
const sortedDishes = computed(() => {
  const list = dishes.value.slice();
  return list.sort((a, b) => (b.learned - a.learned) || (a.requiredLevel - b.requiredLevel) || (a.dishId - b.dishId));
});

const reachedTiers = computed(() => (group.value ? group.value.tiers.filter((t) => t.reached) : []));
const pendingTiers = computed(() => (group.value ? group.value.tiers.filter((t) => !t.reached) : []));

function fmtNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—';
}

async function load(silent = true) {
  if (loading.value) return;
  loading.value = true;
  const [dexRes, resRes] = await Promise.all([
    api('/api/game/dex', { auth: true }),
    api('/api/game/resources', { auth: true }),
  ]);
  const { status, data } = dexRes;
  if (resRes.status === 200 && resRes.data.ok) online.value = resRes.data.status === 'online';
  loading.value = false;
  if (status === 200 && data.ok) {
    error.value = '';
    const { ok, message, ...rest } = data;
    view.value = rest;
    if (!activeId.value || !rest.groups.some((g) => g.id === activeId.value)) {
      activeId.value = rest.currentId || (rest.groups[0] && rest.groups[0].id) || 0;
    }
    scrollToNext();
    return;
  }
  error.value = data.message || '图鉴数据加载失败';
  if (!silent) emit('toast', { message: error.value, error: true });
}

function scrollToNext() {
  nextTick(() => {
    if (nextTierEl.value && nextTierEl.value.scrollIntoView) {
      nextTierEl.value.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  });
}

function pick(id) {
  if (activeId.value === id) return;
  activeId.value = id;
  scrollToNext();
}

function rewardLabel(reward) {
  // 永久生效的加成道具没有数量，别显示 ×0
  if (!reward.count) return reward.name;
  return `${reward.name}×${fmtNumber(reward.count)}`;
}

const rewardIconsBroken = ref({});
function rewardIcon(r) {
  return r.icon && !rewardIconsBroken[r.icon] ? r.icon : null;
}

// 菜系简称（图鉴卡右上角徽章用）
const CUISINE_SHORT = {
  dong: '东', chuan: '川', yue: '粤', min: '闽', jiang: '江', zhe: '浙',
  xi: '西', lu: '鲁', xiang: '湘', west: '西餐', dessert: '甜', bbq: '烧', hotpot: '锅',
};
function cuisineShort(c) {
  return CUISINE_SHORT[c] || (c ? c.slice(0, 1).toUpperCase() : '');
}

/** 领取单个档位 / 一键领取当前菜系全部可领档位 */
async function claim(stage, all = false) {
  if (!group.value || claiming.value) return;
  claiming.value = true;
  const { status, data } = await api('/api/game/dex/claim', {
    method: 'POST',
    auth: true,
    body: { familyId: group.value.familyId, stage, all },
  });
  claiming.value = false;
  if (status === 200 && data.ok) {
    const { ok, message, ...rest } = data;
    view.value = rest.dex || view.value;
    emit('toast', { message: message || '已领取' });
    scrollToNext();
    return;
  }
  emit('toast', { message: data.message || '领取失败', error: true });
}

watch(activeId, () => scrollToNext());
onMounted(() => load(false));
</script>

<template>
  <section class="min-w-0 space-y-3">
    <!-- 顶部：总量 + 刷新 -->
    <header class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
      <div class="flex flex-wrap items-center gap-3">
        <span class="grid h-8 w-8 place-items-center rounded-lg bg-amber-500/15 text-amber-600">
          <BookMarked class="h-4.5 w-4.5" :stroke-width="1.8" />
        </span>
        <div class="flex items-center gap-2">
          <span class="text-sm font-semibold">菜品图鉴</span>
          <span class="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.5625rem] text-muted-foreground">
            已解锁 <span class="font-bold text-foreground tabular-nums">{{ fmtNumber(view.totalUnlocked) }}</span>
            / {{ fmtNumber(view.totalDishes) }}
          </span>
        </div>
        <span class="flex items-center gap-1 rounded-lg border border-amber-300/60 bg-amber-50 px-2 py-1 font-mono text-[0.625rem] text-amber-800">
          <Sparkles class="h-3 w-3 text-amber-600" :stroke-width="2" />
          总图鉴分 <span class="font-bold tabular-nums">{{ fmtNumber(view.totalPoints) }}</span>
        </span>
        <span class="font-mono text-[0.625rem] text-muted-foreground">餐厅 Lv.{{ view.level }}</span>
      </div>
      <div class="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          class="border-lime-300 bg-lime-100 text-black hover:border-lime-300 hover:bg-lime-200 hover:text-black disabled:border-border disabled:bg-muted disabled:text-muted-foreground"
          :disabled="!canOperate || !group || !group.claimableCount"
          :title="group && group.dexKnown ? `当前菜系 ${group.claimableCount} 档可领取` : '等待图鉴进度回包'"
          @click="claim(0, true)"
        >
          <Gift class="h-3 w-3" :stroke-width="2" /> 一键领取
          <span v-if="view.claimableTotal" class="font-mono text-[0.5625rem]">（{{ view.claimableTotal }}）</span>
        </Button>
        <Button size="sm" variant="outline" :disabled="loading" @click="load(false)">
          <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading ? 'animate-spin' : ''" /> 刷新
        </Button>
      </div>
    </header>

    <div v-if="error" class="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive">
      <CircleAlert class="h-4 w-4 shrink-0" /> {{ error }}
    </div>

    <!-- 菜系切换 -->
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
      <button
        v-for="g in groups"
        :key="g.id"
        type="button"
        class="group flex flex-col items-start gap-1 rounded-xl border px-3 py-2 text-left transition-all duration-200 ease-out-quart"
        :class="activeId === g.id
          ? 'border-amber-400 bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-[0_2px_10px_rgb(245_158_11/0.3)]'
          : (g.unlocked ? 'border-border bg-card hover:border-amber-300/60 hover:bg-amber-50/50' : 'border-border/60 bg-muted/40 text-muted-foreground hover:bg-muted')"
        @click="pick(g.id)"
      >
        <span class="flex w-full items-center justify-between gap-1">
          <span class="truncate text-[0.8125rem] font-semibold">{{ g.name }}</span>
          <span
            class="shrink-0 font-mono text-[0.5rem]"
            :class="activeId === g.id ? 'text-white/80' : (g.unlocked ? 'text-amber-600' : 'text-muted-foreground')"
          >{{ g.unlocked }}/{{ g.total }}</span>
        </span>
        <span
          class="h-1 w-full overflow-hidden rounded-full"
          :class="activeId === g.id ? 'bg-white/25' : 'bg-muted'"
        >
          <span
            class="block h-full rounded-full transition-[width] duration-300"
            :class="activeId === g.id ? 'bg-white' : 'bg-amber-500'"
            :style="{ width: `${g.percent}%` }"
          />
        </span>
      </button>
    </div>

    <template v-if="group">
      <!-- 图鉴分 + 档位奖励 -->
      <div class="overflow-hidden rounded-xl border border-border bg-card">
        <div class="flex flex-wrap items-end justify-between gap-3 border-b border-border bg-gradient-to-r from-amber-100/70 via-orange-100/40 to-rose-100/40 px-4 py-3">
          <div class="flex items-end gap-3">
            <div>
              <p class="font-mono text-[0.5625rem] uppercase tracking-[0.1em] text-muted-foreground">{{ group.name }} · 图鉴分</p>
              <p class="mt-0.5 flex items-baseline gap-1.5">
                <span class="text-3xl font-extrabold leading-none tabular-nums">{{ fmtNumber(group.points) }}</span>
                <span class="font-mono text-[0.6875rem] text-muted-foreground">/ {{ fmtNumber(group.maxPoints) }}</span>
              </p>
            </div>
            <div class="flex flex-col gap-1 pb-0.5">
              <span class="flex items-center gap-1 font-mono text-[0.625rem] text-muted-foreground">
                <Check class="h-3 w-3 text-emerald-600" :stroke-width="2.2" />
                已达成 {{ group.maxStage }} / {{ group.totalStages }} 档
              </span>
              <span v-if="group.next" class="flex items-center gap-1 font-mono text-[0.625rem]">
                <Sparkles class="h-3 w-3 text-accent" :stroke-width="2" />
                下一档 <span class="font-bold tabular-nums">{{ group.next.need }}</span> 分，还差
                <span class="font-bold tabular-nums text-accent">{{ group.nextGap }}</span> 分
              </span>
              <span v-else class="font-mono text-[0.625rem] text-emerald-600">所有档位已达成</span>
            </div>
          </div>
          <div class="font-mono text-[0.625rem] text-muted-foreground">
            解锁 {{ group.unlocked }} / {{ group.total }} 道 · 每道 {{ dishes[0] ? dishes[0].points : 5 }} 分
          </div>
        </div>

        <!-- 进度条 + 档位刻度 -->
        <div class="px-4 pb-2 pt-6">
          <div class="relative h-2.5 border border-border bg-muted">
            <div
              class="h-full bg-gradient-to-r from-emerald-400 via-accent to-rose-400 transition-[width] duration-500"
              :style="{ width: `${Math.min(100, group.percent)}%` }"
            />
            <span
              v-for="t in group.tiers"
              :key="`tick-${t.stage}`"
              class="absolute top-0 h-full w-px"
              :class="t.reached ? 'bg-foreground/50' : 'bg-foreground/15'"
              :style="{ left: `${t.ratio}%` }"
              :title="`${t.need} 分`"
            />
            <span
              v-if="group.next"
              class="absolute -top-1 h-[calc(100%+8px)] w-0.5 bg-accent"
              :style="{ left: `${group.next.ratio}%` }"
            />
          </div>
        </div>

        <!-- 档位奖励：横向滚动，达成的实心、下一档高亮 -->
        <div ref="tierStrip" class="flex gap-2 overflow-x-auto px-4 pb-4 pt-1">
          <div
            v-for="t in reachedTiers"
            :key="`reached-${t.stage}`"
            class="flex w-[92px] shrink-0 flex-col items-center gap-1 border border-emerald-500/50 bg-emerald-50/60 px-2 py-2"
            :title="`第 ${t.stage} 档 · ${t.need} 分`"
          >
            <span class="flex items-center gap-1">
              <span
                v-for="(r, i) in t.rewards"
                :key="i"
              >
                <img
                  v-if="rewardIcon(r)"
                  :src="rewardIcon(r)"
                  :alt="r.name"
                  class="h-9 w-9 object-contain drop-shadow-sm"
                  @error="rewardIconsBroken[r.icon] = true"
                />
                <span
                  v-else
                  class="grid h-9 w-9 place-items-center border border-emerald-600/60 bg-white font-mono text-[0.5rem] font-bold text-emerald-700"
                >{{ r.short }}</span>
              </span>
            </span>
            <span class="font-mono text-[0.5625rem] tabular-nums text-emerald-700">{{ t.need }} 分</span>
            <span class="w-full truncate text-center text-[0.5rem] text-muted-foreground">
              {{ t.rewards.map(rewardLabel).join(' / ') }}
            </span>
            <button
              type="button"
              class="w-full border px-1 py-0.5 font-mono text-[0.5625rem] transition-colors"
              :class="t.claimable && canOperate
                ? 'border-lime-500 bg-lime-400 text-black hover:bg-lime-500'
                : 'border-border bg-muted text-muted-foreground cursor-not-allowed'"
              :disabled="!t.claimable || !canOperate"
              @click="claim(t.stage)"
            >{{ t.claimed ? '已领取' : (t.claimable ? '领取' : '未达成') }}</button>
          </div>

          <div
            v-if="group.next"
            ref="nextTierEl"
            class="flex w-[92px] shrink-0 flex-col items-center gap-1 border-2 border-accent bg-accent/10 px-2 py-2"
            :title="`第 ${group.next.stage} 档 · ${group.next.need} 分`"
          >
            <span class="flex items-center gap-1">
              <span
                v-for="(r, i) in group.next.rewards"
                :key="i"
              >
                <img
                  v-if="rewardIcon(r)"
                  :src="rewardIcon(r)"
                  :alt="r.name"
                  class="h-9 w-9 object-contain drop-shadow-sm"
                  @error="rewardIconsBroken[r.icon] = true"
                />
                <span
                  v-else
                  class="grid h-9 w-9 place-items-center border border-accent/60 bg-card font-mono text-[0.5rem] font-bold text-accent"
                >{{ r.short }}</span>
              </span>
            </span>
            <span class="font-mono text-[0.5625rem] font-bold tabular-nums text-accent">{{ group.next.need }} 分</span>
            <span class="w-full truncate text-center text-[0.5rem] text-muted-foreground">
              {{ group.next.rewards.map(rewardLabel).join(' / ') }}
            </span>
            <button
              type="button"
              class="w-full border border-border bg-muted px-1 py-0.5 font-mono text-[0.5625rem] text-muted-foreground cursor-not-allowed"
              disabled
            >未达成</button>
          </div>

          <div
            v-for="t in pendingTiers.filter((x) => !group.next || x.stage !== group.next.stage)"
            :key="`pending-${t.stage}`"
            class="flex w-[92px] shrink-0 flex-col items-center gap-1 border border-border bg-muted/40 px-2 py-2 opacity-80"
            :title="`第 ${t.stage} 档 · ${t.need} 分`"
          >
            <span class="flex items-center gap-1">
              <span
                v-for="(r, i) in t.rewards"
                :key="i"
              >
                <img
                  v-if="rewardIcon(r)"
                  :src="rewardIcon(r)"
                  :alt="r.name"
                  class="h-9 w-9 object-contain opacity-90 drop-shadow-sm"
                  @error="rewardIconsBroken[r.icon] = true"
                />
                <span
                  v-else
                  class="grid h-9 w-9 place-items-center border border-border bg-card font-mono text-[0.5rem] font-bold text-muted-foreground"
                >{{ r.short }}</span>
              </span>
            </span>
            <span class="font-mono text-[0.5625rem] tabular-nums text-muted-foreground">{{ t.need }} 分</span>
            <span class="w-full truncate text-center text-[0.5rem] text-muted-foreground/80">
              {{ t.rewards.map(rewardLabel).join(' / ') }}
            </span>
            <button
              type="button"
              class="w-full border border-border bg-muted px-1 py-0.5 font-mono text-[0.5625rem] text-muted-foreground cursor-not-allowed"
              disabled
            >未达成</button>
          </div>
        </div>
      </div>

      <!-- 菜品网格 -->
      <div class="overflow-hidden rounded-xl border border-border bg-card">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <div class="flex items-center gap-2">
            <span class="text-sm font-semibold">{{ group.name }}</span>
            <span class="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.625rem] text-muted-foreground">
              解锁 {{ group.unlocked }} / {{ group.total }} 道
            </span>
          </div>
          <span class="flex items-center gap-3 font-mono text-[0.5625rem] text-muted-foreground">
            <span class="flex items-center gap-1"><span class="h-2.5 w-2.5 rounded border border-border bg-card" /> 已解锁</span>
            <span class="flex items-center gap-1"><span class="h-2.5 w-2.5 rounded border border-border bg-muted" /> 未解锁</span>
          </span>
        </div>

        <div class="grid grid-cols-4 gap-2 p-3 sm:grid-cols-6 lg:grid-cols-8 2xl:grid-cols-10">
          <div
            v-for="d in sortedDishes"
            :key="d.dishId"
            class="group flex min-w-0 flex-col overflow-hidden rounded-lg border transition-all"
            :class="d.learned
              ? 'border-amber-300/60 bg-gradient-to-b from-amber-50/70 to-white hover:border-amber-400 hover:shadow-sm'
              : 'border-border/60 bg-muted/30'"
            :title="`${d.name} · 解锁等级 ${d.requiredLevel} · 售价 ${d.sellPrice} · ${d.points} 分`"
          >
            <div class="relative aspect-square w-full overflow-hidden bg-muted/40">
              <img
                v-if="!brokenIcons[d.dishId]"
                :src="d.icon"
                :alt="d.name"
                class="h-full w-full object-cover transition-all duration-300"
                :class="d.learned ? '' : 'opacity-35 grayscale'"
                loading="lazy"
                @error="brokenIcons[d.dishId] = true"
              />
              <span
                v-else
                class="grid h-full w-full place-items-center font-display text-sm font-bold"
                :class="d.learned ? 'text-muted-foreground' : 'text-muted-foreground/40'"
              >{{ (d.name || '?').slice(0, 1) }}</span>

              <!-- 左上角解锁等级 -->
              <span
                class="absolute left-0 top-0 rounded-br-md px-1 font-mono text-[0.5rem] font-bold leading-4"
                :class="d.learned
                  ? 'bg-rose-500 text-white'
                  : 'bg-card/90 text-muted-foreground'"
              >{{ d.requiredLevel }}级</span>

              <!-- 右上角菜系徽章 -->
              <span
                v-if="d.cuisine"
                class="absolute right-0 top-0 grid h-4 min-w-4 place-items-center rounded-bl-md px-0.5 font-mono text-[0.5rem] font-bold leading-4"
                :class="d.learned ? 'bg-emerald-500 text-white' : 'bg-muted text-muted-foreground'"
              >{{ cuisineShort(d.cuisine) }}</span>

              <!-- 未解锁蒙层 -->
              <span
                v-if="!d.learned"
                class="absolute inset-0 grid place-items-center bg-background/20"
              >
                <Lock class="h-3.5 w-3.5 text-muted-foreground" :stroke-width="2" />
              </span>

              <span
                v-if="d.learned"
                class="absolute bottom-0 right-0 grid h-4 w-4 place-items-center rounded-tl-md bg-emerald-500 text-white"
                title="已解锁"
              >
                <Check class="h-2.5 w-2.5" :stroke-width="3" />
              </span>
            </div>

            <!-- 底部名称条 -->
            <div
              class="flex w-full items-center justify-center px-1 py-1 text-center text-[0.625rem] leading-4"
              :class="d.learned ? 'bg-gradient-to-r from-amber-500 to-orange-500 font-semibold text-white' : 'text-muted-foreground'"
            >
              <span class="truncate">{{ d.name }}</span>
            </div>
          </div>
        </div>

        <footer class="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 font-mono text-[0.5625rem] text-muted-foreground">
          <span>按解锁等级排序 · 已解锁的排前面</span>
          <span class="flex items-center gap-1">
            <Package class="h-3 w-3" :stroke-width="1.8" />
            图鉴分 = 已解锁菜品 × 每道分值
          </span>
        </footer>
      </div>
    </template>

    <div v-else-if="!loading" class="border border-dashed border-border px-5 py-16 text-center text-xs text-muted-foreground">
      没有读到图鉴配置，请刷新重试
    </div>
  </section>
</template>
