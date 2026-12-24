<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import {
  Bot, Save, RefreshCw, ChevronDown, ChevronUp, SlidersHorizontal,
  TrendingUp, Store, Users, Settings2, CircleCheck, CircleAlert,
} from '@lucide/vue';
import { api } from '../api';
import Button from '../components/ui/Button.vue';
import Alert from '../components/ui/Alert.vue';

const emit = defineEmits(['toast']);

/** 模块分组：与后端 task.group 一一对应 */
const GROUPS = [
  { key: 'general', title: '总设置', desc: '升级、升星与任务奖励', icon: TrendingUp, chip: '59 130 246' },
  { key: 'business', title: '经营设置', desc: '菜单、员工、宠物与商城', icon: Store, chip: '16 185 129' },
  { key: 'social', title: '社交设置', desc: '偷师、揭发、蹭饭、邮件与拜访', icon: Users, chip: '245 158 11' },
  { key: 'system', title: '系统设置', desc: '商城读取、购买与道具使用', icon: Settings2, chip: '139 92 246' },
];

const tasks = ref([]);
const settings = ref({});
const strategyFields = ref([]);
const strategy = ref({});
const drafts = ref({});
const accountName = ref('');
const online = ref(false);
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const expanded = ref({});
let timer = null;

const tasksOf = (group) => tasks.value.filter((t) => t.group === group);
const on = (key) => Boolean(settings.value[key] && settings.value[key].enabled);

/** 策略有未保存改动时才允许点「保存配置」 */
const dirty = computed(() => strategyFields.value.some((f) => {
  const cur = strategy.value[f.key];
  const draft = drafts.value[f.key];
  if (f.type === 'ids') return String(draft ?? '') !== (Array.isArray(cur) ? cur.join(',') : String(cur ?? ''));
  return String(draft ?? '') !== String(cur ?? '');
}));

function fmtInterval(min) {
  const n = Number(min) || 0;
  if (n >= 60 && n % 60 === 0) return `${n / 60}小时`;
  if (n >= 60) return `${Math.floor(n / 60)}小时${n % 60}分钟`;
  return `${n}分钟`;
}

/** 把后端值转成输入框能直接显示的字符串 */
function toDraft(field, value) {
  if (field.type === 'ids') return Array.isArray(value) ? value.join(',') : String(value ?? '');
  return String(value ?? '');
}

function apply(data) {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data.tasks)) tasks.value = data.tasks;
  if (data.settings) settings.value = data.settings;
  if (Array.isArray(data.strategyFields)) strategyFields.value = data.strategyFields;
  if (data.strategy) strategy.value = data.strategy;
  accountName.value = data.accountName || '';
  online.value = Boolean(data.online);
  const next = {};
  for (const f of strategyFields.value) next[f.key] = toDraft(f, strategy.value[f.key]);
  drafts.value = next;
}

async function load(silent = false) {
  if (!silent) loading.value = true;
  error.value = '';
  const { status, data } = await api('/api/game/settings', { auth: true });
  loading.value = false;
  if (status === 200 && data.ok) {
    apply(data);
    return;
  }
  error.value = data.message || '读取自动化设置失败';
}

async function toggle(task) {
  const next = !on(task.key);
  settings.value = { ...settings.value, [task.key]: { ...(settings.value[task.key] || {}), enabled: next } };
  const { status, data } = await api('/api/game/settings', {
    method: 'POST',
    auth: true,
    body: { key: task.key, enabled: next },
  });
  if (status === 200 && data.ok) {
    settings.value = data.settings;
    emit('toast', { message: `${task.label}已${next ? '开启' : '关闭'}` });
    return;
  }
  // 失败要回滚，否则开关显示的和实际配置不一致
  settings.value = { ...settings.value, [task.key]: { ...(settings.value[task.key] || {}), enabled: !next } };
  emit('toast', { message: data.message || '保存失败', error: true });
}

async function saveInterval(task, minutes) {
  const n = Math.floor(Number(minutes));
  if (!Number.isFinite(n) || n < task.minMinutes || n > task.maxMinutes) {
    emit('toast', { message: `检测间隔需在 ${fmtInterval(task.minMinutes)} ~ ${fmtInterval(task.maxMinutes)} 之间`, error: true });
    return;
  }
  const { status, data } = await api('/api/game/settings', {
    method: 'POST',
    auth: true,
    body: { key: task.key, intervalMinutes: n },
  });
  if (status === 200 && data.ok) {
    settings.value = data.settings;
    emit('toast', { message: `${task.label}检测间隔已改为 ${fmtInterval(n)}` });
    return;
  }
  emit('toast', { message: data.message || '保存失败', error: true });
}

