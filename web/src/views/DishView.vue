<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  ChefHat, Utensils, TrendingUp, Sparkles, X, RefreshCw, CircleAlert, Lock,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Modal from '../components/ui/Modal.vue';
import { api } from '../api';

const props = defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const dish = ref({
  slots: [], totalPortions: 0, shelfMax: 5500,
  cuisine: { id: 0, name: '' },
  bonus: null, hourly: null, remainMs: null, rateSource: 'config',
  sources: { portions: 'reply', bonus: 'config', rate: 'config' },
  dishes: [],
  slotDefs: [],
  slotCount: 0,
});
const loading = ref(false);
const busy = ref('');
const online = ref(false);
const confirmTask = ref(null);
const brokenIcons = ref({});

function iconSrc(dishId) {
  return `/caipu/${dishId}.png`;
}

function markBroken(dishId) {
  brokenIcons.value = { ...brokenIcons.value, [dishId]: true };
}

async function load(silent = true) {
  if (loading.value) return;
  loading.value = true;
  const [menuRes, resRes] = await Promise.all([
    api('/api/game/dish/menu', { auth: true }),
    api('/api/game/resources', { auth: true }),
  ]);
  loading.value = false;

  if (menuRes.status === 200 && menuRes.data.ok) {
    dish.value = menuRes.data;
  } else if (!silent) {
    emit('toast', { message: menuRes.data.message || '读取菜谱失败', error: true });
  }

  if (resRes.status === 200 && resRes.data.ok) {
    online.value = resRes.data.status === 'online';
  }
}

/** 一万以内全额显示（9999 就是 9999），超过一万按万计、保留一位小数 */
function fmtWan(value) {
  const n = Number(value) || 0;
  if (Math.abs(n) < 10000) return n.toLocaleString('zh-CN');
  return `${(n / 10000).toFixed(1)}万`;
}

function fmtNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN');
}

const dishSlots = computed(() => {
  const list = dish.value.slots || [];
  const max = Number(dish.value.shelfMax) || 5500;
  const defs = dish.value.slotDefs || [];
  const ids = defs.length ? defs.map((d) => Number(d.slotId)) : [1, 2, 3];
  for (const item of list) {
    const id = Number(item.slotId);
    if (!ids.includes(id)) ids.push(id);
  }
  ids.sort((a, b) => a - b);
  return ids.map((slotId) => {
    const hit = list.find((x) => Number(x.slotId) === slotId);
    const def = defs.find((d) => Number(d.slotId) === slotId);
    return {
      ...(hit || { slotId, dishId: 0, name: '', count: 0, max, icon: '' }),
      slotId,
      // 未达解锁等级的槽位一律锁定，避免让人以为可以上架
      unlocked: def ? Boolean(def.unlocked) : true,
      unlockLevel: def ? Number(def.unlockLevel) || 1 : 1,
    };
  });
});

const unlockedDishes = computed(() => (dish.value.dishes || []).filter((d) => d.unlocked));
const lockedDishes = computed(() => (dish.value.dishes || []).filter((d) => !d.unlocked));
const cuisineLabel = computed(() => (dish.value.cuisine && dish.value.cuisine.name) || '当前菜系');
const canOperate = computed(() => online.value && !busy.value);

/** 数据来源标签：reply/measured = 服务端回包，config = 配置表推算，local = 本地估算 */
const sourceText = computed(() => dish.value.sources || {});
const portionsFromReply = computed(() => sourceText.value.portions !== 'local');
const bonusFromReply = computed(() => sourceText.value.bonus === 'reply');
const rateFromReply = computed(() => ['measured', 'calibrated'].includes(dish.value.rateSource));

