<script setup>
import { ref, computed, onMounted } from 'vue';
import {
  Users, Gamepad2, KeyRound, Ban, ShieldCheck, Trash2, CircleAlert, UserCog, Check,
  Plus, Eye, EyeOff, Coins, Gem, Play, Square, RefreshCw, ArrowLeftRight,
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
const emit = defineEmits(['toast', 'account-switched']);

const isAdmin = computed(() => props.account?.role === 'admin');

// 网页账号列表仅管理员可见；游戏账号任何账号都可以查看
const kindTabs = computed(() => (isAdmin.value
  ? [
    { value: 'web', label: '网页账号' },
    { value: 'game', label: '游戏账号' },
  ]
  : [{ value: 'game', label: '游戏账号' }]));

const kind = ref(props.account?.role === 'admin' ? 'web' : 'game');
const items = ref([]);
const total = ref(0);
const loading = ref(false);
const error = ref('');
const reserved = ref(false);
const summary = ref({ web: 0, banned: 0 });
const defaultPassword = ref('123456');

const actionTarget = ref(null);
const actionType = ref('');
const acting = ref(false);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// 封禁时长档位；自定义档按「天」输入
const BAN_OPTIONS = [
  { value: '1h', label: '1 小时', ms: 1 * HOUR },
  { value: '12h', label: '12 小时', ms: 12 * HOUR },
  { value: '1d', label: '1 天', ms: 1 * DAY },
  { value: '3d', label: '3 天', ms: 3 * DAY },
  { value: '5d', label: '5 天', ms: 5 * DAY },
  { value: '7d', label: '7 天', ms: 7 * DAY },
  { value: '30d', label: '30 天', ms: 30 * DAY },
  { value: '90d', label: '90 天', ms: 90 * DAY },
  { value: '3650d', label: '3650 天', ms: 3650 * DAY },
  { value: 'custom', label: '自定义', ms: null },
];

const banForm = ref({ type: '1d', customDays: 1 });

const banDurationMs = computed(() => {
  const option = BAN_OPTIONS.find((item) => item.value === banForm.value.type);
  if (!option) return 0;
  if (option.value === 'custom') {
    const days = Number(banForm.value.customDays);
    if (!Number.isFinite(days) || days < 1 || days > 3650) return 0;
    return Math.round(days * DAY);
  }
  return option.ms;
});

const banDurationText = computed(() => {
  const ms = banDurationMs.value;
  if (!ms) return '';
  return ms < DAY ? `${Math.round(ms / HOUR)} 小时` : `${Math.round(ms / DAY)} 天`;
});

function roleVariant(role) {
  if (role === 'admin') return 'role-admin';
  if (role === 'svip') return 'role-svip';
  if (role === 'vip') return 'role-vip';
  return 'role-user';
}

const ROLE_OPTIONS = [
  { value: 'admin', label: '管理员', desc: '可进入卡密与账号管理，无限时长与额度' },
  { value: 'svip', label: 'SVIP用户', desc: '高级身份标记' },
  { value: 'vip', label: 'VIP用户', desc: '普通会员身份标记' },
  { value: 'user', label: '普通用户', desc: '默认身份' },
];

const roleForm = ref('user');

const actionCopy = computed(() => {
  if (actionType.value === 'reset') {
    return {
      title: '重置密码',
      subtitle: actionTarget.value?.email || '',
      confirm: '确认重置',
      body: `重置后密码固定为 ${defaultPassword.value}，该账号当前的登录状态会立即失效。`,
    };
  }
  if (actionType.value === 'delete') {
    return {
      title: '删除账号',
      subtitle: actionTarget.value?.email || '',
      confirm: '确认删除',
      body: '删除后该账号无法登录，已使用的卡密记录会保留但不再关联此账号。此操作不可恢复。',
    };
  }
  if (actionType.value === 'role') {
    const next = ROLE_OPTIONS.find((item) => item.value === roleForm.value);
    return {
      title: '修改身份',
      subtitle: actionTarget.value?.email || '',
      confirm: next && next.value !== actionTarget.value?.role ? `改为 ${next.label}` : '请选择新身份',
      body: '身份决定该账号的页面权限与权益标记，修改后立即生效。管理员身份可进入卡密与账号管理页。',
    };
  }
  const banned = Boolean(actionTarget.value?.banned);
  return {
    title: banned ? '解除封禁' : '封禁账号',
    subtitle: actionTarget.value?.email || '',
    confirm: banned ? '确认解封' : (banDurationText.value ? `确认封禁 ${banDurationText.value}` : '确认封禁'),
    body: banned
      ? '解封后该账号可以立即重新登录网页。'
      : '封禁后该账号立即失去登录能力，到期自动解封；账号卡密时长与额度卡密有效期照常计时，不会暂停。',
  };
});

function fmtDateTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function latestCard(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return list[0];
}

async function load() {
  if (!isAdmin.value && kind.value !== 'game') kind.value = 'game';
  loading.value = true;
  error.value = '';
  const { status, data } = await api(`/api/accounts?kind=${kind.value}`, { auth: true });
  loading.value = false;
  if (status !== 200 || !data.ok) {
    error.value = data.message || '账号列表加载失败';
    return;
  }
  items.value = data.items || [];
  total.value = data.total || 0;
  reserved.value = Boolean(data.reserved);
  summary.value = data.summary || { web: 0, banned: 0 };
  if (data.defaultPassword) defaultPassword.value = data.defaultPassword;
}

function switchKind(value) {
  if (value === kind.value) return;
  kind.value = value;
  items.value = [];
  load();
}

function ask(target, type) {
  if (target?.isSelf && type !== 'reset') {
    const map = { ban: '不能对当前登录账号执行该操作', delete: '不能删除当前登录账号', role: '不能修改当前登录账号的身份' };
    emit('toast', { message: map[type] || '不能对当前登录账号执行该操作', error: true });
    return;
  }
  if (target?.protected && (type === 'ban' || type === 'delete')) {
    emit('toast', { message: '管理员账号受保护，需先改身份再操作', error: true });
    return;
  }
  if (type === 'ban' && !target?.banned) {
    banForm.value = { type: '1d', customDays: 1 };
  }
  if (type === 'role') {
    roleForm.value = target?.role || 'user';
  }
  actionTarget.value = target;
  actionType.value = type;
}

function closeAction() {
  if (acting.value) return;
  actionTarget.value = null;
  actionType.value = '';
}

async function submitAction() {
  const target = actionTarget.value;
  if (!target) return;
  acting.value = true;

  let endpoint = '';
  let body = { id: target.id };
  if (actionType.value === 'reset') {
    endpoint = '/api/admin/accounts/reset-password';
  } else if (actionType.value === 'role') {
    endpoint = '/api/admin/accounts/role';
    if (!roleForm.value || roleForm.value === target.role) {
      acting.value = false;
      emit('toast', { message: '请选择与当前不同的身份', error: true });
      return;
    }
    body = { id: target.id, role: roleForm.value };
  } else if (actionType.value === 'ban') {
    endpoint = '/api/admin/accounts/ban';
    const nextBanned = !target.banned;
    if (nextBanned && !banDurationMs.value) {
      acting.value = false;
      emit('toast', { message: '请输入 1-3650 天的封禁时长', error: true });
      return;
    }
    body = nextBanned
      ? { id: target.id, banned: true, durationMs: banDurationMs.value }
      : { id: target.id, banned: false };
  } else {
    endpoint = '/api/admin/accounts/delete';
    body = { ids: [target.id] };
  }

  const { status, data } = await api(endpoint, { method: 'POST', body, auth: true });
  acting.value = false;

  if (status === 200 && data.ok) {
    actionTarget.value = null;
    actionType.value = '';
    emit('toast', { message: data.message || '操作成功' });
    load();
    return;
  }
  emit('toast', { message: data.message || '操作失败', error: true });
}

/* ------------------------- 游戏账号（服务端持久化，令牌维持登录） ------------------------- */
const gameAccounts = ref([]);
const brokenAvatars = ref({});
const onlineGameCount = computed(() => gameAccounts.value.filter((item) => item.status === 'online').length);

function fmtNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('zh-CN');
}
const gameLoading = ref(false);
const gameError = ref('');

