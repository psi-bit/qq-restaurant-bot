<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  Users, History, Search, RefreshCw, CircleAlert, Sparkles, Flag, ArrowUpDown, Utensils, Info,
  ChefHat, Home, BadgeCheck,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Modal from '../components/ui/Modal.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const TABS = [
  { id: 'list', label: '好友列表', icon: Users },
  { id: 'records', label: '访问记录', icon: History },
];

const view = ref({ friends: [], records: [], friendCount: 0, recordsAt: null, friendsAt: null });
const tab = ref('list');
const loading = ref(false);
const busy = ref('');
const online = ref(false);
const query = ref('');
const sort = ref('action');
const detail = ref(null);
const detailLoading = ref(false);

// 可操作状态优先：偷师+揭发都能 > 只能一项 > 都不可；同档按餐厅等级降序
const SORTS = [
  { id: 'action', label: '按可操作状态' },
  { id: 'level', label: '按餐厅等级' },
];
const RECORD_SORTS = [
  { id: 'time', label: '按时间' },
  { id: 'coin', label: '按金币' },
];

const canOperate = computed(() => online.value && !busy.value);
const sortOptions = computed(() => (tab.value === 'list' ? SORTS : RECORD_SORTS));

const filteredFriends = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = (view.value.friends || []).filter((f) => !q || String(f.name || '').toLowerCase().includes(q));
  const out = list.slice();
  if (sort.value === 'action') out.sort((a, b) => b.opCount - a.opCount || b.level - a.level);
  else out.sort((a, b) => b.level - a.level || b.heat - a.heat);
  return out;
});

const filteredRecords = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = (view.value.records || []).filter((r) => !q
    || String(r.nickname || '').toLowerCase().includes(q)
    || String(r.text || '').toLowerCase().includes(q));
  const out = list.slice();
  if (sort.value === 'coin') out.sort((a, b) => b.coin - a.coin || b.timeMs - a.timeMs);
  else out.sort((a, b) => b.timeMs - a.timeMs);
  return out;
});

function fmtNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—';
}

async function load(silent = true) {
  if (loading.value) return;
  loading.value = true;
  const [frRes, resRes] = await Promise.all([
    api('/api/game/friends', { auth: true }),
    api('/api/game/resources', { auth: true }),
  ]);
  loading.value = false;
  if (frRes.status === 200 && frRes.data.ok) {
    const { accountId, ok, message, ...rest } = frRes.data;
    view.value = { ...view.value, ...rest };
  } else if (!silent) {
    emit('toast', { message: frRes.data.message || '读取好友失败', error: true });
  }
  if (resRes.status === 200 && resRes.data.ok) online.value = resRes.data.status === 'online';
}

async function post(path, body, okText) {
  if (busy.value) return false;
  busy.value = path;
  const { status, data } = await api(path, { method: 'POST', body: body || {}, auth: true });
  busy.value = '';
  if (status === 200 && data.ok) {
    if (data.friends) {
      const { accountId, ok, message, ...rest } = data.friends;
      view.value = { ...view.value, ...rest };
    }
    emit('toast', { message: data.message || okText });
    return true;
  }
  emit('toast', { message: data.message || '操作失败', error: true });
  return false;
}

const steal = (f) => post('/api/game/friend/steal', { uid: f.uid }, `已对「${f.name}」发起偷师`);
const expose = (f) => post('/api/game/friend/expose', { uid: f.uid }, `已揭发「${f.name}」餐厅`);
const mooch = (f) => post('/api/game/friend/mooch', { uid: f.uid }, `已去「${f.name}」餐厅蹭饭`).then((ok) => ok && load());
const refreshRecords = () => post('/api/game/friends/records', {}, '访问记录已刷新').then((ok) => ok && load());
const refreshFriends = () => post('/api/game/friends/refresh', {}, '好友名单已同步');

