<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Settings2, RefreshCw, Clock3 } from '@lucide/vue';
import { api } from '../api';
import Tabs from '../components/ui/Tabs.vue';
import AccountSettingsView from './AccountSettingsView.vue';

const props = defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast', 'account-updated']);

// 顶部两个分区：基础设置沿用原来的自动化界面，账号设置管密码、免验证登录与卡密续费
const SECTION_TABS = [
  { value: 'basic', label: '基础设置' },
  { value: 'account', label: '账号设置' },
];
const section = ref('basic');

const GROUPS = [
  { key: 'general', title: '总设置' },
  { key: 'business', title: '经营设置' },
  { key: 'social', title: '社交设置' },
];

const tasks = ref([]);
const settings = ref({});
const drafts = ref({});
const saving = ref({});
const accountName = ref('');
const online = ref(false);
const loading = ref(false);
const error = ref('');
let timer = null;

const tasksOf = (group) => tasks.value.filter((t) => t.group === group);
const on = (key) => Boolean(settings.value[key] && settings.value[key].enabled);

/** 分钟 → 人话：30分钟 / 12小时 / 1小时30分钟 */
function fmtInterval(min) {
  const n = Number(min) || 0;
  if (n >= 60 && n % 60 === 0) return `${n / 60}小时`;
  if (n >= 60) return `${Math.floor(n / 60)}小时${n % 60}分钟`;
  return `${n}分钟`;
}

function apply(data) {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data.tasks)) tasks.value = data.tasks;
  if (data.settings) settings.value = data.settings;
  accountName.value = data.accountName || '';
  online.value = Boolean(data.online);
  const next = {};
  for (const t of tasks.value) next[t.key] = settings.value[t.key]?.intervalMinutes ?? t.defaultMinutes;
  drafts.value = next;
}

async function load(silent = false) {
  loading.value = true;
  error.value = '';
  const { status, data } = await api('/api/game/settings', { auth: true });
  loading.value = false;
  if (status === 200 && data.ok) {
    apply(data);
    return;
  }
  error.value = data.message || '读取自动化设置失败';
  if (!silent) emit('toast', { message: error.value, error: true });
}

/** 单项即时保存：开关切换 / 间隔输入框失焦或回车 */
async function save(key, patch) {
  if (saving.value[key]) return;
  saving.value = { ...saving.value, [key]: true };
  const { status, data } = await api('/api/game/settings', {
    method: 'POST', auth: true, body: { key, ...patch },
  });
  saving.value = { ...saving.value, [key]: false };
  if (status === 200 && data.ok) {
    settings.value = data.settings;
    drafts.value = { ...drafts.value, [key]: settings.value[key].intervalMinutes };
    return;
  }
  emit('toast', { message: data.message || '保存失败', error: true });
  drafts.value = { ...drafts.value, [key]: settings.value[key]?.intervalMinutes };
  await load(true);
}

function toggle(t) {
  return save(t.key, { enabled: !on(t.key) });
}

function commitInterval(t) {
  const n = Math.floor(Number(drafts.value[t.key]));
  const cur = settings.value[t.key]?.intervalMinutes ?? t.defaultMinutes;
  if (!Number.isFinite(n) || n <= 0) {
    drafts.value = { ...drafts.value, [t.key]: cur };
    return;
  }
  if (n < t.minMinutes || n > t.maxMinutes) {
    emit('toast', { message: `检测间隔需在${t.minText}~${t.maxText}之间`, error: true });
    drafts.value = { ...drafts.value, [t.key]: cur };
    return;
  }
  if (n === cur) return;
  return save(t.key, { intervalMinutes: n });
}

/** 下次检测：上次检测时间 + 间隔；未开启或没跑过显示提示 */
function nextText(t) {
  const s = settings.value[t.key];
  if (!s || !s.enabled) return '未开启';
  if (!s.lastRunAt) return '等待首次检测';
  const target = s.lastRunAt + s.intervalMinutes * 60000;
  const left = target - Date.now();
  if (left <= 0) return '即将检测';
  const min = Math.ceil(left / 60000);
  return `${min <= 60 ? `${min}分钟` : fmtInterval(Math.round(min))}后检测`;
}