/** 批量保存策略：只提交改动过的字段 */
async function saveStrategy() {
  if (!dirty.value || saving.value) return;
  const patch = {};
  for (const f of strategyFields.value) {
    const draft = drafts.value[f.key];
    const cur = strategy.value[f.key];
    if (f.type === 'ids') {
      const curText = Array.isArray(cur) ? cur.join(',') : String(cur ?? '');
      if (String(draft ?? '') !== curText) patch[f.key] = String(draft ?? '');
    } else if (String(draft ?? '') !== String(cur ?? '')) {
      patch[f.key] = f.type === 'bool' ? draft === true || draft === 'true' : Number(draft);
    }
  }
  if (!Object.keys(patch).length) return;

  saving.value = true;
  const { status, data } = await api('/api/game/strategy', { method: 'POST', auth: true, body: { patch } });
  saving.value = false;
  if (status === 200 && data.ok) {
    strategy.value = data.strategy;
    const next = {};
    for (const f of strategyFields.value) next[f.key] = toDraft(f, strategy.value[f.key]);
    drafts.value = next;
    emit('toast', { message: '策略配置已保存' });
    return;
  }
  emit('toast', { message: data.message || '策略保存失败', error: true });
}

function resetStrategy() {
  const next = {};
  for (const f of strategyFields.value) next[f.key] = toDraft(f, strategy.value[f.key]);
  drafts.value = next;
}

function stepDraft(field, delta) {
  const cur = Number(drafts.value[field.key]);
  const base = Number.isFinite(cur) ? cur : field.def;
  const next = Math.min(field.max, Math.max(field.min, base + delta));
  drafts.value = { ...drafts.value, [field.key]: String(next) };
}

onMounted(() => {
  load();
  timer = setInterval(() => {
    if (document.visibilityState !== 'hidden' && !dirty.value) load(true);
  }, 20000);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
  timer = null;
});
</script>

