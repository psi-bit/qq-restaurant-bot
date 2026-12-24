<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  BriefcaseBusiness, Store, Search, RefreshCw, CircleAlert, ArrowUpDown,
  CalendarClock, ChefHat, HandPlatter, Star, Flame, Eye, X, Coins,
  Heart, UserRound, Sparkles,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Modal from '../components/ui/Modal.vue';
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
/** 员工详情弹窗 */
const detailOpen = ref(false);
const detailStaff = ref(null);

function openDetail(staff) {
  detailStaff.value = staff;
  detailOpen.value = true;
}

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
    <!-- 顶部渐变横幅 -->
    <header class="staff-hero relative overflow-hidden rounded-xl border border-amber-300/80 px-4 py-4 sm:px-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/80 text-amber-600 ring-1 ring-amber-200">
            <ChefHat class="h-5 w-5" :stroke-width="1.9" />
          </span>
          <div class="min-w-0">
            <h2 class="text-sm font-bold leading-tight text-amber-950">员工</h2>
            <p class="mt-0.5 truncate text-[0.6875rem] text-amber-900/70">
              人才市场招募好友 · 雇员室管理在岗员工
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <span
            class="flex items-center gap-1 rounded-full bg-white/75 px-2 py-0.5 font-mono text-[0.625rem]"
            :class="online$ ? 'text-amber-900/80' : 'text-rose-600'"
          >
            <CircleAlert v-if="!online$" class="h-3 w-3" :stroke-width="2" />
            {{ online$ ? '账号在线' : '账号离线，操作不可用' }}
          </span>
          <span class="flex items-center gap-1 rounded-full bg-white/75 px-2 py-0.5 font-mono text-[0.625rem] text-amber-900/80">
            <UserRound class="h-3 w-3" :stroke-width="2" />
            在岗 {{ view.room.length }}/{{ capacity.total }}
          </span>
          <Button size="sm" variant="outline" class="!border-amber-300 !bg-white/70 hover:!bg-white" :disabled="loading" @click="refreshAll">
            <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading ? 'animate-spin' : ''" /> 刷新
          </Button>
        </div>
      </div>

      <!-- 页签切换 -->
      <div class="mt-3 flex gap-2 rounded-xl border border-amber-200/70 bg-white/60 p-1.5 backdrop-blur">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all"
          :class="tab === t.id
            ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-[0_2px_10px_rgb(245_158_11/0.35)]'
            : 'text-amber-900/60 hover:bg-white/70'"
          @click="switchTab(t.id)"
        >
          <component :is="t.icon" class="h-3.5 w-3.5" :stroke-width="2.2" />
          {{ t.label }}
          <span class="font-mono text-[0.625rem]" :class="tab === t.id ? 'text-white/80' : 'text-amber-900/50'">
            {{ t.id === 'market' ? view.market.length : view.room.length }}
          </span>
        </button>
      </div>
    </header>

    <!-- 排序 + 搜索 -->
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5">
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="flex items-center gap-1 font-mono text-[0.5625rem] uppercase tracking-[0.1em] text-muted-foreground">
          <ArrowUpDown class="h-3 w-3" :stroke-width="1.8" /> 排序
        </span>
        <button
          v-for="s in sortOptions()"
          :key="s.id"
          type="button"
          class="rounded-full border px-2.5 py-1 text-[0.6875rem] font-semibold transition-colors duration-200"
          :class="currentSort() === s.id
            ? 'border-amber-500 bg-amber-500 text-white'
            : 'border-border bg-card text-muted-foreground hover:bg-muted'"
          @click="setSort(s.id)"
        >
          {{ s.label }}
        </button>
      </div>
      <label class="flex min-w-[180px] flex-1 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 md:max-w-xs">
        <Search class="h-3.5 w-3.5 shrink-0 text-muted-foreground" :stroke-width="1.8" />
        <input
          v-model="query"
          type="search"
          class="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          placeholder="输入昵称搜索"
        />
      </label>
    </div>

    <!-- 人才市场 -->
    <div v-if="tab === 'market'">
      <div class="flex flex-wrap items-center justify-between gap-2 px-1 pb-1.5">
        <div class="flex items-center gap-2">
          <Store class="h-4 w-4 text-amber-500" :stroke-width="1.8" />
          <span class="text-sm font-semibold">人才市场</span>
          <span class="font-mono text-[0.625rem] text-muted-foreground">
            可雇好友 {{ view.market.length }} / 好友总数 {{ view.friendCount }}
          </span>
        </div>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          名额 厨师 {{ capacity.chefUsed }}/{{ capacity.chef }} · 服务员 {{ capacity.waiterUsed }}/{{ capacity.waiter }}
        </span>
      </div>

      <div v-if="!filteredMarket.length" class="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-12 text-center">
        <Store class="h-7 w-7 text-muted-foreground" :stroke-width="1.6" />
        <p class="text-sm font-semibold">{{ query ? '没有匹配的好友' : '暂无可雇佣好友' }}</p>
        <p class="max-w-md text-xs leading-relaxed text-muted-foreground">需要账号在线并同步好友名单</p>
      </div>

      <div v-else class="grid items-start gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        <article
          v-for="row in filteredMarket"
          :key="row.uid"
          class="group relative overflow-hidden rounded-xl border border-border bg-card p-3 transition-shadow hover:shadow-[0_4px_16px_rgb(245_158_11/0.12)]"
        >
          <div class="flex items-center gap-2.5">
            <div class="relative shrink-0">
              <img
                v-if="row.avatar && !broken[row.uid]"
                :src="row.avatar"
                :alt="row.name"
                class="h-12 w-12 rounded-xl border border-border object-cover ring-1 ring-white"
                referrerpolicy="no-referrer"
                @error="broken[row.uid] = true"
              />
              <span v-else class="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-border bg-muted font-display text-sm font-bold text-muted-foreground">
                {{ (row.name || '?').slice(0, 1) }}
              </span>
              <span class="absolute -bottom-1.5 -left-1.5 flex items-center gap-0.5 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-1.5 py-0.5 text-[0.5625rem] font-bold leading-3 text-white shadow">
                <ChefHat class="h-2.5 w-2.5" :stroke-width="2.5" />{{ row.level }}
              </span>
            </div>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-semibold">{{ row.name }}</p>
              <p class="mt-0.5 flex items-center gap-1 font-mono text-[0.625rem] text-muted-foreground">
                <Star class="h-3 w-3 fill-amber-400 text-amber-400" :stroke-width="0" />{{ row.star }}星
                <span class="text-muted-foreground/50">·</span>
                <Flame class="h-3 w-3 text-orange-500" :stroke-width="2" />热度 {{ row.heat }}
              </p>
            </div>
            <span class="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-xs font-bold text-emerald-600">
              +{{ row.coinPercent }}%
            </span>
          </div>

          <div class="mt-3 flex items-center gap-1.5">
            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[0.625rem] font-semibold transition-colors"
              :class="picked.get(row.uid) === 1
                ? 'border-orange-500 bg-orange-500 text-white'
                : 'border-border bg-card text-muted-foreground hover:bg-orange-50'"
              :disabled="!canOperate"
              @click="togglePick(row.uid, 1)"
            >
              <ChefHat class="h-3 w-3" :stroke-width="2" /> 厨师
            </button>
            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[0.625rem] font-semibold transition-colors"
              :class="picked.get(row.uid) === 2
                ? 'border-blue-500 bg-blue-500 text-white'
                : 'border-border bg-card text-muted-foreground hover:bg-blue-50'"
              :disabled="!canOperate"
              @click="togglePick(row.uid, 2)"
            >
              <HandPlatter class="h-3 w-3" :stroke-width="2" /> 服务员
            </button>
            <button
              type="button"
              class="rounded-lg px-2.5 py-1.5 text-[0.625rem] font-semibold transition-colors"
              :class="picked.get(row.uid)
                ? 'bg-gradient-to-r from-lime-500 to-emerald-500 text-white shadow-[0_2px_8px_rgb(16_185_129/0.3)] hover:brightness-105'
                : 'cursor-not-allowed bg-muted text-muted-foreground opacity-60'"
              :disabled="!canOperate || !picked.get(row.uid)"
              @click="hireOne(row)"
            >
              确认雇佣
            </button>
          </div>
        </article>
      </div>

      <footer v-if="filteredMarket.length" class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2 font-mono text-[0.5625rem] text-muted-foreground">
        <span>已勾选：厨师 {{ pickedChef }} · 服务员 {{ pickedWaiter }}</span>
        <span>勾选厨师或服务员后，本行「确认雇佣」才会亮起</span>
      </footer>
    </div>

    <!-- 雇员室 -->
    <div v-else>
      <div class="flex flex-wrap items-center justify-between gap-2 px-1 pb-1.5">
        <div class="flex items-center gap-2">
          <BriefcaseBusiness class="h-4 w-4 text-amber-500" :stroke-width="1.8" />
          <span class="text-sm font-semibold">雇员室</span>
          <span class="font-mono text-[0.625rem] text-muted-foreground">
            在岗 {{ view.room.length }} 人 · 餐厅 Lv.{{ view.level }}
          </span>
        </div>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          工资合计 {{ fmtNumber(view.hourlyWage) }} 金币 / 期
        </span>
      </div>

      <div v-if="!filteredRoom.length" class="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-4 py-12 text-center">
        <BriefcaseBusiness class="h-7 w-7 text-muted-foreground" :stroke-width="1.6" />
        <p class="text-sm font-semibold">{{ query ? '没有匹配的员工' : '雇员室还没有员工' }}</p>
        <p class="text-xs text-muted-foreground">{{ query ? '' : '去人才市场雇一个吧' }}</p>
      </div>

      <div v-else class="grid items-start gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        <article
          v-for="row in filteredRoom"
          :key="row.id"
          class="group relative overflow-hidden rounded-xl border border-border bg-card p-3 transition-shadow hover:shadow-[0_4px_16px_rgb(245_158_11/0.12)]"
        >
          <div class="flex items-center gap-2.5">
            <div class="relative shrink-0">
              <img
                v-if="row.avatar && !broken[row.id]"
                :src="row.avatar"
                :alt="row.name"
                class="h-12 w-12 rounded-xl border border-border object-cover ring-1 ring-white"
                referrerpolicy="no-referrer"
                @error="broken[row.id] = true"
              />
              <span v-else class="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-border bg-muted font-display text-sm font-bold text-muted-foreground">
                {{ (row.name || '?').slice(0, 1) }}
              </span>
              <span class="absolute -bottom-1.5 -left-1.5 flex items-center gap-0.5 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-1.5 py-0.5 text-[0.5625rem] font-bold leading-3 text-white shadow">
                <ChefHat class="h-2.5 w-2.5" :stroke-width="2.5" />{{ row.level || '—' }}
              </span>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <p class="truncate text-sm font-semibold">{{ row.name }}</p>
                <span class="shrink-0 rounded-full px-1.5 py-px text-[0.5625rem] font-semibold"
                  :class="row.job === 1 ? 'bg-orange-100 text-orange-600' : 'bg-blue-100 text-blue-600'">
                  {{ row.jobName }}
                </span>
                <span v-if="row.expired" class="shrink-0 rounded-full bg-rose-100 px-1.5 py-px text-[0.5625rem] font-semibold text-rose-600">已到期</span>
              </div>
              <p class="mt-0.5 flex items-center gap-1 font-mono text-[0.625rem] text-muted-foreground">
                <Star class="h-3 w-3 fill-amber-400 text-amber-400" :stroke-width="0" />{{ row.star }}星
                <span class="text-muted-foreground/50">·</span>
                {{ row.sourceName }}
              </p>
            </div>
            <span class="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-xs font-bold text-emerald-600">
              +{{ row.coinPercent }}%
            </span>
          </div>

          <!-- 合同剩余时间条 -->
          <div class="mt-3 flex items-center gap-2">
            <Heart class="h-3 w-3 shrink-0 fill-rose-400 text-rose-400" :stroke-width="0" />
            <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                class="h-full rounded-full bg-gradient-to-r from-rose-400 to-pink-400 transition-all"
                :style="{ width: `${Math.max(0, Math.min(100, Math.round((row.remainMs / (row.expireMs || 1)) * 100)))}%` }"
              />
            </div>
            <span class="shrink-0 font-mono text-[0.625rem] text-muted-foreground">{{ remainText(row.remainMs) }}</span>
          </div>

          <div class="mt-3 flex items-center gap-1.5">
            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[0.625rem] font-semibold transition-colors disabled:opacity-45"
              :class="row.job === 1 ? 'border-orange-500 bg-orange-500 text-white' : 'border-border bg-card text-muted-foreground hover:bg-orange-50'"
              :disabled="!canOperate || row.job === 1"
              @click="setJob(row, 1)"
            >
              厨师
            </button>
            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[0.625rem] font-semibold transition-colors disabled:opacity-45"
              :class="row.job === 2 ? 'border-blue-500 bg-blue-500 text-white' : 'border-border bg-card text-muted-foreground hover:bg-blue-50'"
              :disabled="!canOperate || row.job === 2"
              @click="setJob(row, 2)"
            >
              服务员
            </button>
            <button
              type="button"
              class="flex items-center justify-center gap-1 rounded-lg border border-lime-300 bg-lime-100 px-2 py-1.5 text-[0.625rem] font-semibold text-black transition-colors hover:bg-lime-200 disabled:opacity-45"
              :disabled="!canOperate"
              @click="renew(row)"
            >
              <CalendarClock class="h-3 w-3" :stroke-width="2" /> 续约
            </button>
            <button
              type="button"
              class="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-amber-200 bg-amber-50 text-amber-600 transition-colors hover:bg-amber-100"
              @click="openDetail(row)"
            >
              <Eye class="h-3.5 w-3.5" :stroke-width="2" />
            </button>
          </div>
        </article>
      </div>

      <!-- 一键续约 -->
      <div v-if="filteredRoom.length" class="mt-3 flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span class="px-1 font-mono text-[0.5625rem] text-muted-foreground">
          名额：厨师 {{ capacity.chefUsed }}/{{ capacity.chef }} · 服务员 {{ capacity.waiterUsed }}/{{ capacity.waiter }}
        </span>
        <button
          type="button"
          class="flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-2.5 text-sm font-bold text-white shadow-[0_4px_16px_rgb(245_158_11/0.35)] transition-all hover:brightness-105 disabled:opacity-50"
          :disabled="!canOperate || !view.room.length"
          @click="renewAll"
        >
          <Coins class="h-4 w-4" :stroke-width="2" />
          一键续约 {{ view.room.length }} 人
        </button>
      </div>
    </div>

    <!-- 员工详情弹窗 -->
    <Modal :open="detailOpen" title="员工详情" width="max-w-md" @close="detailOpen = false">
      <div v-if="detailStaff" class="space-y-3">
        <!-- 角色展示区 -->
        <div class="staff-detail-hero relative overflow-hidden rounded-xl border border-amber-300/70 px-4 py-4">
          <div class="flex items-center gap-3">
            <div class="relative shrink-0">
              <img
                v-if="detailStaff.avatar && !broken['detail']"
                :src="detailStaff.avatar"
                :alt="detailStaff.name"
                class="h-20 w-20 rounded-2xl border-2 border-white object-cover shadow-lg ring-1 ring-amber-200"
                referrerpolicy="no-referrer"
                @error="broken['detail'] = true"
              />
              <span v-else class="grid h-20 w-20 shrink-0 place-items-center rounded-2xl border-2 border-white bg-muted font-display text-2xl font-bold text-muted-foreground shadow-lg">
                {{ (detailStaff.name || '?').slice(0, 1) }}
              </span>
              <span class="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-2 py-0.5 text-xs font-bold text-white shadow">
                Lv.{{ detailStaff.level || '—' }}
              </span>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <h3 class="truncate text-base font-bold text-amber-950">{{ detailStaff.name }}</h3>
                <span class="shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-semibold"
                  :class="detailStaff.job === 1 ? 'bg-orange-100 text-orange-600' : 'bg-blue-100 text-blue-600'">
                  {{ detailStaff.jobName }}
                </span>
              </div>
              <div class="mt-1 flex items-center gap-0.5">
                <Star
                  v-for="i in 5"
                  :key="i"
                  class="h-4 w-4"
                  :class="i <= detailStaff.star ? 'fill-amber-400 text-amber-400' : 'text-amber-200'"
                  :stroke-width="i <= detailStaff.star ? 0 : 1.5"
                />
              </div>
              <p class="mt-1 font-mono text-[0.625rem] text-amber-900/60">{{ detailStaff.sourceName }}</p>
            </div>
          </div>
        </div>

        <!-- 属性区 -->
        <div class="grid grid-cols-2 gap-2">
          <div class="rounded-xl border border-border bg-card px-3 py-2.5 text-center">
            <p class="text-[0.625rem] text-muted-foreground">金币加成</p>
            <p class="mt-0.5 font-mono text-lg font-bold text-emerald-600">+{{ detailStaff.coinPercent }}%</p>
          </div>
          <div class="rounded-xl border border-border bg-card px-3 py-2.5 text-center">
            <p class="text-[0.625rem] text-muted-foreground">工资</p>
            <p class="mt-0.5 font-mono text-lg font-bold text-amber-600">{{ fmtNumber(detailStaff.price) }}</p>
          </div>
        </div>

        <!-- 合同 -->
        <div class="rounded-xl border border-border bg-card px-3.5 py-3">
          <div class="flex items-center justify-between">
            <span class="flex items-center gap-1.5 text-xs font-semibold">
              <Heart class="h-3.5 w-3.5 fill-rose-400 text-rose-400" :stroke-width="0" /> 合同剩余
            </span>
            <span class="font-mono text-xs font-bold text-rose-500">{{ remainText(detailStaff.remainMs) }}</span>
          </div>
          <div class="mt-2 h-2 overflow-hidden rounded-full bg-muted">
            <div
              class="h-full rounded-full bg-gradient-to-r from-rose-400 to-pink-400 transition-all"
              :style="{ width: `${Math.max(0, Math.min(100, Math.round((detailStaff.remainMs / (detailStaff.expireMs || 1)) * 100)))}%` }"
            />
          </div>
        </div>
      </div>

      <template #footer>
        <button
          type="button"
          class="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-500 to-red-500 px-3 py-2 text-xs font-semibold text-white shadow-[0_2px_10px_rgb(244_63_94/0.3)] transition-all hover:brightness-105 disabled:opacity-50"
          :disabled="!canOperate"
          @click="dismiss(detailStaff); detailOpen = false"
        >
          解雇
        </button>
        <button
          type="button"
          class="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-lime-500 to-emerald-500 px-3 py-2 text-xs font-semibold text-white shadow-[0_2px_10px_rgb(16_185_129/0.3)] transition-all hover:brightness-105 disabled:opacity-50"
          :disabled="!canOperate"
          @click="renew(detailStaff)"
        >
          <Coins class="h-3.5 w-3.5" :stroke-width="2" /> 续约 {{ fmtNumber(detailStaff.price) }}
        </button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.staff-hero {
  background:
    radial-gradient(120% 140% at 100% 0%, rgb(254 215 170 / 0.85) 0%, transparent 55%),
    radial-gradient(90% 120% at 0% 100%, rgb(253 230 138 / 0.7) 0%, transparent 60%),
    linear-gradient(135deg, #fff7e6 0%, #ffe9c7 55%, #ffdba8 100%);
}
.staff-detail-hero {
  background:
    radial-gradient(120% 140% at 100% 0%, rgb(254 215 170 / 0.85) 0%, transparent 55%),
    radial-gradient(90% 120% at 0% 100%, rgb(253 230 138 / 0.7) 0%, transparent 60%),
    linear-gradient(135deg, #fff3e0 0%, #ffe4c0 55%, #ffd3a0 100%);
}
</style>