const gameFormOpen = ref(false);
const gameFormMode = ref('create');
const gameSaving = ref(false);
const gameForm = ref({ id: '', name: '', qq: '', token: '', accountValue: '', hashKey: '' });
const gameFormErrors = ref({});

// 协议端通道（预留接口）
const provider = ref({ configured: false, enabled: false, baseUrl: '', accessToken: '', hasToken: false, codeAction: '', codeField: '', appid: '' });
const providerOpen = ref(false);
const providerSaving = ref(false);
const providerTesting = ref(false);
const providerResult = ref(null);
const providerTokenInput = ref('');

const deleteOpen = ref(false);
const deleteTarget = ref(null);
const deleteCountdown = ref(0);
const deleteBusy = ref(false);
let deleteTimer = null;
const busyIds = ref({});

const GAME_STATUS = {
  idle: '未运行', connecting: '连接中', online: '在线',
  offline: '掉线重连中', stopped: '已停止', error: '异常',
};

function gameStatusLabel(status) {
  return GAME_STATUS[status] || status || '未知';
}

function gameStatusVariant(status) {
  if (status === 'online') return 'success';
  if (status === 'error') return 'destructive';
  return 'quiet';
}

function gameInitial(item) {
  const text = item.name || item.playerName || '?';
  return text.slice(0, 1).toUpperCase();
}

async function loadGameAccounts() {
  gameLoading.value = true;
  gameError.value = '';
  const { status, data } = await api('/api/game/accounts', { auth: true });
  gameLoading.value = false;
  if (status === 200 && data.ok) {
    gameAccounts.value = data.items || [];
    return;
  }
  gameError.value = data.message || '游戏账号加载失败';
}

function openCreateGame() {
  gameFormMode.value = 'create';
  gameForm.value = { id: '', name: '', qq: '', token: '', accountValue: '', hashKey: '' };
  gameFormErrors.value = {};
  gameFormOpen.value = true;
}

function openEditGame(item) {
  gameFormMode.value = 'edit';
  gameForm.value = {
    id: item.id,
    name: item.name,
    qq: item.qq || '',
    token: '',
    accountValue: '',
    hashKey: '',
  };
  gameFormErrors.value = {};
  gameFormOpen.value = true;
}

