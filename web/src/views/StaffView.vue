<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  BriefcaseBusiness, Store, Search, RefreshCw, CircleAlert, ArrowUpDown,
  CalendarClock, ChefHat, HandPlatter,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const TABS = [
  { id: 'market', label: '人才市场', icon: Store },
  { id: 'room', label: '雇员室', icon: BriefcaseBusiness },
];

const view = ref({
  market: [], room: [], capacity: null, level: 1,
  friendCount: 0, friendsAt: null, sources: {},
});
const tab = ref('market');
const loading = ref(false);
const busy = ref('');
const online = ref(false);
const query = ref('');
const marketSort = ref('level');
const roomSort = ref('expire');
/** uid → 1(厨师) / 2(服务员) */
const picked = ref(new Map());
/** 头像加载失败的行，回退成首字 */
const broken = ref({});

const MARKET_SORTS = [
  { id: 'level', label: '按等级' },
  { id: 'coin', label: '按金币加成' },
];
const ROOM_SORTS = [
  { id: 'expire', label: '按合同时长' },
  { id: 'coin', label: '按金币加成' },
  { id: 'level', label: '按餐厅等级' },
];

function fmtNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN');
}

function remainText(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '已到期';
  const totalMin = Math.floor(n / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m}分`;
  return m > 0 ? `${h}小时${m}分` : `${h}小时`;
}

const online$ = computed(() => online.value);
const canOperate = computed(() => online.value && !busy.value);

async function load(silent = true) {
  if (loading.value) return;
  loading.value = true;
  const [staffRes, resRes] = await Promise.all([
    api('/api/game/staff', { auth: true }),
    api('/api/game/resources', { auth: true }),
  ]);
  loading.value = false;

  if (staffRes.status === 200 && staffRes.data.ok) {
    const { accountId, ok, message, ...rest } = staffRes.data;
    view.value = { ...view.value, ...rest };
  } else if (!silent) {
    emit('toast', { message: staffRes.data.message || '读取员工数据失败', error: true });
  }
  if (resRes.status === 200 && resRes.data.ok) online.value = resRes.data.status === 'online';
}

async function refreshAll() {
  // 人才市场/雇员室的好友名与雇佣状态来自好友名单，在线时先向游戏重拉一次再读视图
  if (online.value && !busy.value) {
    await api('/api/game/friends/refresh', { method: 'POST', body: {}, auth: true });
  }
  await load(false);
}

const filteredMarket = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = (view.value.market || []).filter((m) => !q || String(m.name || '').toLowerCase().includes(q));
  const sorted = list.slice();
  if (marketSort.value === 'coin') sorted.sort((a, b) => b.coinBp - a.coinBp || b.level - a.level);
  else sorted.sort((a, b) => b.level - a.level || b.coinBp - a.coinBp);
  return sorted;
});

const filteredRoom = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = (view.value.room || []).filter((s) => !q || String(s.name || '').toLowerCase().includes(q));
  const sorted = list.slice();
  if (roomSort.value === 'coin') sorted.sort((a, b) => b.coinBp - a.coinBp || b.level - a.level);
  else if (roomSort.value === 'level') sorted.sort((a, b) => b.level - a.level || b.coinBp - a.coinBp);
  else sorted.sort((a, b) => b.expireMs - a.expireMs);
  return sorted;
});

const pickedChef = computed(() => [...picked.value.values()].filter((v) => v === 1).length);
const pickedWaiter = computed(() => [...picked.value.values()].filter((v) => v === 2).length);
const roomIds = computed(() => (view.value.room || []).map((s) => s.id));
const capacity = computed(() => view.value.capacity || { chef: 0, waiter: 0, used: 0, total: 0 });

function togglePick(uid, job) {
  const next = new Map(picked.value);
  if (next.get(uid) === job) next.delete(uid);
  else next.set(uid, job);
  picked.value = next;
}

function sortOptions() {
  return tab.value === 'market' ? MARKET_SORTS : ROOM_SORTS;
}

function currentSort() {
  return tab.value === 'market' ? marketSort : roomSort;
}

function setSort(id) {
  if (tab.value === 'market') marketSort.value = id;
  else roomSort.value = id;
}

function switchTab(id) {
  tab.value = id;
  query.value = '';
}

async function post(path, body, okText) {
  busy.value = path;
  const { status, data } = await api(path, { method: 'POST', body: body || {}, auth: true });
  busy.value = '';
  if (status === 200 && data.ok) {
    if (data.staff) {
      const { accountId, ok, message, ...rest } = data.staff;
      view.value = { ...view.value, ...rest };
    }
    emit('toast', { message: data.message || okText });
    await load();
    return true;
  }
  emit('toast', { message: data.message || '操作失败', error: true });
  return false;
}

/** 单行确认雇佣：用该行勾选的岗位提交，成功后清掉勾选 */
async function hireOne(row) {
  const job = picked.value.get(row.uid);
  if (!job || busy.value) return;
  busy.value = 'hire';
  const { status, data } = await api('/api/game/staff/hire', {
    method: 'POST', body: { uid: row.uid, job }, auth: true,
  });
  busy.value = '';
  if (status === 200 && data.ok) {
    const next = new Map(picked.value);
    next.delete(row.uid);
    picked.value = next;
    if (data.staff) {
      const { accountId, ok, message, ...rest } = data.staff;
      view.value = { ...view.value, ...rest };
    }
    emit('toast', {
      message: data.confirmed ? `已雇佣${job === 1 ? '厨师' : '服务员'}：${row.name}` : (data.message || '雇佣未确认，请稍后刷新'),
      error: !data.confirmed,
    });
    await load();
  } else {
    emit('toast', { message: data.message || '雇佣失败', error: true });
  }
}

function setJob(staff, job) {
  if (busy.value || staff.job === job) return;
  return post('/api/game/staff/job', { ids: [staff.id], job }, `已设为${job === 1 ? '厨师' : '服务员'}`);
}

function dismiss(staff) {
  if (busy.value) return;
  return post('/api/game/staff/dismiss', { id: staff.id }, '已解雇');
}

function renew(staff) {
  if (busy.value) return;
  return post('/api/game/staff/renew', { ids: [staff.id] }, '已续约');
}

function renewAll() {
  if (busy.value || !roomIds.value.length) return;
  return post('/api/game/staff/renew', { ids: roomIds.value }, `已提交 ${roomIds.value.length} 人续约`);
}

onMounted(() => load(false));
</script>

<template>
  <section class="min-w-0 space-y-3">
    <!-- 顶部：选项卡 + 右侧动作 -->
    <header class="flex flex-wrap items-center justify-between gap-3 border border-border bg-card px-4 py-3">
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="flex items-center gap-1.5 border px-3 py-1.5 text-xs font-semibold transition-colors duration-200 ease-out-quart"
          :class="tab === t.id
            ? 'border-primary bg-primary text-white'
            : 'border-border bg-transparent text-muted-foreground hover:bg-muted'"
          @click="switchTab(t.id)"
        >
          <component :is="t.icon" class="h-3.5 w-3.5" :stroke-width="1.8" />
          {{ t.label }}
          <span
            class="font-mono text-[0.5625rem]"
            :class="tab === t.id ? 'text-background/70' : 'text-muted-foreground'"
          >{{ t.id === 'market' ? view.market.length : view.room.length }}</span>
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <span
          class="flex items-center gap-1 font-mono text-[0.625rem]"
          :class="online$ ? 'text-muted-foreground' : 'text-destructive'"
        >
          <CircleAlert v-if="!online$" class="h-3 w-3" :stroke-width="2" />
          {{ online$ ? '账号在线' : '账号离线，操作不可用' }}
        </span>
        <template v-if="tab === 'market'">
          <span class="font-mono text-[0.5625rem] text-muted-foreground">勾选岗位后点本行「确认雇佣」</span>
        </template>
        <Button
          v-else
          size="sm"
          variant="outline"
          class="border-lime-300 bg-lime-100 text-black hover:border-lime-300 hover:bg-lime-200 hover:text-black"
          :disabled="!canOperate || !view.room.length"
          @click="renewAll"
        >
          <CalendarClock class="h-3 w-3" :stroke-width="2" /> 一键续约
        </Button>
        <Button size="sm" variant="outline" :disabled="loading" @click="refreshAll">
          <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading ? 'animate-spin' : ''" /> 刷新
        </Button>
      </div>
    </header>

    <!-- 排序 + 搜索 -->
    <div class="flex flex-wrap items-center justify-between gap-2 border border-border bg-muted/30 px-4 py-2.5">
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="flex items-center gap-1 font-mono text-[0.5625rem] uppercase tracking-[0.1em] text-muted-foreground">
          <ArrowUpDown class="h-3 w-3" :stroke-width="1.8" /> 排序
        </span>
        <button
          v-for="s in sortOptions()"
          :key="s.id"
          type="button"
          class="border px-2.5 py-1 text-[0.6875rem] transition-colors duration-200 ease-out-quart"
          :class="currentSort() === s.id
            ? 'border-primary bg-primary text-white'
            : 'border-border bg-card text-muted-foreground hover:bg-muted'"
          @click="setSort(s.id)"
        >
          {{ s.label }}
        </button>
      </div>
      <label class="flex min-w-[180px] flex-1 items-center gap-1.5 border border-border bg-card px-2.5 py-1.5 md:max-w-xs">
        <Search class="h-3.5 w-3.5 shrink-0 text-muted-foreground" :stroke-width="1.8" />
        <input
          v-model="query"
          type="search"
          class="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          placeholder="按好友名字搜索"
        />
      </label>
    </div>

    <!-- 人才市场 -->
    <div v-if="tab === 'market'" class="border border-border bg-card">
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div class="flex items-center gap-2">
          <Store class="h-4 w-4 text-accent" :stroke-width="1.8" />
          <span class="text-sm font-semibold">人才市场</span>
          <span class="font-mono text-[0.625rem] text-muted-foreground">
            可雇好友 {{ view.market.length }} / 好友总数 {{ view.friendCount }}
          </span>
        </div>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          名额 厨师 {{ capacity.chefUsed }}/{{ capacity.chef }} · 服务员 {{ capacity.waiterUsed }}/{{ capacity.waiter }}
        </span>
      </header>

      <div class="grid grid-cols-[56px_1fr_88px_250px] items-center gap-2 border-b border-border bg-muted/50 px-4 py-2 font-mono text-[0.5625rem] font-bold uppercase tracking-[0.08em] text-muted-foreground">
        <span>等级</span>
        <span>好友名字</span>
        <span class="text-right">金币加成</span>
        <span class="text-right">可雇佣操作</span>
      </div>

      <div v-if="!filteredMarket.length" class="px-4 py-10 text-center text-xs text-muted-foreground">
        {{ query ? '没有匹配的好友' : '暂无可雇佣好友（需要账号在线并同步好友名单）' }}
      </div>

      <div
        v-for="row in filteredMarket"
        :key="row.uid"
        class="grid grid-cols-[56px_1fr_88px_250px] items-center gap-2 border-b border-border/60 px-4 py-2 last:border-b-0 hover:bg-muted/40"
      >
        <span class="font-mono text-xs font-bold tabular-nums">Lv.{{ row.level }}</span>
        <div class="flex min-w-0 items-center gap-2">
          <img
            v-if="row.avatar && !broken[row.uid]"
            :src="row.avatar"
            :alt="row.name"
            class="h-8 w-8 shrink-0 border border-border object-cover"
            referrerpolicy="no-referrer"
            @error="broken[row.uid] = true"
          />
          <span v-else class="grid h-8 w-8 shrink-0 place-items-center border border-border bg-muted font-display text-xs font-bold text-muted-foreground">
            {{ (row.name || '?').slice(0, 1) }}
          </span>
          <div class="min-w-0">
            <p class="truncate text-sm">{{ row.name }}</p>
            <p class="font-mono text-[0.5625rem] text-muted-foreground">
              {{ row.star }}★ · 热度 {{ row.heat }}
            </p>
          </div>
        </div>
        <span class="text-right font-mono text-xs font-bold tabular-nums text-accent">+{{ row.coinPercent }}%</span>
        <div class="flex justify-end gap-1">
          <button
            type="button"
            class="flex items-center gap-1 border px-2 py-1 text-[0.625rem] transition-colors"
            :class="picked.get(row.uid) === 1
              ? 'border-primary bg-primary text-white'
              : 'border-border bg-card text-muted-foreground hover:bg-muted'"
            :disabled="!canOperate"
            @click="togglePick(row.uid, 1)"
          >
            <ChefHat class="h-3 w-3" :stroke-width="2" /> 厨师
          </button>
          <button
            type="button"
            class="flex items-center gap-1 border px-2 py-1 text-[0.625rem] transition-colors"
            :class="picked.get(row.uid) === 2
              ? 'border-primary bg-primary text-white'
              : 'border-border bg-card text-muted-foreground hover:bg-muted'"
            :disabled="!canOperate"
            @click="togglePick(row.uid, 2)"
          >
            <HandPlatter class="h-3 w-3" :stroke-width="2" /> 服务员
          </button>
          <button
            type="button"
            class="border px-2.5 py-1 text-[0.625rem] font-semibold transition-colors"
            :class="picked.get(row.uid)
              ? 'border-lime-600 bg-lime-400 text-black hover:bg-lime-500'
              : 'cursor-not-allowed border-border bg-muted text-muted-foreground opacity-60'"
            :disabled="!canOperate || !picked.get(row.uid)"
            @click="hireOne(row)"
          >
            确认雇佣
          </button>
        </div>
      </div>

      <footer class="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 font-mono text-[0.5625rem] text-muted-foreground">
        <span>已勾选：厨师 {{ pickedChef }} · 服务员 {{ pickedWaiter }}</span>
        <span>勾选厨师或服务员后，本行「确认雇佣」才会亮起</span>
      </footer>
    </div>

    <!-- 雇员室 -->
    <div v-else class="border border-border bg-card">
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div class="flex items-center gap-2">
          <BriefcaseBusiness class="h-4 w-4 text-accent" :stroke-width="1.8" />
          <span class="text-sm font-semibold">雇员室</span>
          <span class="font-mono text-[0.625rem] text-muted-foreground">
            在岗 {{ view.room.length }} 人 · 餐厅 Lv.{{ view.level }}
          </span>
        </div>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          工资合计 {{ fmtNumber(view.hourlyWage) }} 金币 / 期
        </span>
      </header>

      <div class="grid grid-cols-[56px_1fr_88px_1fr] items-center gap-2 border-b border-border bg-muted/50 px-4 py-2 font-mono text-[0.5625rem] font-bold uppercase tracking-[0.08em] text-muted-foreground">
        <span>等级</span>
        <span>好友名字</span>
        <span class="text-right">金币加成</span>
        <span class="text-right">可雇佣操作</span>
      </div>

      <div v-if="!filteredRoom.length" class="px-4 py-10 text-center text-xs text-muted-foreground">
        {{ query ? '没有匹配的员工' : '雇员室还没有员工，去人才市场雇一个吧' }}
      </div>

      <div
        v-for="row in filteredRoom"
        :key="row.id"
        class="grid grid-cols-[56px_1fr_88px_1fr] items-center gap-2 border-b border-border/60 px-4 py-2 last:border-b-0 hover:bg-muted/40"
      >
        <span class="font-mono text-xs font-bold tabular-nums">Lv.{{ row.level || '—' }}</span>
        <div class="flex min-w-0 items-center gap-2">
          <img
            v-if="row.avatar && !broken[row.id]"
            :src="row.avatar"
            :alt="row.name"
            class="h-8 w-8 shrink-0 border border-border object-cover"
            referrerpolicy="no-referrer"
            @error="broken[row.id] = true"
          />
          <span v-else class="grid h-8 w-8 shrink-0 place-items-center border border-border bg-muted font-display text-xs font-bold text-muted-foreground">
            {{ (row.name || '?').slice(0, 1) }}
          </span>
          <div class="min-w-0">
            <p class="truncate text-sm">
              {{ row.name }}
              <span class="ml-1 border border-border px-1 py-px font-mono text-[0.5rem] text-muted-foreground">{{ row.jobName }}</span>
              <span
                v-if="row.expired"
                class="ml-1 border border-destructive/60 px-1 py-px font-mono text-[0.5rem] text-destructive"
              >已到期</span>
            </p>
            <p class="font-mono text-[0.5625rem] text-muted-foreground">
              {{ row.star }}★ · {{ row.sourceName }} · 合同 {{ remainText(row.remainMs) }}
            </p>
          </div>
        </div>
        <span class="text-right font-mono text-xs font-bold tabular-nums text-accent">+{{ row.coinPercent }}%</span>
        <div class="flex justify-end gap-1">
          <button
            type="button"
            class="border px-2 py-1 text-[0.625rem] transition-colors disabled:opacity-45"
            :class="row.job === 1 ? 'border-primary bg-primary text-white' : 'border-border bg-card text-muted-foreground hover:bg-muted'"
            :disabled="!canOperate || row.job === 1"
            @click="setJob(row, 1)"
          >
            厨师
          </button>
          <button
            type="button"
            class="border px-2 py-1 text-[0.625rem] transition-colors disabled:opacity-45"
            :class="row.job === 2 ? 'border-primary bg-primary text-white' : 'border-border bg-card text-muted-foreground hover:bg-muted'"
            :disabled="!canOperate || row.job === 2"
            @click="setJob(row, 2)"
          >
            服务员
          </button>
          <button
            type="button"
            class="border border-lime-300 bg-lime-100 px-2 py-1 text-[0.625rem] text-black transition-colors hover:bg-lime-200 disabled:opacity-45"
            :disabled="!canOperate"
            @click="renew(row)"
          >
            续约
          </button>
          <button
            type="button"
            class="border border-rose-300 bg-rose-100 px-2 py-1 text-[0.625rem] text-black transition-colors hover:bg-rose-200 disabled:opacity-45"
            :disabled="!canOperate"
            @click="dismiss(row)"
          >
            解雇
          </button>
        </div>
      </div>

      <footer class="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 font-mono text-[0.5625rem] text-muted-foreground">
        <span>名额：厨师 {{ capacity.chefUsed }}/{{ capacity.chef }} · 服务员 {{ capacity.waiterUsed }}/{{ capacity.waiter }}</span>
        <span>雇员室的操作点下去立即生效，不需要确认</span>
      </footer>
    </div>
  </section>
</template>