/** 好友详情：只读 CSFriendCard，不进好友场景、不产生互动 */
async function openDetail(f) {
  if (detailLoading.value) return;
  detailLoading.value = true;
  detail.value = { friend: f, card: null, loading: true, error: '' };
  const { status, data } = await api(`/api/game/friend/card?uid=${encodeURIComponent(f.uid)}`, { auth: true });
  detailLoading.value = false;
  if (status === 200 && data.ok) {
    detail.value = { friend: data.friend || f, card: data.card, loading: false, error: '' };
    return;
  }
  detail.value = { friend: f, card: null, loading: false, error: data.message || '读取好友详情失败' };
}

function switchTab(id) {
  tab.value = id;
  query.value = '';
  sort.value = id === 'list' ? 'action' : 'time';
  if (id === 'records' && canOperate.value) refreshRecords();
}

onMounted(() => load(false));
</script>

<template>
  <section class="min-w-0 space-y-3">
    <!-- 顶部渐变横幅 + 页签 -->
    <header class="friend-hero relative overflow-hidden rounded-xl border border-amber-300/80 px-4 py-4 sm:px-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/80 text-amber-600 ring-1 ring-amber-200">
            <Users class="h-5 w-5" :stroke-width="1.9" />
          </span>
          <div class="min-w-0">
            <h2 class="text-sm font-bold leading-tight text-amber-950">好友</h2>
            <p class="mt-0.5 truncate text-[0.6875rem] text-amber-900/70">偷师 · 揭发 · 蹭饭 · 雇佣</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <span
            class="flex items-center gap-1 rounded-full bg-white/75 px-2 py-0.5 font-mono text-[0.625rem]"
            :class="online ? 'text-amber-900/80' : 'text-rose-600'"
          >
            <CircleAlert v-if="!online" class="h-3 w-3" :stroke-width="2" />
            {{ online ? '账号在线' : '账号离线，操作不可用' }}
          </span>
          <Button v-if="tab === 'records'" size="sm" variant="outline" class="!border-amber-300 !bg-white/70 hover:!bg-white" :disabled="!canOperate" @click="refreshRecords">
            <RefreshCw class="h-3 w-3" :stroke-width="2" /> 刷新记录
          </Button>
          <Button v-else size="sm" variant="outline" class="!border-amber-300 !bg-white/70 hover:!bg-white" :disabled="loading || Boolean(busy)" @click="canOperate ? refreshFriends() : load(false)">
            <RefreshCw class="h-3 w-3" :stroke-width="2" :class="loading || busy ? 'animate-spin' : ''" /> 刷新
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
            {{ t.id === 'list' ? view.friendCount : view.records.length }}
          </span>
        </button>
      </div>
    </header>

    <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5">
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="flex items-center gap-1 font-mono text-[0.5625rem] uppercase tracking-[0.1em] text-muted-foreground">
          <ArrowUpDown class="h-3 w-3" :stroke-width="1.8" /> 排序
        </span>
        <button
          v-for="s in sortOptions"
          :key="s.id"
          type="button"
          class="rounded-full border px-2.5 py-1 text-[0.6875rem] font-semibold transition-colors duration-200"
          :class="sort === s.id ? 'border-amber-500 bg-amber-500 text-white' : 'border-border bg-card text-muted-foreground hover:bg-muted'"
          @click="sort = s.id"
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
          :placeholder="tab === 'list' ? '输入昵称搜索' : '按昵称或记录内容搜索'"
        />
      </label>
    </div>

    <!-- 好友列表 -->
    <div v-if="tab === 'list'" class="space-y-2">
      <div v-if="!filteredFriends.length" class="flex flex-col items-center gap-2 rounded-xl border border-amber-200/70 bg-[#faf3e3] px-4 py-12 text-center">
        <Users class="h-7 w-7 text-amber-400" :stroke-width="1.6" />
        <p class="text-sm font-semibold text-amber-900/80">{{ query ? '没有匹配的好友' : '好友名单还没同步' }}</p>
        <p class="text-xs text-amber-900/55">{{ query ? '' : '账号在线后会自动推送' }}</p>
      </div>

      <div
        v-for="f in filteredFriends"
        :key="f.uid"
        class="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200/70 bg-white px-4 py-3 transition-shadow hover:shadow-[0_4px_16px_rgb(245_158_11/0.12)]"
      >
        <div class="relative shrink-0">
          <img
            v-if="f.avatar"
            :src="f.avatar"
            :alt="f.name"
            class="h-12 w-12 rounded-xl border border-border object-cover ring-1 ring-white"
            referrerpolicy="no-referrer"
            @error="$event.target.style.display = 'none'"
          />
          <span v-else class="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-border bg-muted font-display text-sm font-bold text-muted-foreground">
            {{ (f.name || '?').slice(0, 1) }}
          </span>
          <span class="absolute -bottom-1.5 -left-1.5 flex items-center gap-0.5 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-1.5 py-0.5 text-[0.5625rem] font-bold leading-3 text-white shadow">
            <ChefHat class="h-2.5 w-2.5" :stroke-width="2.5" />{{ f.level }}
          </span>
        </div>

        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-semibold text-amber-950">
            {{ f.name }}
            <span
              v-if="f.hired"
              class="ml-1 rounded-full bg-emerald-100 px-1.5 py-px text-[0.5rem] font-semibold text-emerald-600"
            >已雇佣</span>
          </p>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[0.625rem] text-muted-foreground">
            <span class="flex items-center gap-1">
              <Sparkles class="h-3 w-3 text-orange-500" :stroke-width="1.8" />{{ f.familyName }}菜系
            </span>
            <span v-if="f.canSteal" class="rounded-full bg-lime-100 px-1.5 py-px text-[0.5rem] font-semibold text-lime-700">可偷师</span>
            <span v-if="f.canExpose" class="rounded-full bg-rose-100 px-1.5 py-px text-[0.5rem] font-semibold text-rose-600">
              可揭发<template v-if="f.exposeLeftText">·剩{{ f.exposeLeftText }}</template>
            </span>
            <span v-if="f.canMooch" class="rounded-full bg-sky-100 px-1.5 py-px text-[0.5rem] font-semibold text-sky-600">可蹭饭</span>
            <span v-if="!f.opCount" class="text-[0.5rem] text-muted-foreground/70">暂无可操作</span>
          </p>
        </div>

        <div class="flex shrink-0 gap-1.5">
          <button
            type="button"
            class="grid h-8 w-8 place-items-center rounded-lg border border-amber-200 bg-amber-50 text-amber-600 transition-colors hover:bg-amber-100 disabled:opacity-45"
            :disabled="detailLoading"
            title="查看好友详情"
            @click="openDetail(f)"
          >
            <Info class="h-3.5 w-3.5" :stroke-width="2" />
          </button>
          <button
            type="button"
            class="flex items-center gap-1 rounded-lg border border-lime-300 bg-lime-100 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-black transition-colors hover:bg-lime-200 disabled:opacity-45"
            :disabled="!canOperate || !f.canSteal"
            :title="f.canSteal ? '从该好友偷师' : '该好友当前不可偷师'"
            @click="steal(f)"
          >
            <Sparkles class="h-3 w-3" :stroke-width="2" /> 偷师
          </button>
          <button
            type="button"
            class="flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-100 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-black transition-colors hover:bg-rose-200 disabled:opacity-45"
            :disabled="!canOperate || !f.canExpose"
            :title="f.canExpose ? '揭发该好友餐厅里的偷菜者' : '该好友当前不可揭发'"
            @click="expose(f)"
          >
            <Flag class="h-3 w-3" :stroke-width="2" /> 揭发
          </button>
          <button
            type="button"
            class="flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-100 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-black transition-colors hover:bg-sky-200 disabled:opacity-45"
            :disabled="!canOperate || !f.canMooch"
            :title="f.canMooch ? '去该好友餐厅蹭饭' : '该好友当前不可蹭饭'"
            @click="mooch(f)"
          >
            <Utensils class="h-3 w-3" :stroke-width="2" /> 蹭饭
          </button>
        </div>
      </div>
    </div>

    <!-- 访问记录 -->
    <div v-else class="border border-border bg-card">
      <div class="grid grid-cols-[1fr_1fr_88px_80px] items-center gap-2 border-b border-border bg-muted/50 px-4 py-2 font-mono text-[0.5625rem] font-bold uppercase tracking-[0.08em] text-muted-foreground">
        <span>好友</span>
        <span>行为</span>
        <span class="text-right">时间</span>
        <span class="text-right">金币</span>
      </div>

      <div v-if="!filteredRecords.length" class="px-4 py-10 text-center text-xs text-muted-foreground">
        {{ query ? '没有匹配的记录' : '还没有访问记录' }}
      </div>

      <div
        v-for="(r, i) in filteredRecords"
        :key="`${r.uid}-${r.timeMs}-${i}`"
        class="grid grid-cols-[1fr_1fr_88px_80px] items-center gap-2 border-b border-border/60 px-4 py-2 last:border-b-0 hover:bg-muted/40"
      >
        <div class="flex min-w-0 items-center gap-2">
          <img
            v-if="r.avatar"
            :src="r.avatar"
            :alt="r.nickname"
            class="h-7 w-7 shrink-0 border border-border object-cover"
            referrerpolicy="no-referrer"
            @error="$event.target.style.display = 'none'"
          />
          <span v-else class="grid h-7 w-7 shrink-0 place-items-center border border-border bg-muted font-mono text-[0.5rem] text-muted-foreground">
            {{ (r.nickname || '?').slice(0, 1) }}
          </span>
          <div class="min-w-0">
            <p class="truncate text-[0.8125rem] font-medium">{{ r.nickname || '未知好友' }}</p>
            <p class="font-mono text-[0.5625rem] text-muted-foreground">Lv.{{ r.level || '—' }} · {{ r.ago }}</p>
          </div>
        </div>
        <p class="min-w-0 truncate text-[0.6875rem] text-muted-foreground" :title="r.text">{{ r.text }}</p>
        <span class="text-right font-mono text-[0.625rem] tabular-nums text-muted-foreground">{{ r.time }}</span>
        <span class="text-right font-mono text-[0.625rem] font-bold tabular-nums" :class="r.coin > 0 ? 'text-accent' : 'text-muted-foreground'">
          {{ r.coin > 0 ? `+${fmtNumber(r.coin)}` : '—' }}
        </span>
      </div>
    </div>

    <!-- 好友详情：只读 CSFriendCard -->
    <Modal
      :open="Boolean(detail)"
      title="好友详情"
      :subtitle="detail && detail.friend ? detail.friend.name : ''"
      width="max-w-md"
      @close="detail = null"
    >
      <div v-if="detail" class="space-y-3">
        <div class="friend-detail-hero relative overflow-hidden rounded-xl border border-amber-300/70 px-4 py-3.5">
          <div class="flex items-center gap-3">
            <div class="relative shrink-0">
              <img
                v-if="detail.friend && detail.friend.avatar"
                :src="detail.friend.avatar"
                :alt="detail.friend.name"
                class="h-16 w-16 rounded-2xl border-2 border-white object-cover shadow-lg ring-1 ring-amber-200"
                referrerpolicy="no-referrer"
                @error="$event.target.style.display = 'none'"
              />
              <span v-else class="grid h-16 w-16 shrink-0 place-items-center rounded-2xl border-2 border-white bg-muted font-display text-xl font-bold text-muted-foreground shadow-lg">
                {{ ((detail.friend && detail.friend.name) || '?').slice(0, 1) }}
              </span>
              <span class="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-2 py-0.5 text-xs font-bold text-white shadow">
                Lv.{{ detail.card && detail.card.level != null ? detail.card.level : (detail.friend && detail.friend.level) || '—' }}
              </span>
            </div>
            <div class="min-w-0 flex-1">
              <h3 class="truncate text-base font-bold text-amber-950">{{ (detail.card && detail.card.name) || (detail.friend && detail.friend.name) || '—' }}</h3>
              <p class="mt-0.5 font-mono text-[0.625rem] text-amber-900/60">UID {{ (detail.card && detail.card.uid) || (detail.friend && detail.friend.uid) || '—' }}</p>
              <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span class="flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[0.625rem] font-semibold text-amber-800">
                  <Sparkles class="h-3 w-3 text-orange-500" :stroke-width="2" />
                  {{ detail.friend && detail.friend.familyName ? detail.friend.familyName + '菜系' : '菜系未知' }}
                </span>
                <span class="flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[0.625rem] font-semibold text-amber-800">
                  <Home class="h-3 w-3 text-sky-500" :stroke-width="2" />
                  装修 {{ detail.card && detail.card.decorLevel != null ? 'D' + detail.card.decorLevel : '—' }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <p v-if="detail.loading" class="text-xs text-muted-foreground">正在向游戏读取好友名片…</p>
        <p v-else-if="detail.error" class="text-xs text-destructive">{{ detail.error }}</p>

        <dl v-else class="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <div class="flex items-center justify-between border-b border-border/60 pb-1">
            <dt class="text-muted-foreground">餐厅等级</dt>
            <dd class="font-mono font-bold">{{ detail.card && detail.card.level != null ? 'LV.' + detail.card.level : '—' }}</dd>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 pb-1">
            <dt class="text-muted-foreground">星级</dt>
            <dd class="font-mono font-bold">{{ detail.card && detail.card.star != null ? detail.card.star + ' 星' : '—' }}</dd>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 pb-1">
            <dt class="text-muted-foreground">菜系</dt>
            <dd class="font-bold">{{ detail.friend && detail.friend.familyName ? detail.friend.familyName : '—' }}</dd>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 pb-1">
            <dt class="text-muted-foreground">装修档次</dt>
            <dd class="font-mono font-bold">{{ detail.card && detail.card.decorLevel != null ? 'D' + detail.card.decorLevel : '—' }}</dd>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 pb-1">
            <dt class="text-muted-foreground">好友关系</dt>
            <dd class="font-bold">好友</dd>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 pb-1">
            <dt class="text-muted-foreground">可偷师 / 可揭发</dt>
            <dd class="font-bold">
              {{ detail.friend && detail.friend.canSteal ? '是' : '否' }} / {{ detail.friend && detail.friend.canExpose ? '是' : '否' }}
            </dd>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 pb-1">
            <dt class="text-muted-foreground">可蹭饭</dt>
            <dd class="font-bold">{{ detail.friend && detail.friend.canMooch ? '是' : '否' }}</dd>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 pb-1">
            <dt class="text-muted-foreground">可雇佣</dt>
            <dd class="font-bold">{{ detail.friend && detail.friend.canHire ? '是' : '否' }}</dd>
          </div>
        </dl>

        <p class="text-[0.6875rem] leading-relaxed text-muted-foreground">
          详情通过只读 CSFriendCard 读取，不进入好友餐厅，也不会产生任何互动。
        </p>
      </div>
      <template #footer>
        <Button variant="ghost" size="sm" @click="detail = null">关闭</Button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.friend-hero {
  background:
    radial-gradient(120% 140% at 100% 0%, rgb(254 215 170 / 0.85) 0%, transparent 55%),
    radial-gradient(90% 120% at 0% 100%, rgb(253 230 138 / 0.7) 0%, transparent 60%),
    linear-gradient(135deg, #fff7e6 0%, #ffe9c7 55%, #ffdba8 100%);
}
.friend-detail-hero {
  background:
    radial-gradient(120% 140% at 100% 0%, rgb(254 215 170 / 0.85) 0%, transparent 55%),
    radial-gradient(90% 120% at 0% 100%, rgb(253 230 138 / 0.7) 0%, transparent 60%),
    linear-gradient(135deg, #fff3e0 0%, #ffe4c0 55%, #ffd3a0 100%);
}
</style>
