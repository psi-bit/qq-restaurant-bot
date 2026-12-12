<script setup>
import { ref, reactive, computed, onMounted, watch } from 'vue';
import {
  Plus, Layers, Trash2, Copy, Check, Ticket, CircleAlert,
} from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Input from '../components/ui/Input.vue';
import Label from '../components/ui/Label.vue';
import Badge from '../components/ui/Badge.vue';
import Alert from '../components/ui/Alert.vue';
import Tabs from '../components/ui/Tabs.vue';
import Modal from '../components/ui/Modal.vue';
import { api } from '../api';

const props = defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast']);

const kindTabs = [
  { value: 'account', label: '账号卡密' },
  { value: 'quota', label: '额度卡密' },
];

const FALLBACK_TYPES = [
  { value: '1h', label: '1小时卡', durationMs: 3600000 },
  { value: '1d', label: '1天卡', durationMs: 86400000 },
  { value: '3d', label: '3天卡', durationMs: 259200000 },
  { value: 'week', label: '周卡', durationMs: 604800000 },
  { value: 'halfmonth', label: '半月卡', durationMs: 1296000000 },
  { value: 'month', label: '月卡', durationMs: 2592000000 },
  { value: 'quarter', label: '季卡', durationMs: 7776000000 },
  { value: 'year', label: '年卡', durationMs: 31536000000 },
  { value: 'forever', label: '永久卡', durationMs: null },
  { value: 'custom', label: '自定义卡', durationMs: null },
];

const UNIT_MS = { minute: 60000, hour: 3600000, day: 86400000 };

const kind = ref('account');
const items = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const types = ref([]);
const summary = ref({ account: 0, quota: 0 });
const loading = ref(false);
const error = ref('');

const selectionMode = ref(false);
const selected = ref([]);
const copiedCode = ref('');
let copyTimer = null;

const genOpen = ref(false);
const genMode = ref('single');
const genForm = reactive({ type: '1d', customValue: 1, customUnit: 'hour', customQuota: 1, count: 10 });
const submitting = ref(false);

const deleteOpen = ref(false);
const deleting = ref(false);

const typeOptions = computed(() => (types.value.length ? types.value : FALLBACK_TYPES));
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
const allSelected = computed(() => items.value.length > 0 && items.value.every((item) => selected.value.includes(item.id)));
const selectedUsedCount = computed(() => items.value.filter((item) => selected.value.includes(item.id) && item.usedAt).length);
const kindName = computed(() => (kind.value === 'account' ? '账号' : '额度'));

function fmtDuration(ms) {
  if (ms == null) return '永久';
  const days = ms / UNIT_MS.day;
  if (Number.isInteger(days)) return `${days} 天`;
  const hours = ms / UNIT_MS.hour;
  if (Number.isInteger(hours)) return `${hours} 小时`;
  return `${Math.round(ms / UNIT_MS.minute)} 分钟`;
}

// 额度卡的时长表示额度有效期（到期只失效额度，不影响账号登录时长）
function durationText(item) {
  const text = fmtDuration(item.durationMs);
  return item.kind === 'quota' ? `额度 ${text}` : text;
}

function typeLabel(item) {
  if (item.type === 'custom') {
    return item.kind === 'quota' ? `自定义额度卡 · ${item.quota} 额度` : '自定义卡';
  }
  const found = typeOptions.value.find((t) => t.value === item.type);
  return found ? found.label : item.type;
}

function optionMeta(option) {
  if (option.value === 'custom') {
    return kind.value === 'quota' ? '自定义额度 · 自定义时长' : '自定义时长';
  }
  if (option.durationMs == null) return '永久有效';
  if (option.quota != null) return `${option.quota} 额度 · ${fmtDuration(option.durationMs)}`;
  return fmtDuration(option.durationMs);
}

function fmtDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function load() {
  loading.value = true;
  error.value = '';
  const { status, data } = await api(
    `/api/admin/card-keys?kind=${kind.value}&page=${page.value}&pageSize=${pageSize}`,
    { auth: true },
  );
  loading.value = false;

  if (status === 200 && data.ok) {
    items.value = data.items || [];
    total.value = data.total || 0;
    types.value = data.types || [];
    summary.value = data.summary || { account: 0, quota: 0 };
    selected.value = selected.value.filter((id) => items.value.some((item) => item.id === id));
  } else {
    items.value = [];
    total.value = 0;
    error.value = data.message || '卡密加载失败';
  }
}

function switchKind(value) {
  if (kind.value === value) return;
  kind.value = value;
  page.value = 1;
  selected.value = [];
  selectionMode.value = false;
  load();
}

watch(page, () => load());
onMounted(load);