function closeGameForm() {
  if (gameSaving.value) return;
  gameFormOpen.value = false;
  gameFormErrors.value = {};
}

/** 三值来自 QQMiniCode 抓包工具：token 32hex / account_value 32hex / hash_key 数字 */
function normalizeTriple(raw) {
  return {
    token: String((raw && raw.token) || '').trim(),
    accountValue: String((raw && raw.accountValue) || '').trim().toUpperCase(),
    hashKey: String((raw && raw.hashKey) || '').trim(),
  };
}

function validateGameForm() {
  const form = gameForm.value;
  const errors = {};
  const name = form.name.trim();
  const { token, accountValue, hashKey } = normalizeTriple(form);
  if (name.length < 2 || name.length > 32) errors.name = '账号名称需 2-32 个字符';
  if (form.qq.trim() && !/^\d{5,12}$/.test(form.qq.trim())) errors.qq = 'QQ 号需为 5-12 位数字';
  if (token && !/^[0-9A-Fa-f]{32}$/.test(token)) errors.token = 'token 需为 32 位十六进制';
  if (accountValue && !/^[0-9A-F]{32}$/.test(accountValue)) errors.accountValue = 'account_value 需为 32 位十六进制';
  if (hashKey && !/^\d{6,20}$/.test(hashKey)) errors.hashKey = 'hash_key 需为 6-20 位数字';
  // 新建必须给三值；修改时留空表示沿用现有凭证
  if (gameFormMode.value === 'create') {
    if (!token) errors.token = '请填入 token';
    if (!accountValue) errors.accountValue = '请填入 account_value';
    if (!hashKey) errors.hashKey = '请填入 hash_key';
  }
  gameFormErrors.value = errors;
  return Object.keys(errors).length === 0;
}

async function submitGameForm() {
  if (!validateGameForm()) return;
  gameSaving.value = true;
  const form = gameForm.value;
  const triple = normalizeTriple(form);
  const body = {
    name: form.name.trim(),
    qq: form.qq.trim(),
    token: triple.token,
    account_value: triple.accountValue,
    hash_key: triple.hashKey,
  };
  if (gameFormMode.value === 'edit') body.id = form.id;

  const endpoint = gameFormMode.value === 'create' ? '/api/game/accounts' : '/api/game/accounts/update';
  const { status, data } = await api(endpoint, { method: 'POST', body, auth: true });

  if (status !== 200 && status !== 201) {
    gameSaving.value = false;
    emit('toast', { message: data.message || '保存失败', error: true });
    return;
  }

  // 新建弹窗按钮是「保存并启动」：创建成功后紧接着用一次性 Code 启动上线
  if (gameFormMode.value === 'create' && data.account?.id) {
    const startRes = await api('/api/game/accounts/start', {
      method: 'POST',
      body: { id: data.account.id },
      auth: true,
    });
    gameSaving.value = false;
    gameFormOpen.value = false;
    loadGameAccounts();
    if (startRes.status === 200 && startRes.data.ok) {
      emit('toast', { message: '游戏账号已添加并上线' });
    } else {
      emit('toast', { message: `账号已添加，但启动失败：${startRes.data.message || '请检查 token / account_value / hash_key'}`, error: true });
    }
    return;
  }

  gameSaving.value = false;
  gameFormOpen.value = false;
  emit('toast', { message: data.message || '已保存', error: data.started === false });
  loadGameAccounts();
}

/* ------------------------- 协议端通道 ------------------------- */

async function loadProvider() {
  const { status, data } = await api('/api/game/provider', { auth: true });
  if (status === 200 && data.ok) provider.value = data.provider;
}

function openProvider() {
  providerResult.value = null;
  providerTokenInput.value = '';
  providerOpen.value = true;
  loadProvider();
}

async function saveProvider() {
  providerSaving.value = true;
  const body = {
    baseUrl: provider.value.baseUrl,
    codeAction: provider.value.codeAction,
    codeField: provider.value.codeField,
    appid: provider.value.appid,
    enabled: provider.value.enabled,
  };
  if (providerTokenInput.value.trim()) body.accessToken = providerTokenInput.value.trim();
  const { status, data } = await api('/api/game/provider', { method: 'POST', body, auth: true });
  providerSaving.value = false;
  if (status === 200 && data.ok) {
    provider.value = data.provider;
    providerTokenInput.value = '';
    emit('toast', { message: '协议端配置已保存' });
    return;
  }
  emit('toast', { message: data.message || '保存失败', error: true });
}

async function testProvider() {
  providerTesting.value = true;
  providerResult.value = null;
  const body = { baseUrl: provider.value.baseUrl };
  if (providerTokenInput.value.trim()) body.accessToken = providerTokenInput.value.trim();
  const { status, data } = await api('/api/game/provider/test', { method: 'POST', body, auth: true });
  providerTesting.value = false;
  if (status === 200 && data.ok) {
    providerResult.value = data.result;
    return;
  }
  providerResult.value = { ok: false, message: data.message || '测试失败' };
}

async function refreshCode(item) {
  busyIds.value = { ...busyIds.value, [item.id]: true };
  const { status, data } = await api('/api/game/accounts/refresh-code', { method: 'POST', body: { id: item.id }, auth: true });
  busyIds.value = { ...busyIds.value, [item.id]: false };
  if (status === 200 && data.ok) {
    emit('toast', { message: data.message || '已取到新 Code' });
    loadGameAccounts();
    return;
  }
  emit('toast', { message: data.message || '取 Code 失败', error: true });
}