<template>
  <div class="page-shell">
    <header class="surface surface-pad flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <div class="card-head">
          <span class="icon-chip" style="--chip: 59 130 246"><Bot class="h-4 w-4" /></span>
          <div class="min-w-0">
            <h1 class="section-title">自动化中心</h1>
            <p class="section-subtitle">关闭的模块不会生成任务，也不会继续发送协议请求。</p>
          </div>
        </div>
        <p class="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <span class="status-dot" :class="online ? 'online' : 'error'"></span>
          当前游戏账号：<strong class="text-foreground">{{ accountName || '未选择' }}</strong>
          <span class="text-border">·</span>
          {{ online ? '在线，自动化运行中' : '离线，自动化已暂停' }}
        </p>
      </div>
      <div class="flex items-center gap-2">
        <Button variant="outline" size="sm" :disabled="loading" @click="load()">
          <RefreshCw class="h-3.5 w-3.5" /> 刷新
        </Button>
        <Button size="sm" :disabled="!dirty" :loading="saving" @click="saveStrategy">
          <Save class="h-3.5 w-3.5" /> 保存配置
        </Button>
      </div>
    </header>

    <Alert v-if="error" variant="destructive">
      <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
      {{ error }}
    </Alert>

    <!-- ───────────── 自动化模块 ───────────── -->
    <section v-for="group in GROUPS" :key="group.key" class="surface surface-pad">
      <div class="card-head mb-3">
        <span class="icon-chip" :style="{ '--chip': group.chip }">
          <component :is="group.icon" class="h-4 w-4" />
        </span>
        <div class="min-w-0">
          <h2 class="section-title">{{ group.title }}</h2>
          <p class="section-subtitle">{{ group.desc }}</p>
        </div>
      </div>

      <div class="space-y-2">
        <div
          v-for="task in tasksOf(group.key)"
          :key="task.key"
          class="rounded-md border border-border bg-muted/40 px-4 py-3"
        >
          <div class="flex items-start gap-3">
            <span class="icon-chip mt-0.5" :style="{ '--chip': group.chip }">
              <CircleCheck class="h-4 w-4" />
            </span>
            <div class="min-w-0 flex-1">
              <strong class="block text-sm font-bold">{{ task.label }}</strong>
              <small class="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{{ task.desc }}</small>
              <p v-if="settings[task.key] && settings[task.key].lastResult" class="mt-1 text-[11px] text-muted-foreground">
                上次检测：{{ settings[task.key].lastResult }}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="String(on(task.key))"
              :aria-label="`${task.label}开关`"
              class="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200"
              :class="on(task.key) ? 'bg-primary' : 'bg-[#cbd5e1]'"
              @click="toggle(task)"
            >
              <span
                class="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200"
                :class="on(task.key) ? 'left-[22px]' : 'left-0.5'"
              ></span>
            </button>
          </div>

          <div v-if="on(task.key)" class="mt-3 border-t border-border pt-2.5">
            <button
              type="button"
              class="flex w-full items-center justify-between text-[11px] text-muted-foreground"
              @click="expanded = { ...expanded, [task.key]: !expanded[task.key] }"
            >
              <span>检测间隔：{{ fmtInterval(settings[task.key]?.intervalMinutes ?? task.defaultMinutes) }}</span>
              <component :is="expanded[task.key] ? ChevronUp : ChevronDown" class="h-3.5 w-3.5" />
            </button>
            <div v-if="expanded[task.key]" class="mt-2 flex flex-wrap items-center gap-2">
              <input
                :value="settings[task.key]?.intervalMinutes ?? task.defaultMinutes"
                type="number"
                :min="task.minMinutes"
                :max="task.maxMinutes"
                class="h-8 w-24 rounded-[9px] border border-border bg-card px-2.5 text-sm tabular-nums outline-none focus:border-primary"
                @change="saveInterval(task, $event.target.value)"
              >
              <span class="text-[11px] text-muted-foreground">
                分钟 · 范围 {{ task.minText }} ~ {{ task.maxText }} · 默认 {{ task.defaultText }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ───────────── 消费与频率策略 ───────────── -->
    <section class="surface surface-pad">
      <div class="card-head mb-3">
        <span class="icon-chip" style="--chip: 245 158 11"><SlidersHorizontal class="h-4 w-4" /></span>
        <div class="min-w-0">
          <h2 class="section-title">消费与频率策略</h2>
          <p class="section-subtitle">所有花钱动作都受「最低金币」约束；改动后需点右上角「保存配置」才会生效。</p>
        </div>
      </div>

      <div class="grid gap-3 md:grid-cols-2">
        <div
          v-for="field in strategyFields"
          :key="field.key"
          class="flex items-start justify-between gap-3 rounded-md border border-border bg-muted/40 px-4 py-3"
        >
          <div class="min-w-0">
            <strong class="block text-sm font-bold">{{ field.label }}</strong>
            <small class="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{{ field.desc }}</small>
            <small v-if="field.type === 'int'" class="mt-1 block text-[10.5px] text-muted-foreground">
              范围 {{ field.min }} ~ {{ field.max }} · 默认 {{ field.def }}
            </small>
          </div>

          <!-- 开关 -->
          <button
            v-if="field.type === 'bool'"
            type="button"
            role="switch"
            :aria-checked="String(drafts[field.key] === 'true' || drafts[field.key] === true)"
            :aria-label="`${field.label}开关`"
            class="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200"
            :class="(drafts[field.key] === 'true' || drafts[field.key] === true) ? 'bg-primary' : 'bg-[#cbd5e1]'"
            @click="drafts = { ...drafts, [field.key]: (drafts[field.key] === 'true' || drafts[field.key] === true) ? 'false' : 'true' }"
          >
            <span
              class="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200"
              :class="(drafts[field.key] === 'true' || drafts[field.key] === true) ? 'left-[22px]' : 'left-0.5'"
            ></span>
          </button>

          <!-- 整数：带上下箭头的步进框 -->
          <div v-else-if="field.type === 'int'" class="flex shrink-0 items-stretch overflow-hidden rounded-[9px] border border-border bg-card">
            <input
              v-model="drafts[field.key]"
              type="number"
              :min="field.min"
              :max="field.max"
              class="h-9 w-24 px-2.5 text-center text-sm tabular-nums outline-none"
            >
            <div class="flex flex-col border-l border-border">
              <button type="button" class="grid h-[18px] w-7 place-items-center text-muted-foreground hover:bg-muted" aria-label="增加" @click="stepDraft(field, 1)">
                <ChevronUp class="h-3 w-3" />
              </button>
              <button type="button" class="grid h-[18px] w-7 place-items-center border-t border-border text-muted-foreground hover:bg-muted" aria-label="减少" @click="stepDraft(field, -1)">
                <ChevronDown class="h-3 w-3" />
              </button>
            </div>
          </div>

          <!-- ID 列表 -->
          <input
            v-else
            v-model="drafts[field.key]"
            type="text"
            inputmode="numeric"
            placeholder="留空不启用"
            class="h-9 w-40 shrink-0 rounded-[9px] border border-border bg-card px-2.5 text-sm outline-none focus:border-primary"
          >
        </div>
      </div>

      <div v-if="dirty" class="card-foot">
        <span>有未保存的策略改动</span>
        <button type="button" class="text-link" @click="resetStrategy">放弃改动</button>
      </div>
    </section>
  </div>
</template>