function toggleSelect(id) {
  const index = selected.value.indexOf(id);
  if (index >= 0) selected.value.splice(index, 1);
  else selected.value.push(id);
}

function toggleAll() {
  selected.value = allSelected.value ? [] : items.value.map((item) => item.id);
}

function toggleSelectionMode() {
  selectionMode.value = !selectionMode.value;
  if (!selectionMode.value) selected.value = [];
}

async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    const area = document.createElement('textarea');
    area.value = code;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  copiedCode.value = code;
  emit('toast', { message: `已复制卡密 ${code}` });
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { copiedCode.value = ''; }, 1600);
}

function openGenerate(mode) {
  genMode.value = mode;
  genForm.type = kind.value === 'quota' ? 'q1' : '1d';
  genForm.customValue = 1;
  genForm.customUnit = 'day';
  genForm.customQuota = 1;
  genForm.count = mode === 'batch' ? 10 : 1;
  genOpen.value = true;
}

async function submitGenerate() {
  const customMs = genForm.type === 'custom'
    ? Number(genForm.customValue) * UNIT_MS[genForm.customUnit]
    : undefined;
  if (genForm.type === 'custom' && (!customMs || customMs < UNIT_MS.minute)) {
    emit('toast', { message: '自定义时长至少 1 分钟', error: true });
    return;
  }
  if (kind.value === 'quota' && genForm.type === 'custom') {
    const quota = Number.parseInt(genForm.customQuota, 10);
    if (!Number.isInteger(quota) || quota < 1 || quota > 9999) {
      emit('toast', { message: '自定义额度需为 1-9999 的整数', error: true });
      return;
    }
  }
  if (genMode.value === 'batch') {
    const count = Number(genForm.count);
    if (!Number.isInteger(count) || count < 1 || count > 100) {
      emit('toast', { message: '批量数量需为 1-100 的整数', error: true });
      return;
    }
  }

  submitting.value = true;
  const { status, data } = await api('/api/admin/card-keys/generate', {
    method: 'POST',
    auth: true,
    body: {
      kind: kind.value,
      type: genForm.type,
      count: genMode.value === 'batch' ? Number(genForm.count) : 1,
      customMs,
      customQuota: genForm.type === 'custom' ? Number(genForm.customQuota) : undefined,
    },
  });
  submitting.value = false;

  if (status === 201 && data.ok) {
    genOpen.value = false;
    emit('toast', { message: `已生成 ${data.created.length} 张${typeLabel({ type: genForm.type, kind: kind.value })}` });
    if (page.value === 1) load();
    else page.value = 1;
    return;
  }
  emit('toast', { message: data.message || '生成失败', error: true });
}

async function confirmDelete() {
  deleting.value = true;
  const removing = selected.value.length;
  const { status, data } = await api('/api/admin/card-keys/delete', {
    method: 'POST',
    auth: true,
    body: { ids: selected.value },
  });
  deleting.value = false;

  if (status === 200 && data.ok) {
    deleteOpen.value = false;
    selectionMode.value = false;
    selected.value = [];
    const revoked = Number(data.revoked) || 0;
    emit('toast', {
      message: `已删除 ${data.removed} 张卡密${revoked ? `，${revoked} 个账号的许可/额度已回收` : ''}`,
      error: revoked > 0,
    });
    if (items.value.length <= removing && page.value > 1) page.value -= 1;
    else load();
    return;
  }
  emit('toast', { message: data.message || '删除失败', error: true });
}
</script>