const enabledCount = computed(() => tasks.value.filter((t) => on(t.key)).length);

onMounted(() => {
  load(false);
  // 只刷新运行状态与最近一次检测结果，不覆盖用户正在输入的间隔
  timer = setInterval(() => {
    if (section.value !== 'basic') return;
    if (!Object.keys(saving.value).some((k) => saving.value[k])) load(true);
  }, 30000);
});
onUnmounted(() => { if (timer) clearInterval(timer); timer = null; });
</script>

<template>
  <div class="flex min-w-0 flex-col gap-3">
    <Tabs v-model="section" :tabs="SECTION_TABS" />

    <AccountSettingsView
      v-if="section === 'account'"
      :account="account"
      @toast="emit('toast', $event)"
      @account-updated="emit('account-updated')"
    />

    <template v-else>
    <!-- 顶部状态条：设置按当前查看的游戏账号生效 -->
    <div class="flex flex-wrap items-center justify-between gap-2 border border-border bg-card px-4 py-2.5">
      <span class="flex items-center gap-1.5 text-xs font-semibold">
        <Settings2 class="h-3.5 w-3.5" :stroke-width="1.8" /> 自动化设置
        <span class="font-mono text-[0.625rem] font-normal text-muted-foreground">
          · 当前游戏账号 {{ accountName || '—' }}
        </span>
      </span>
      <span class="flex items-center gap-2 font-mono text-[0.5625rem] text-muted-foreground">
        <span :class="online ? 'text-lime-700' : 'text-amber-700'">{{ online ? '账号在线' : '账号离线，自动化暂停' }}</span>
        <span>已开启 {{ enabledCount }}/{{ tasks.length }}</span>
        <button type="button" class="border border-border px-1.5 py-0.5 hover:bg-muted" title="刷新设置" @click="load(false)">
          <RefreshCw class="h-3 w-3" :stroke-width="2" />
        </button>
      </span>
    </div>

    <div v-if="error" class="border border-rose-500/60 bg-rose-500/5 px-4 py-2 text-xs text-rose-700">{{ error }}</div>

    <!-- 左列：总设置 + 社交设置；右列：经营设置 -->
    <div class="grid items-start gap-3 lg:grid-cols-2">
      <div class="flex min-w-0 flex-col gap-3">
        <section v-for="g in [GROUPS[0], GROUPS[2]]" :key="g.key" class="border border-border bg-card">
          <header class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
            <span class="text-xs font-semibold">{{ g.title }}</span>
            <span class="font-mono text-[0.5625rem] text-muted-foreground">
              {{ tasksOf(g.key).length }} 项 · 已开启 {{ tasksOf(g.key).filter((t) => on(t.key)).length }}
            </span>
          </header>
          <div class="divide-y divide-border/60">
            <div v-for="t in tasksOf(g.key)" :key="t.key" class="flex items-start gap-3 px-4 py-3">
              <div class="min-w-0 flex-1">
                <p class="text-xs font-semibold">{{ t.label }}</p>
                <p class="mt-0.5 text-[0.5625rem] leading-relaxed text-muted-foreground">{{ t.desc }}</p>
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <label :for="`interval-${t.key}`" class="flex items-center gap-1 font-mono text-[0.5625rem] text-muted-foreground">
                    <Clock3 class="h-3 w-3" :stroke-width="2" /> 检测间隔
                  </label>
                  <input
                    :id="`interval-${t.key}`"
                    v-model="drafts[t.key]"
                    type="number"
                    :min="t.minMinutes"
                    :max="t.maxMinutes"
                    step="1"
                    :disabled="Boolean(saving[t.key])"
                    class="w-20 border border-border bg-background px-2 py-1 font-mono text-[0.625rem] tabular-nums outline-none focus:border-primary disabled:opacity-50"
                    @change="commitInterval(t)"
                    @keyup.enter="commitInterval(t)"
                  />
                  <span class="font-mono text-[0.5625rem] text-muted-foreground">分钟</span>
                  <span class="font-mono text-[0.5rem] text-muted-foreground">
                    （{{ fmtInterval(drafts[t.key]) }}）· {{ t.minText }}~{{ t.maxText }} · 默认 {{ t.defaultText }}
                  </span>
                </div>
                <p v-if="settings[t.key] && settings[t.key].lastResult" class="mt-1 font-mono text-[0.5rem] text-muted-foreground">
                  上次检测：{{ settings[t.key].lastResult }}
                </p>
                <p class="mt-0.5 font-mono text-[0.5rem] text-muted-foreground">{{ nextText(t) }}</p>
              </div>
              <button
                type="button"
                role="switch"
                :aria-checked="on(t.key)"
                :aria-label="`${on(t.key) ? '关闭' : '开启'}${t.label}`"
                :disabled="Boolean(saving[t.key])"
                class="relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors duration-200 disabled:opacity-50"
                :class="on(t.key) ? 'border-lime-500 bg-lime-400' : 'border-border bg-muted'"
                @click="toggle(t)"
              >
                <span
                  class="absolute top-[0.125rem] h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-all duration-200 ease-out"
                  :style="{ left: on(t.key) ? '1.125rem' : '0.125rem' }"
                />
              </button>
            </div>
          </div>
        </section>
      </div>

      <div class="flex min-w-0 flex-col gap-3">
        <section class="border border-border bg-card">
          <header class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
            <span class="text-xs font-semibold">{{ GROUPS[1].title }}</span>
            <span class="font-mono text-[0.5625rem] text-muted-foreground">
              {{ tasksOf('business').length }} 项 · 已开启 {{ tasksOf('business').filter((t) => on(t.key)).length }}
            </span>
          </header>
          <div class="divide-y divide-border/60">
            <div v-for="t in tasksOf('business')" :key="t.key" class="flex items-start gap-3 px-4 py-3">
              <div class="min-w-0 flex-1">
                <p class="text-xs font-semibold">{{ t.label }}</p>
                <p class="mt-0.5 text-[0.5625rem] leading-relaxed text-muted-foreground">{{ t.desc }}</p>
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <label :for="`interval-${t.key}`" class="flex items-center gap-1 font-mono text-[0.5625rem] text-muted-foreground">
                    <Clock3 class="h-3 w-3" :stroke-width="2" /> 检测间隔
                  </label>
                  <input
                    :id="`interval-${t.key}`"
                    v-model="drafts[t.key]"
                    type="number"
                    :min="t.minMinutes"
                    :max="t.maxMinutes"
                    step="1"
                    :disabled="Boolean(saving[t.key])"
                    class="w-20 border border-border bg-background px-2 py-1 font-mono text-[0.625rem] tabular-nums outline-none focus:border-primary disabled:opacity-50"
                    @change="commitInterval(t)"
                    @keyup.enter="commitInterval(t)"
                  />
                  <span class="font-mono text-[0.5625rem] text-muted-foreground">分钟</span>
                  <span class="font-mono text-[0.5rem] text-muted-foreground">
                    （{{ fmtInterval(drafts[t.key]) }}）· {{ t.minText }}~{{ t.maxText }} · 默认 {{ t.defaultText }}
                  </span>
                </div>
                <p v-if="settings[t.key] && settings[t.key].lastResult" class="mt-1 font-mono text-[0.5rem] text-muted-foreground">
                  上次检测：{{ settings[t.key].lastResult }}
                </p>
                <p class="mt-0.5 font-mono text-[0.5rem] text-muted-foreground">{{ nextText(t) }}</p>
              </div>
              <button
                type="button"
                role="switch"
                :aria-checked="on(t.key)"
                :aria-label="`${on(t.key) ? '关闭' : '开启'}${t.label}`"
                :disabled="Boolean(saving[t.key])"
                class="relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors duration-200 disabled:opacity-50"
                :class="on(t.key) ? 'border-lime-500 bg-lime-400' : 'border-border bg-muted'"
                @click="toggle(t)"
              >
                <span
                  class="absolute top-[0.125rem] h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-all duration-200 ease-out"
                  :style="{ left: on(t.key) ? '1.125rem' : '0.125rem' }"
                />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
    </template>
  </div>
</template>