/** 切换当前查看的游戏账号：切换后其它页面都读这个账号的数据 */
async function switchGame(item) {
  if (busyIds.value[item.id] || item.active) return;
  busyIds.value = { ...busyIds.value, [item.id]: true };
  const { status, data } = await api('/api/game/active', { method: 'POST', body: { id: item.id }, auth: true });
  busyIds.value = { ...busyIds.value, [item.id]: false };
  if (status === 200 && data.ok) {
    gameAccounts.value = gameAccounts.value.map((entry) => ({ ...entry, active: entry.id === item.id }));
    emit('toast', { message: data.message || `已切换到「${item.name}」` });
    emit('account-switched', { id: item.id, name: item.name });
    return;
  }
  emit('toast', { message: data.message || '切换账号失败', error: true });
}

async function setGameRunning(item, run) {
  busyIds.value = { ...busyIds.value, [item.id]: true };
  const endpoint = run ? '/api/game/accounts/start' : '/api/game/accounts/stop';
  const { status, data } = await api(endpoint, { method: 'POST', body: { id: item.id }, auth: true });
  busyIds.value = { ...busyIds.value, [item.id]: false };

  if (data && data.account) {
    gameAccounts.value = gameAccounts.value.map((entry) => (entry.id === data.account.id ? data.account : entry));
  }
  if (status === 200 && data.ok) {
    emit('toast', { message: data.message || (run ? '已启动' : '已停止运行') });
    loadGameAccounts();
    return;
  }
  emit('toast', { message: data.message || (run ? '启动失败' : '停止失败'), error: true });
  loadGameAccounts();
}

function askDeleteGame(item) {
  const running = item.running || ['online', 'connecting', 'offline'].includes(item.status);
  if (!running) {
    doDeleteGame(item);
    return;
  }
  deleteTarget.value = item;
  deleteCountdown.value = 10;
  deleteOpen.value = true;
  if (deleteTimer) clearInterval(deleteTimer);
  deleteTimer = setInterval(() => {
    deleteCountdown.value -= 1;
    if (deleteCountdown.value <= 0) {
      clearInterval(deleteTimer);
      deleteTimer = null;
    }
  }, 1000);
}

function closeDeleteDialog() {
  if (deleteBusy.value) return;
  deleteOpen.value = false;
  deleteTarget.value = null;
  if (deleteTimer) clearInterval(deleteTimer);
  deleteTimer = null;
}

async function doDeleteGame(item) {
  deleteBusy.value = true;
  const { status, data } = await api('/api/game/accounts/delete', { method: 'POST', body: { id: item.id }, auth: true });
  deleteBusy.value = false;
  closeDeleteDialog();
  if (status === 200 && data.ok) {
    emit('toast', { message: data.message || '已删除' });
    loadGameAccounts();
    return;
  }
  emit('toast', { message: data.message || '删除失败', error: true });
}

onMounted(() => {
  loadGameAccounts();
  load();
});
</script>