<template>
  <section class="min-w-0 border border-border bg-card">
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
      <div class="flex items-center gap-2">
        <Ticket class="h-4 w-4 text-accent" :stroke-width="1.8" />
        <span class="text-sm font-semibold">卡密管理</span>
        <span class="font-mono text-[0.625rem] text-muted-foreground">
          账号 {{ summary.account }} 张 / 额度 {{ summary.quota }} 张
        </span>
      </div>
      <span class="font-mono text-xs text-muted-foreground">SLOT / 卡密</span>
    </header>

    <div class="flex flex-wrap items-end justify-between gap-4 px-5 pt-4">
      <Tabs :model-value="kind" :tabs="kindTabs" class="min-w-[220px]" @update:model-value="switchKind" />
      <div class="flex flex-wrap gap-2 pb-0.5">
        <Button size="sm" @click="openGenerate('single')">
          <Plus class="h-4 w-4" /> 生成卡密
        </Button>
        <Button size="sm" variant="outline" @click="openGenerate('batch')">
          <Layers class="h-4 w-4" /> 批量生成卡密
        </Button>
        <Button size="sm" variant="ghost" @click="toggleSelectionMode">
          <Trash2 class="h-4 w-4" /> {{ selectionMode ? '取消删除' : '删除卡密' }}
        </Button>
      </div>
    </div>

    <div v-if="selectionMode" class="mt-4 flex flex-wrap items-center gap-3 border-y border-border bg-muted/60 px-5 py-2.5 text-sm">
      <label class="flex cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          class="h-4 w-4 accent-[var(--primary)]"
          :checked="allSelected"
          @change="toggleAll"
        >
        全选本页
      </label>
      <span class="text-muted-foreground">已选 {{ selected.length }} 项</span>
      <div class="ml-auto flex gap-2">
        <Button size="sm" variant="ghost" @click="toggleSelectionMode">取消</Button>
        <Button size="sm" :disabled="selected.length === 0" @click="deleteOpen = true">
          <Trash2 class="h-4 w-4" /> 删除选中
        </Button>
      </div>
    </div>

    <div v-if="error" class="p-5">
      <Alert variant="destructive">
        <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
        {{ error }}
      </Alert>
    </div>

    <template v-else>
      <div class="overflow-x-auto">
        <table class="w-full min-w-[1020px] border-collapse text-sm">
          <thead>
            <tr class="border-b border-border bg-muted/40 text-left font-mono text-[0.625rem] font-bold uppercase tracking-[0.08em] text-muted-foreground">
              <th v-if="selectionMode" class="w-10 px-3 py-3" />
              <th class="min-w-[238px] px-3 py-3">卡密详情</th>
              <th class="px-3 py-3">卡密类型</th>
              <th class="px-3 py-3">有效时间</th>
              <th class="px-3 py-3">生成时间</th>
              <th class="px-3 py-3">生成账号</th>
              <th class="px-3 py-3">使用时间</th>
              <th class="px-3 py-3">使用账号</th>
            </tr>
          </thead>
          <tbody>
            <template v-if="loading">
              <tr v-for="n in 6" :key="`sk-${n}`" class="border-b border-border/60">
                <td v-if="selectionMode" class="px-3 py-3" />
                <td v-for="c in 7" :key="c" class="px-3 py-3">
                  <span class="block h-3.5 animate-pulse rounded-sm bg-muted" :style="{ width: `${45 + ((n * c) % 40)}%` }" />
                </td>
              </tr>
            </template>

            <tr
              v-for="item in items"
              v-else
              :key="item.id"
              class="border-b border-border/60 transition-colors last:border-b-0 hover:bg-muted/40"
            >
              <td v-if="selectionMode" class="px-3 py-3">
                <input
                  type="checkbox"
                  class="h-4 w-4 accent-[var(--primary)]"
                  :checked="selected.includes(item.id)"
                  @change="toggleSelect(item.id)"
                >
              </td>
              <td class="px-3 py-3">
                <button
                  type="button"
                  class="group inline-flex items-center gap-2 whitespace-nowrap font-mono text-[0.8125rem] font-semibold tracking-wide transition-colors hover:text-primary"
                  title="点击复制"
                  @click="copyCode(item.code)"
                >
                  {{ item.code }}
                  <Check v-if="copiedCode === item.code" class="h-3.5 w-3.5 text-success" />
                  <Copy v-else class="h-3.5 w-3.5 text-muted-foreground transition-colors group-hover:text-primary" />
                </button>
              </td>
              <td class="px-3 py-3">
                <Badge variant="quiet">{{ typeLabel(item) }}</Badge>
              </td>
              <td class="whitespace-nowrap px-3 py-3 font-mono text-xs">{{ durationText(item) }}</td>
              <td class="whitespace-nowrap px-3 py-3 font-mono text-xs text-muted-foreground">{{ fmtDate(item.createdAt) }}</td>
              <td class="whitespace-nowrap px-3 py-3 text-xs">{{ item.createdBy?.email || '—' }}</td>
              <td class="whitespace-nowrap px-3 py-3 font-mono text-xs">
                <span v-if="item.usedAt">{{ fmtDate(item.usedAt) }}</span>
                <span v-else class="text-muted-foreground">未使用</span>
              </td>
              <td class="whitespace-nowrap px-3 py-3 text-xs">
                <span v-if="item.usedBy?.email">{{ item.usedBy.email }}</span>
                <span v-else class="text-muted-foreground">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="!loading && items.length === 0" class="flex flex-col items-center justify-center px-5 py-16 text-center">
        <span class="grid h-14 w-14 place-items-center border border-ink bg-butter">
          <Ticket class="h-6 w-6 text-ink" :stroke-width="1.6" />
        </span>
        <p class="mt-4 font-display text-xl font-bold">还没有{{ kindName }}卡密</p>
        <p class="mt-1 text-sm text-muted-foreground">生成后在这里查看、复制与删除</p>
        <Button size="sm" class="mt-4" @click="openGenerate('single')">
          <Plus class="h-4 w-4" /> 生成第一张
        </Button>
      </div>

      <footer v-if="total > 0" class="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-xs text-muted-foreground">
        <span>共 {{ total }} 条 · 第 {{ page }} / {{ totalPages }} 页</span>
        <div class="flex gap-2">
          <Button size="sm" variant="outline" :disabled="page <= 1" @click="page -= 1">上一页</Button>
          <Button size="sm" variant="outline" :disabled="page >= totalPages" @click="page += 1">下一页</Button>
        </div>
      </footer>
    </template>
  </section>

  <Modal
    :open="genOpen"
    :title="genMode === 'batch' ? '批量生成卡密' : '生成卡密'"
    :subtitle="kind === 'account' ? '账号卡密 · 用于开通或续期网页账号许可（注册时也必须使用账号卡密）' : '额度卡密 · 增加游戏账号额度，有效时间指该额度的有效天数'"
    width="max-w-2xl"
    @close="genOpen = false"
  >
    <div class="space-y-5">
      <div>
        <Label>卡密类型</Label>
        <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button
            v-for="option in typeOptions"
            :key="option.value"
            type="button"
            class="border px-3 py-2 text-left transition-colors duration-200 ease-out-quart"
            :class="genForm.type === option.value
              ? 'border-ink bg-ink text-background'
              : 'border-border hover:border-primary'"
            @click="genForm.type = option.value"
          >
            <span class="flex items-center justify-between gap-2">
              <span class="text-sm font-semibold">{{ option.label }}</span>
              <Check v-if="genForm.type === option.value" class="h-3.5 w-3.5" />
            </span>
            <span
              class="mt-0.5 block font-mono text-[0.625rem]"
              :class="genForm.type === option.value ? 'text-background/70' : 'text-muted-foreground'"
            >
              {{ optionMeta(option) }}
            </span>
          </button>
        </div>
      </div>

      <div v-if="genForm.type === 'custom'" class="grid gap-3" :class="kind === 'quota' ? 'sm:grid-cols-3' : 'sm:grid-cols-[1fr_150px]'">
        <div v-if="kind === 'quota'">
          <Label for="custom-quota">自定义额度</Label>
          <Input id="custom-quota" v-model="genForm.customQuota" type="number" min="1" max="9999" />
        </div>
        <div>
          <Label for="custom-value">自定义时长</Label>
          <Input id="custom-value" v-model="genForm.customValue" type="number" min="1" />
        </div>
        <div>
          <Label for="custom-unit">单位</Label>
          <select
            id="custom-unit"
            v-model="genForm.customUnit"
            class="h-[42px] w-full border-0 border-b border-input bg-transparent px-0 text-sm outline-none focus:border-primary"
          >
            <option value="minute">分钟</option>
            <option value="hour">小时</option>
            <option value="day">天</option>
          </select>
        </div>
      </div>

      <div v-if="genMode === 'batch'">
        <Label for="gen-count">生成数量</Label>
        <Input id="gen-count" v-model="genForm.count" type="number" min="1" max="100" />
        <p class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">单次最多 100 张</p>
      </div>

      <p v-if="kind === 'quota'" class="border-l-2 border-accent pl-3 font-mono text-[0.6875rem] leading-relaxed text-muted-foreground">
        有效时间 = 兑换后额度的有效天数。到期只失效这部分额度，不影响账号卡密带来的登录时间。
      </p>

      <p class="font-mono text-[0.6875rem] text-muted-foreground">生成账号：{{ account.email || '—' }}</p>
    </div>

    <template #footer>
      <Button variant="ghost" size="sm" @click="genOpen = false">取消</Button>
      <Button size="sm" :loading="submitting" @click="submitGenerate">确认生成</Button>
    </template>
  </Modal>

  <Modal
    :open="deleteOpen"
    title="删除卡密"
    :subtitle="`将删除 ${selected.length} 张${kindName}卡密${selectedUsedCount ? `，其中 ${selectedUsedCount} 张已使用` : ''}，删除后不可恢复`"
    @close="deleteOpen = false"
  >
    <Alert variant="destructive">
      <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
      <p class="text-sm leading-relaxed">
        卡密是许可的唯一凭证。<strong>删除已使用的卡密会立即回收对应账号的许可时间或额度</strong>：账号时间会被置为 0，该账号将无法登录，额度卡则会扣回对应额度。
        {{ selectedUsedCount ? `当前选中项中有 ${selectedUsedCount} 张已使用。` : '' }}
      </p>
    </Alert>
    <template #footer>
      <Button variant="ghost" size="sm" @click="deleteOpen = false">取消</Button>
      <Button size="sm" :loading="deleting" @click="confirmDelete">确认删除</Button>
    </template>
  </Modal>
</template>