const remainText = computed(() => {
  const ms = dish.value.remainMs;
  if (ms == null || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return '—';
  const totalMin = Math.floor(Number(ms) / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m}分`;
  return m > 0 ? `${h}小时${m}分` : `${h}小时`;
});

function dishTint(id) {
  const n = Number(id) || 0;
  const hues = ['bg-accent/10', 'bg-accent/15', 'bg-foreground/5', 'bg-muted'];
  return hues[n % hues.length];
}

async function run(path, body, okText) {
  if (busy.value) return;
  busy.value = path;
  const { status, data } = await api(path, { method: 'POST', body: body || {}, auth: true });
  busy.value = '';
  if (status === 200 && data.ok) {
    if (data.menu) dish.value = { ...dish.value, ...data.menu };
    emit('toast', { message: data.message || okText });
    await load();
  } else {
    emit('toast', { message: data.message || '操作失败', error: true });
  }
}

function askClear() {
  confirmTask.value = {
    title: '清空菜单',
    desc: '会清空全部槽位的份数（菜品保留），需要重新补充食材才能继续营业。',
    okText: '确认清空',
    run: () => run('/api/game/dish/clear', {}, '已清空菜单'),
  };
}

/** 各槽缺口（份）与按 stock_cost 估算的金币消耗 */
const gaps = computed(() => {
  const max = Number(dish.value.shelfMax) || 5500;
  return dishSlots.value
    .filter((s) => s.dishId)
    .map((s) => {
      const count = Math.max(0, max - Number(s.count || 0));
      return { slotId: s.slotId, dishId: s.dishId, name: s.name, count, cost: count * (Number(s.stockCost) || 0) };
    })
    .filter((g) => g.count > 0);
});

function askAuto() {
  const emptySlots = dishSlots.value.filter((s) => s.unlocked && !s.dishId).length;
  const list = gaps.value;
  if (!list.length && !emptySlots) {
    emit('toast', { message: '所有槽位都已是满库存，无需自动添加' });
    return;
  }
  const portions = list.reduce((a, g) => a + g.count, 0);
  const cost = list.reduce((a, g) => a + g.cost, 0);
  confirmTask.value = {
    title: '自动添加',
    desc: `空槽会自动挑菜补位，然后按缺口补齐（最多 ${fmtNumber(Number(dish.value.shelfMax) || 5500)} 份/槽）。`
      + `本次共 ${fmtNumber(portions)} 份${emptySlots ? `、${emptySlots} 个空槽待选菜` : ''}，约消耗 ${fmtNumber(cost)} 金币。`,
    okText: '确认添加',
    run: () => run('/api/game/dish/auto', {}, '已自动添加'),
  };
}

function askRemove(slot) {
  if (!slot.dishId) return;
  confirmTask.value = {
    title: '移除菜品',
    desc: `将把「${slot.name}」从 ${slot.slotId} 号槽移除。`,
    okText: '确认移除',
    run: () => run('/api/game/dish/remove', { dishId: slot.dishId, slotId: slot.slotId }, '已移除'),
  };
}

function askRefill() {
  const list = gaps.value;
  if (!list.length) {
    emit('toast', { message: '所有槽位都已是满库存，无需补充', error: true });
    return;
  }
  const portions = list.reduce((a, g) => a + g.count, 0);
  const cost = list.reduce((a, g) => a + g.cost, 0);
  confirmTask.value = {
    title: '补充食材',
    desc: `会把 ${list.length} 个槽位补满到 ${fmtNumber(Number(dish.value.shelfMax) || 5500)} 份：`
      + `共 ${fmtNumber(portions)} 份，约消耗 ${fmtNumber(cost)} 金币（按每份 stock_cost 计算）。`,
    okText: '确认补充',
    run: () => run('/api/game/dish/stock', { items: list.map((g) => ({ dishId: g.dishId, count: g.count })) }, '已补充食材'),
  };
}

async function confirmRun() {
  const task = confirmTask.value;
  confirmTask.value = null;
  if (task && task.run) await task.run();
}

onMounted(() => load(false));
</script>

<template>
  <section class="min-w-0 space-y-3">
    <header class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-3.5">
      <div class="flex items-center gap-2">
        <span class="grid h-8 w-8 place-items-center rounded-lg bg-orange-500/15 text-orange-600">
          <ChefHat class="h-4.5 w-4.5" :stroke-width="1.8" />
        </span>
        <div>
          <span class="text-sm font-semibold">菜谱</span>
          <p class="font-mono text-[0.625rem] text-muted-foreground">
            {{ cuisineLabel }}菜系 · 已解锁 {{ unlockedDishes.length }} / {{ dish.dishes.length }}
          </p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <span class="flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[0.5625rem]" :class="online ? 'bg-muted/60 text-muted-foreground' : 'bg-destructive/10 text-destructive'">
          <span class="h-1.5 w-1.5 rounded-full" :class="online ? 'bg-emerald-500' : 'bg-destructive'"></span>
          {{ online ? '账号在线' : '账号离线' }}
        </span>
        <Button size="sm" variant="outline" :disabled="loading" @click="load(false)">
          <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading ? 'animate-spin' : ''" /> 刷新
        </Button>
      </div>
    </header>

    <div class="grid gap-3 lg:grid-cols-[1fr_1.05fr]">
      <!-- 今日菜单 -->
      <div class="flex flex-col overflow-hidden rounded-xl border border-border bg-card p-4">
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 font-mono text-[0.625rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
            <Utensils class="h-3.5 w-3.5 text-amber-500" :stroke-width="1.8" /> 今日菜单
          </span>
          <span class="rounded-md bg-amber-50 px-1.5 py-0.5 font-mono text-[0.625rem] text-amber-800">
            合计 <span class="font-bold tabular-nums">{{ fmtNumber(dish.totalPortions) }}</span> 份
          </span>
        </div>

        <div class="mt-3 flex flex-1 flex-col gap-2">
          <div
            v-for="slot in dishSlots"
            :key="slot.slotId"
            class="flex items-center gap-3 rounded-xl border px-3 py-2.5"
            :class="slot.unlocked ? 'border-amber-300/50 bg-gradient-to-r from-amber-50/50 to-white' : 'border-border bg-muted/30 opacity-60'"
          >
            <div class="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-amber-200/60 bg-muted/40">
              <img
                v-if="slot.dishId && !brokenIcons[slot.dishId]"
                :src="iconSrc(slot.dishId)"
                :alt="slot.name"
                class="h-full w-full object-cover"
                @error="markBroken(slot.dishId)"
              />
              <span v-else-if="slot.dishId" :class="dishTint(slot.dishId)" class="grid h-full w-full place-items-center">
                <span class="text-lg font-bold text-foreground/70">{{ (slot.name || '?').slice(0, 1) }}</span>
              </span>
              <Lock v-else-if="!slot.unlocked" class="h-4 w-4 text-muted-foreground" :stroke-width="2" />
              <span v-else class="font-mono text-[0.625rem] text-muted-foreground">空</span>
            </div>

            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-bold">
                {{ slot.dishId ? slot.name : (slot.unlocked ? '未上架菜品' : '槽位未解锁') }}
              </p>
              <p class="mt-0.5 font-mono text-[0.625rem] text-muted-foreground">
                档位 {{ slot.slotId }} · 库存
                <span class="font-bold text-foreground tabular-nums">{{ fmtNumber(slot.count) }}</span>
                / {{ fmtNumber(slot.max || dish.shelfMax) }}
              </p>
              <span
                v-if="!slot.unlocked"
                class="mt-1 inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 font-mono text-[0.5625rem] text-muted-foreground"
              >
                <Lock class="h-2.5 w-2.5" :stroke-width="2" /> 餐厅 Lv.{{ slot.unlockLevel }} 解锁
              </span>
              <span
                v-else-if="slot.dishId"
                class="mt-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-mono text-[0.5625rem] font-semibold"
                :class="slot.count > 0 ? 'bg-emerald-100/80 text-emerald-700' : 'bg-muted text-muted-foreground'"
              >{{ slot.count > 0 ? '供应中' : '已售罄' }}</span>
            </div>

            <button
              v-if="slot.dishId && slot.unlocked"
              type="button"
              class="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:border-destructive hover:text-destructive disabled:opacity-40"
              :disabled="!canOperate"
              :aria-label="`移除 ${slot.name}`"
              @click="askRemove(slot)"
            >
              <X class="h-3.5 w-3.5" :stroke-width="2.4" />
            </button>
          </div>
        </div>

        <div class="mt-3 flex flex-wrap justify-center gap-2">
          <Button
            size="sm"
            variant="outline"
            class="border-rose-300 bg-rose-100 text-black hover:border-rose-300 hover:bg-rose-200 hover:text-black"
            :disabled="!canOperate"
            @click="askClear"
          >
            清空菜单
          </Button>
          <Button
            size="sm"
            variant="outline"
            class="border-lime-300 bg-lime-100 text-black hover:border-lime-300 hover:bg-lime-200 hover:text-black"
            :disabled="!canOperate"
            @click="askRefill"
          >
            补充食材
          </Button>
          <Button
            size="sm"
            variant="outline"
            class="border-sky-300 bg-sky-100 text-black hover:border-sky-300 hover:bg-sky-200 hover:text-black"
            :disabled="!canOperate"
            @click="askAuto"
          >
            <Sparkles class="h-3 w-3" :stroke-width="2" /> 自动添加
          </Button>
        </div>
      </div>

      <!-- 加成与收益 -->
      <div class="flex flex-col overflow-hidden rounded-xl border border-border bg-card p-4">
        <span class="flex items-center gap-1.5 font-mono text-[0.625rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
          <TrendingUp class="h-3.5 w-3.5 text-orange-500" :stroke-width="1.8" /> 餐厅加成
        </span>

        <div class="mt-3 grid grid-cols-2 gap-2">
          <div class="rounded-lg border border-amber-200/60 bg-gradient-to-br from-amber-50 to-white px-3 py-2">
            <p class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
              菜品金币加成
            </p>
            <p class="mt-1 font-display text-lg font-bold leading-none tabular-nums text-orange-500">
              {{ dish.bonus ? `${dish.bonus.coinPercent >= 0 ? '+' : ''}${dish.bonus.coinPercent}%` : '—' }}
            </p>
          </div>
          <div class="rounded-lg border border-amber-200/60 bg-gradient-to-br from-amber-50 to-white px-3 py-2">
            <p class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
              菜品经验加成
            </p>
            <p class="mt-1 font-display text-lg font-bold leading-none tabular-nums">
              {{ dish.bonus ? `${dish.bonus.expPercent >= 0 ? '+' : ''}${dish.bonus.expPercent}%` : '—' }}
            </p>
          </div>
        </div>

        <div class="mt-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5">
          <p class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">
            每小时预估收益
          </p>
          <div class="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span class="flex items-baseline gap-1">
              <span class="font-display text-lg font-bold leading-none tabular-nums text-orange-500">{{ dish.hourly ? fmtWan(dish.hourly.coin) : '—' }}</span>
              <span class="text-[0.625rem] text-muted-foreground">金币</span>
            </span>
            <span class="flex items-baseline gap-1">
              <span class="font-display text-lg font-bold leading-none tabular-nums">{{ dish.hourly ? fmtWan(dish.hourly.exp) : '—' }}</span>
              <span class="text-[0.625rem] text-muted-foreground">经验</span>
            </span>
          </div>
        </div>

        <div class="mt-2 flex items-center justify-between rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5">
          <span class="font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-muted-foreground">剩余经营时间</span>
          <span class="font-display text-base font-bold leading-none tabular-nums">{{ remainText }}</span>
        </div>

      </div>
    </div>

    <!-- 菜系菜谱 -->
    <div class="overflow-hidden rounded-xl border border-border bg-card">
      <header class="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-gradient-to-r from-amber-100/70 via-orange-100/40 to-rose-100/40 px-4 py-2.5">
        <div class="flex items-center gap-2">
          <span class="grid h-7 w-7 place-items-center rounded-lg bg-orange-500/15 text-orange-600">
            <ChefHat class="h-4 w-4" :stroke-width="1.8" />
          </span>
          <span class="text-sm font-semibold">{{ cuisineLabel }}菜系</span>
        </div>
        <span class="rounded-md bg-amber-50 px-1.5 py-0.5 font-mono text-[0.625rem] text-amber-800">
          已解锁 <span class="font-bold tabular-nums">{{ unlockedDishes.length }}</span>
          <template v-if="lockedDishes.length"> · 待解锁 {{ lockedDishes.length }}</template>
        </span>
      </header>

      <div class="grid grid-cols-[repeat(auto-fill,minmax(66px,1fr))] gap-2 p-3">
        <div
          v-for="item in dish.dishes"
          :key="item.dishId"
          class="min-w-0 overflow-hidden rounded-lg border transition-all"
          :class="item.unlocked ? 'border-amber-300/50 bg-gradient-to-b from-amber-50/60 to-white' : 'border-border/60 bg-muted/30 opacity-45 grayscale'"
        >
          <div class="relative grid aspect-square w-full place-items-center overflow-hidden bg-muted/40">
            <span class="absolute left-0 top-0 z-10 rounded-br-md px-1 font-mono text-[0.5rem] font-bold leading-4" :class="item.unlocked ? 'bg-rose-500 text-white' : 'bg-card/90 text-muted-foreground'">
              {{ item.level }}
            </span>
            <img
              v-if="!brokenIcons[item.dishId]"
              :src="iconSrc(item.dishId)"
              :alt="item.name"
              class="h-full w-full object-cover"
              @error="markBroken(item.dishId)"
            />
            <span v-else class="font-display text-sm font-bold text-foreground/60">{{ item.name.slice(0, 1) }}</span>
          </div>
          <p class="truncate px-0.5 py-1 text-center text-[0.5625rem] leading-tight" :class="item.unlocked ? 'font-medium' : 'text-muted-foreground'">{{ item.name }}</p>
        </div>
      </div>
    </div>

    <Modal
      :open="Boolean(confirmTask)"
      :title="confirmTask ? confirmTask.title : ''"
      width="max-w-sm"
      @close="confirmTask = null"
    >
      <p class="text-[0.8125rem] leading-relaxed text-muted-foreground">{{ confirmTask ? confirmTask.desc : '' }}</p>
      <template #footer>
        <Button variant="ghost" @click="confirmTask = null">取消</Button>
        <Button :disabled="Boolean(busy)" @click="confirmRun">
          {{ busy ? '处理中…' : (confirmTask ? confirmTask.okText : '确认') }}
        </Button>
      </template>
    </Modal>
  </section>
</template>