<template>
  <section class="min-w-0 border border-border bg-card">
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
      <div class="flex items-center gap-2">
        <Users class="h-4 w-4 text-accent" :stroke-width="1.8" />
        <span class="text-sm font-semibold">{{ isAdmin ? '账号管理' : '我的账号' }}</span>
        <span v-if="isAdmin && kind === 'web'" class="font-mono text-[0.625rem] text-muted-foreground">
          网页 {{ summary.web }} 个 / 封禁 {{ summary.banned }} 个
        </span>
        <span v-else class="font-mono text-[0.625rem] text-muted-foreground">
          {{ isAdmin ? '游戏账号本机暂存' : '仅显示游戏账号' }}
        </span>
      </div>
      
    </header>

    <div class="px-5 pt-4">
      <Tabs v-if="kindTabs.length > 1" :model-value="kind" :tabs="kindTabs" class="max-w-[260px]" @update:model-value="switchKind" />
    </div>

    <div v-if="error" class="p-5">
      <Alert variant="destructive">
        <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
        {{ error }}
      </Alert>
    </div>

    <!-- 游戏账号：游戏端未接入，先做网页端添加与本地保存 -->
    <div v-else-if="kind === 'game'" class="px-5 py-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <Gamepad2 class="h-4 w-4 text-accent" :stroke-width="1.8" />
          <span class="text-sm font-semibold">游戏账号</span>
          <span class="font-mono text-[0.625rem] text-muted-foreground">
            {{ gameAccounts.length }} 个 · {{ onlineGameCount }} 个在线
          </span>
        </div>
        <div class="flex items-center gap-2">
          <Button size="sm" variant="ghost" @click="openProvider">
            协议端通道
          </Button>
          <Button size="sm" @click="openCreateGame">
            <Plus class="h-3.5 w-3.5" /> 添加账号
          </Button>
        </div>
      </div>

      <Alert v-if="gameError" variant="destructive" class="mt-3">
        <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
        {{ gameError }}
      </Alert>

      <div v-if="gameAccounts.length === 0" class="mt-4 flex min-h-[320px] flex-col items-center justify-center border border-dashed border-border px-5 text-center">
        <div class="grid h-16 w-16 place-items-center rounded-lg bg-primary/10">
          <Gamepad2 class="h-7 w-7 text-primary" :stroke-width="1.6" />
        </div>
        <h2 class="mt-5 text-2xl font-extrabold">还没有游戏账号</h2>
        <p class="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
          点「添加账号」填账号名称、QQ 号和抓包三值（token / account_value / hash_key）即可上线；token 一次性有效，登录成功后自动换出长期凭证。
        </p>
        <Button class="mt-5" size="sm" variant="accent" @click="openCreateGame">
          <Plus class="h-3.5 w-3.5" /> 添加账号
        </Button>
      </div>

      <div v-else class="mt-4 grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        <article
          v-for="item in gameAccounts"
          :key="item.id"
          class="flex min-w-0 gap-3 border border-border bg-card p-3 transition-colors hover:bg-muted/30"
        >
          <div class="grid h-16 w-16 shrink-0 place-items-center overflow-hidden border border-border bg-muted/40">
            <img
              v-if="item.avatarUrl && !brokenAvatars[item.id]"
              :src="item.avatarUrl"
              alt=""
              class="h-full w-full object-cover"
              referrerpolicy="no-referrer"
              @error="brokenAvatars[item.id] = true"
            />
            <span v-else class="text-xl font-bold text-muted-foreground">{{ gameInitial(item) }}</span>
          </div>

          <div class="min-w-0 flex-1">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="truncate text-sm font-semibold">{{ item.name }}</p>
                <p class="mt-0.5 truncate font-mono text-[0.625rem] text-muted-foreground">
                  {{ item.playerName || '未登录' }}<template v-if="item.level"> · Lv.{{ item.level }}</template>
                  <template v-if="item.accountShort"> · {{ item.accountShort }}</template>
                </p>
                <p class="mt-0.5 truncate font-mono text-[0.5625rem] text-muted-foreground">
                  <template v-if="item.qq">QQ {{ item.qq }} · </template>
                  凭证：{{ item.hasCode ? '待用 token' : item.hasToken ? '长期令牌' : '无' }}
                </p>
                <p v-if="item.ownerEmail" class="mt-0.5 truncate font-mono text-[0.5625rem] text-muted-foreground">
                  归属 {{ item.ownerEmail }}
                </p>
              </div>
              <div class="flex shrink-0 flex-col items-end gap-1">
                <Badge v-if="item.active" variant="role-admin">当前账号</Badge>
                <Badge :variant="gameStatusVariant(item.status)">{{ gameStatusLabel(item.status) }}</Badge>
              </div>
            </div>

            <div class="mt-2 flex items-center gap-3 font-mono text-[0.6875rem]">
              <span class="flex items-center gap-1 text-muted-foreground">
                <Coins class="h-3 w-3" /> {{ item.gold == null ? '—' : fmtNumber(item.gold) }}
              </span>
              <span class="flex items-center gap-1 text-muted-foreground">
                <Gem class="h-3 w-3" /> {{ item.coupon == null ? '—' : fmtNumber(item.coupon) }}
              </span>
            </div>

            <p v-if="item.lastError" class="mt-1 truncate font-mono text-[0.625rem] text-destructive">{{ item.lastError }}</p>

            <div class="mt-2.5 flex flex-wrap items-center gap-1">
              <Button size="sm" variant="ghost" class="px-1.5 text-[0.625rem]" @click="askDeleteGame(item)">
                <Trash2 class="h-3 w-3" /> 删除账号
              </Button>
              <Button size="sm" variant="ghost" class="px-1.5 text-[0.625rem]" @click="openEditGame(item)">
                <UserCog class="h-3 w-3" /> 修改账号
              </Button>
              <Button
                v-if="item.qq"
                size="sm"
                variant="ghost"
                class="px-1.5 text-[0.625rem]"
                :disabled="busyIds[item.id]"
                @click="refreshCode(item)"
              >
                <RefreshCw class="h-3 w-3" /> 取 Code
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="px-1.5 text-[0.625rem]"
                :disabled="busyIds[item.id] || item.active"
                @click="switchGame(item)"
              >
                <ArrowLeftRight class="h-3 w-3" /> {{ item.active ? '当前账号' : '切换账号' }}
              </Button>
              <Button
                v-if="item.running"
                size="sm"
                variant="ghost"
                class="px-1.5 text-[0.625rem]"
                :disabled="busyIds[item.id]"
                @click="setGameRunning(item, false)"
              >
                <Square class="h-3 w-3" /> 停止运行
              </Button>
              <Button
                v-else
                size="sm"
                class="px-1.5 text-[0.625rem]"
                :disabled="busyIds[item.id]"
                @click="setGameRunning(item, true)"
              >
                <Play class="h-3 w-3" /> 启动
              </Button>
            </div>
          </div>
        </article>
      </div>

      <footer class="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 font-mono text-[0.625rem] text-muted-foreground">
        <span>令牌在服务端加密保存 · 每 5 秒心跳保活</span>
        <button
          type="button"
          class="font-mono text-[0.625rem] underline-offset-2 hover:text-foreground hover:underline"
          @click="loadGameAccounts"
        >
          刷新列表
        </button>
      </footer>
    </div>

    <template v-else>
      <div class="mt-4 overflow-x-auto">
        <table class="w-full min-w-[920px] border-collapse text-sm">
          <thead>
            <tr class="border-b border-border bg-muted/40 text-left font-mono text-[0.625rem] font-bold uppercase tracking-[0.08em] text-muted-foreground">
              <th class="min-w-[142px] px-2 py-3">账号</th>
              <th class="min-w-[138px] px-2 py-3">账号卡密</th>
              <th class="min-w-[138px] px-2 py-3">额度卡密</th>
              <th class="min-w-[86px] px-2 py-3">账号身份</th>
              <th class="min-w-[118px] px-2 py-3">封禁状态</th>
              <th class="min-w-[104px] px-2 py-3">解封时间</th>
              <th class="min-w-[180px] px-2 py-3 text-right">可用操作</th>
            </tr>
          </thead>
          <tbody>
            <template v-if="loading">
              <tr v-for="n in 5" :key="`sk-${n}`" class="border-b border-border/60">
                <td v-for="c in 7" :key="c" class="px-2 py-3">
                  <span class="block h-3.5 animate-pulse rounded-sm bg-muted" :style="{ width: `${45 + ((n * c) % 40)}%` }" />
                </td>
              </tr>
            </template>

            <tr v-else-if="items.length === 0">
              <td colspan="7" class="px-3 py-16 text-center">
                <p class="text-sm text-muted-foreground">还没有网页账号</p>
              </td>
            </tr>

            <tr
              v-for="item in items"
              v-else
              :key="item.id"
              class="border-b border-border/60 transition-colors last:border-b-0 hover:bg-muted/40"
            >
              <td class="px-2 py-3">
                <span class="block break-all font-mono text-[0.8125rem] font-semibold">{{ item.email }}</span>
                <span class="mt-0.5 flex items-center gap-1.5 font-mono text-[0.625rem] text-muted-foreground">
                  <span>{{ fmtDate(item.licenseExpiresAt) === '—' ? '长期有效' : `${fmtDate(item.licenseExpiresAt)} 到期` }}</span>
                </span>
              </td>

              <td class="px-2 py-3">
                <template v-if="latestCard(item.accountCardKeys)">
                  <span class="block whitespace-nowrap font-mono text-[0.625rem] font-semibold">{{ latestCard(item.accountCardKeys).code }}</span>
                  <span class="mt-0.5 block font-mono text-[0.625rem] text-muted-foreground">
                    {{ fmtDate(latestCard(item.accountCardKeys).usedAt) }} 使用
                    <template v-if="item.accountCardKeys.length > 1"> · 共 {{ item.accountCardKeys.length }} 张</template>
                  </span>
                </template>
                <span v-else class="text-xs text-muted-foreground">未使用</span>
              </td>

              <td class="px-2 py-3">
                <template v-if="latestCard(item.quotaCardKeys)">
                  <span class="block whitespace-nowrap font-mono text-[0.625rem] font-semibold">{{ latestCard(item.quotaCardKeys).code }}</span>
                  <span class="mt-0.5 block font-mono text-[0.625rem] text-muted-foreground">
                    {{ fmtDate(latestCard(item.quotaCardKeys).usedAt) }} 使用
                    <template v-if="item.quotaCardKeys.length > 1"> · 共 {{ item.quotaCardKeys.length }} 张</template>
                  </span>
                </template>
                <span v-else class="text-xs text-muted-foreground">未使用</span>
              </td>

              <td class="px-2 py-3">
                <Badge :variant="roleVariant(item.role)">{{ item.roleLabel }}</Badge>
              </td>

              <td class="px-2 py-3">
                <Badge :variant="item.banned ? 'destructive' : 'success'">
                  {{ item.banned ? `封禁 ${item.banRemainingText}` : '正常状态' }}
                </Badge>
              </td>

              <td class="px-2 py-3">
                <span v-if="item.banned && item.bannedUntil" class="whitespace-nowrap font-mono text-[0.625rem]">{{ fmtDateTime(item.bannedUntil) }}</span>
                <span v-else class="text-xs text-muted-foreground">无</span>
              </td>

              <td class="px-2 py-3">
                <div class="flex justify-end">
                  <Button
                    size="sm"
                    variant="ghost"
                    class="px-1 text-[0.625rem]"
                    :disabled="item.isSelf"
                    @click="ask(item, 'role')"
                  >
                    <UserCog class="h-3 w-3" /> 身份
                  </Button>
                  <Button size="sm" variant="ghost" class="px-1 text-[0.625rem]" @click="ask(item, 'reset')">
                    <KeyRound class="h-3 w-3" /> 重置
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="px-1 text-[0.625rem]"
                    :disabled="item.isSelf || item.protected"
                    @click="ask(item, 'ban')"
                  >
                    <component :is="item.banned ? ShieldCheck : Ban" class="h-3 w-3" />
                    {{ item.banned ? '解封' : '封禁' }}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    class="px-1 text-[0.625rem]"
                    :disabled="item.isSelf || item.protected"
                    @click="ask(item, 'delete')"
                  >
                    <Trash2 class="h-3 w-3" /> 删除
                  </Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-xs text-muted-foreground">
        <span>共 {{ total }} 个网页账号 · 密码不显示，只能重置为 {{ defaultPassword }}</span>
        <span class="font-mono text-[0.625rem]">封禁期间卡密时间照常计时</span>
      </footer>
    </template>
  </section>

  <Modal
    :open="gameFormOpen"
    :title="gameFormMode === 'create' ? '添加游戏账号' : '修改游戏账号'"
    :subtitle="gameFormMode === 'create' ? '账号名称 + QQ 号 + token / account_value / hash_key 即可上线' : '三项留空表示沿用现有凭证，修改后自动重连'"
    @close="closeGameForm"
  >
    <div class="space-y-4">
      <div>
        <Label for="game-name">账号名称</Label>
        <Input id="game-name" v-model="gameForm.name" placeholder="例如：主号" maxlength="32" class="mt-1.5" />
        <p v-if="gameFormErrors.name" class="mt-1 font-mono text-[0.6875rem] text-destructive">{{ gameFormErrors.name }}</p>
        <p v-else class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">只用来在列表里区分账号</p>
      </div>

      <div>
        <Label for="game-qq">QQ 号</Label>
        <Input id="game-qq" v-model="gameForm.qq" placeholder="用于后续取 Code 和票据刷新" maxlength="12" class="mt-1.5" />
        <p v-if="gameFormErrors.qq" class="mt-1 font-mono text-[0.6875rem] text-destructive">{{ gameFormErrors.qq }}</p>
        <p v-else class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">配了协议端后可一键换新 Code</p>
      </div>

      <div>
        <Label for="game-token">token</Label>
        <Input id="game-token" v-model="gameForm.token" placeholder="32 位十六进制登录票据" maxlength="64" class="mt-1.5 font-mono" />
        <p v-if="gameFormErrors.token" class="mt-1 font-mono text-[0.6875rem] text-destructive">{{ gameFormErrors.token }}</p>
        <p v-else class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">抓包工具（QQMiniCode）里的 token，一次性有效</p>
      </div>

      <div>
        <Label for="game-account-value">account_value</Label>
        <Input id="game-account-value" v-model="gameForm.accountValue" placeholder="32 位十六进制账号标识" maxlength="64" class="mt-1.5 font-mono" />
        <p v-if="gameFormErrors.accountValue" class="mt-1 font-mono text-[0.6875rem] text-destructive">{{ gameFormErrors.accountValue }}</p>
        <p v-else class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">同一次抓包的 account_value（大写）</p>
      </div>

      <div>
        <Label for="game-hash-key">hash_key</Label>
        <Input id="game-hash-key" v-model="gameForm.hashKey" placeholder="数字校验值" maxlength="32" class="mt-1.5 font-mono" />
        <p v-if="gameFormErrors.hashKey" class="mt-1 font-mono text-[0.6875rem] text-destructive">{{ gameFormErrors.hashKey }}</p>
        <p v-else class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">与 account_value 成对的 hash_key（数字）</p>
      </div>

      <p class="font-mono text-[0.6875rem] text-muted-foreground">
        修改账号时三项留空表示沿用现有凭证；token 登录成功后会换出长期凭证，重连不再需要 token。
      </p>

      <Alert variant="info">
        <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
        <p class="text-sm leading-relaxed">
          同一账号只允许一个游戏会话：这里启动后，游戏客户端会被顶下线。
        </p>
      </Alert>
    </div>

    <template #footer>
      <Button variant="ghost" size="sm" :disabled="gameSaving" @click="closeGameForm">取消</Button>
      <Button size="sm" :loading="gameSaving" @click="submitGameForm">
        <Check class="h-3.5 w-3.5" /> {{ gameFormMode === 'create' ? '保存并启动' : '保存修改' }}
      </Button>
    </template>
  </Modal>

  <Modal
    :open="providerOpen"
    title="协议端通道"
    subtitle="对接你自己跑的 OneBot 兼容协议端，用于自动取登录 Code"
    @close="providerOpen = false"
  >
    <div class="space-y-4">
      <Alert variant="info">
        <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
        <p class="text-sm leading-relaxed">
          本项目不内置、不分发任何第三方 QQ 协议端。请自行部署后把地址填在这里。
        </p>
      </Alert>

      <div>
        <Label for="provider-url">协议端地址</Label>
        <Input id="provider-url" v-model="provider.baseUrl" placeholder="http://127.0.0.1:3000" class="mt-1.5" />
      </div>

      <div>
        <Label for="provider-token">访问令牌</Label>
        <Input
          id="provider-token"
          v-model="providerTokenInput"
          :placeholder="provider.hasToken ? '已保存，留空表示不修改' : 'OneBot access_token'"
          class="mt-1.5"
        />
        <p class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">只存本机 config/provider.json，接口不回显明文</p>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <Label for="provider-action">取 Code 的 action</Label>
          <Input id="provider-action" v-model="provider.codeAction" placeholder="get_mini_app_code" class="mt-1.5" />
        </div>
        <div>
          <Label for="provider-field">取值路径</Label>
          <Input id="provider-field" v-model="provider.codeField" placeholder="data.code,code" class="mt-1.5" />
        </div>
      </div>

      <div v-if="providerResult" class="border border-border bg-muted/30 px-3 py-2">
        <p class="font-mono text-[0.6875rem]" :class="providerResult.ok ? 'text-success' : 'text-destructive'">
          {{ providerResult.ok ? '连接正常' : '连接失败' }}
          <span v-if="providerResult.elapsedMs != null"> · {{ providerResult.elapsedMs }}ms</span>
        </p>
        <p v-if="providerResult.bot" class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">
          协议端账号：{{ providerResult.bot.nickname }}（{{ providerResult.bot.userId }}）
        </p>
        <p v-else-if="providerResult.message" class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">
          {{ providerResult.message }}
        </p>
      </div>
    </div>

    <template #footer>
      <Button variant="ghost" size="sm" :disabled="providerTesting" @click="testProvider">
        {{ providerTesting ? '测试中…' : '测试连接' }}
      </Button>
      <Button size="sm" :loading="providerSaving" @click="saveProvider">保存</Button>
    </template>
  </Modal>

  <Modal
    :open="deleteOpen"
    title="删除运行中的账号"
    :subtitle="deleteTarget?.name || ''"
    @close="closeDeleteDialog"
  >
    <Alert variant="destructive">
      <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
      <p class="text-sm leading-relaxed">
        此账号正在运行，是否删除此账号？删除后会立即断开游戏连接，令牌与配置一并移除，无法恢复。
      </p>
    </Alert>
    <p class="mt-3 font-mono text-[0.6875rem] text-muted-foreground">
      <template v-if="deleteCountdown > 0">请等待 {{ deleteCountdown }} 秒后再确认</template>
      <template v-else>冷却结束，可以确认删除</template>
    </p>

    <template #footer>
      <Button variant="ghost" size="sm" :disabled="deleteBusy" @click="closeDeleteDialog">取消</Button>
      <Button
        size="sm"
        variant="accent"
        :loading="deleteBusy"
        :disabled="deleteCountdown > 0 || deleteBusy"
        @click="doDeleteGame(deleteTarget)"
      >
        <Trash2 class="h-3.5 w-3.5" /> 确认删除{{ deleteCountdown > 0 ? `（${deleteCountdown}s）` : '' }}
      </Button>
    </template>
  </Modal>


  <Modal
    :open="Boolean(actionTarget) && Boolean(actionType)"
    :title="actionCopy.title"
    :subtitle="actionCopy.subtitle"
    @close="closeAction"
  >
    <div class="space-y-4">
      <Alert :variant="actionType === 'delete' ? 'destructive' : 'info'">
        <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
        <p class="text-sm leading-relaxed">{{ actionCopy.body }}</p>
      </Alert>

      <div v-if="actionType === 'role'" class="space-y-2">
        <Label>选择新身份</Label>
        <div class="grid grid-cols-2 gap-2">
          <button
            v-for="option in ROLE_OPTIONS"
            :key="option.value"
            type="button"
            class="flex flex-col items-start gap-1.5 rounded-[10px] border px-3 py-2.5 text-left transition-colors duration-150"
            :class="roleForm === option.value
              ? 'border-primary bg-primary/5'
              : 'border-border hover:bg-muted/40'"
            @click="roleForm = option.value"
          >
            <span class="flex w-full items-center justify-between gap-2">
              <Badge :variant="`role-${option.value}`">{{ option.label }}</Badge>
              <Check v-if="roleForm === option.value" class="h-3.5 w-3.5 text-primary" />
            </span>
            <span class="text-[0.625rem] leading-relaxed text-muted-foreground">{{ option.desc }}</span>
          </button>
        </div>
        <p class="font-mono text-[0.6875rem] text-muted-foreground">当前身份：{{ actionTarget?.roleLabel || '—' }}</p>
      </div>

      <div v-if="actionType === 'ban' && !actionTarget?.banned" class="space-y-3">
        <div>
          <Label>封禁时长</Label>
          <div class="mt-2 grid grid-cols-3 gap-2">
            <button
              v-for="option in BAN_OPTIONS"
              :key="option.value"
              type="button"
              class="rounded-[9px] border px-2 py-2 text-center text-xs font-semibold transition-colors duration-150"
              :class="banForm.type === option.value
                ? 'border-primary bg-primary text-white'
                : 'border-border hover:bg-muted'"
              @click="banForm.type = option.value"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <div v-if="banForm.type === 'custom'">
          <Label for="ban-days">自定义天数</Label>
          <Input id="ban-days" v-model="banForm.customDays" type="number" min="1" max="3650" />
          <p class="mt-1 font-mono text-[0.6875rem] text-muted-foreground">可填 1-3650 天</p>
        </div>

        <p class="border-l-2 border-accent pl-3 font-mono text-[0.6875rem] leading-relaxed text-muted-foreground">
          账号卡密时长与额度卡密有效期不会暂停：封禁{{ banDurationText || '期间' }}的这段时间依然计入有效时长，到期自动解封。
        </p>
      </div>
    </div>

    <template #footer>
      <Button variant="ghost" size="sm" :disabled="acting" @click="closeAction">取消</Button>
      <Button
        size="sm"
        :variant="actionType === 'delete' ? 'accent' : 'default'"
        :loading="acting"
        :disabled="(actionType === 'ban' && !actionTarget?.banned && !banDurationMs) || (actionType === 'role' && roleForm === actionTarget?.role)"
        @click="submitAction"
      >
        {{ actionCopy.confirm }}
      </Button>
    </template>
  </Modal>
</template>
