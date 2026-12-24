<script setup>
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue';
import { motion } from 'motion-v';
import {
  Sparkles, House, BookOpen, Users, BookMarked, Paintbrush, BriefcaseBusiness,
  PawPrint, Store, Ticket, CircleUserRound, Settings, UserRound,
  CalendarDays, Gauge, CircleCheck, Boxes, Construction,
  Coins, Gem, RefreshCw, Plug, Gamepad2,
  TrendingUp, ChefHat, ScrollText, ListFilter, CircleX, CircleAlert,
  Minus, Plus,
  KeyRound, Copy, Eye, EyeOff, RotateCcw, Smartphone,
  UtensilsCrossed, Menu, LogOut, Bot, ChevronDown, ChevronUp, Mail, PartyPopper,
} from '@lucide/vue';
import Card from '../components/ui/Card.vue';
import Badge from '../components/ui/Badge.vue';
import Button from '../components/ui/Button.vue';
import Tooltip from '../components/ui/Tooltip.vue';
import Modal from '../components/ui/Modal.vue';
import Alert from '../components/ui/Alert.vue';
import { api } from '../api';
import SpotlightCard from '../components/magic/SpotlightCard.vue';
import CardKeysView from './CardKeysView.vue';
import AccountsView from './AccountsView.vue';
import ShopView from './ShopView.vue';
import DishView from './DishView.vue';
import StaffView from './StaffView.vue';
import PetView from './PetView.vue';
import FriendView from './FriendView.vue';
import DexView from './DexView.vue';
import ProfileView from './ProfileView.vue';
import SettingsView from './SettingsView.vue';
import AutomationView from './AutomationView.vue';
import MessagesView from './MessagesView.vue';
import ActivityView from './ActivityView.vue';

const props = defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast', 'account-updated', 'logout']);

/** 窄屏抽屉开关：≤980px 时侧栏收起为抽屉 */
const mobileOpen = ref(false);
const avatarText = computed(() => String(props.account.email || '?').trim().charAt(0).toUpperCase() || '?');

const icon = ref(null);
const ease = [0.165, 0.84, 0.44, 1];

/* ------------------------- 游戏资源（令牌维持登录） ------------------------- */
/** 默认态：没有任何游戏账号时主页必须显示的样子（空白头像 + 全空数据） */
function defaultGame() {
  return {
    status: 'idle', gold: null, coupon: null, playerName: '', level: null,
    exp: null, expMax: null, expPercent: null, avatarUrl: '',
    goldPerSecond: null, gourmet: null, items: {}, logs: [], decor: null, upgradeCoin: null,
    updatedAt: null, lastError: '',
  };
}

const game = ref(defaultGame());
/** 名下已无游戏账号（服务端 403）。此时主页只显示默认态，不再展示任何残留数据 */
const noGameAccount = ref(false);
const avatarBroken = ref(false);
const gameLoading = ref(false);
/** 请求在途时又有刷新请求：记下来，等当前请求结束后补一次，避免删号后停在旧数据 */
let gameReloadPending = false;
let gameTimer = null;

/** 清空全部游戏侧残留状态，回到默认态 */
function resetGame() {
  game.value = defaultGame();
  avatarBroken.value = false;
  noGameAccount.value = true;
  gourmetUsing.value = 0;
  batchTarget.value = null;
  batchUsing.value = false;
}

const GAME_STATUS = {
  idle: '未连接',
  connecting: '连接中',
  online: '在线',
  offline: '已掉线',
  error: '连接失败',
};

const gameStatusText = computed(() => GAME_STATUS[game.value.status] || game.value.status || '未知');

const gameUpdatedText = computed(() => {
  if (!game.value.updatedAt) return game.value.lastError || '暂无数据';
  const date = new Date(game.value.updatedAt);
  if (Number.isNaN(date.getTime())) return '暂无数据';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} 更新`;
});

function fmtNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('zh-CN');
}

/* ------------------------- 经验进度 / 升级速度 / 日志 ------------------------- */
const LOG_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'normal', label: '成功' },
  { value: 'info', label: '信息' },
  { value: 'skip', label: '条件跳过' },
  { value: 'warn', label: '警告' },
  { value: 'fatal', label: '致命' },
];
const LEVEL_LABEL = { normal: '成功', info: '信息', skip: '条件跳过', warn: '警告', fatal: '致命' };
const logFilter = ref('all');

const expPercent = computed(() => {
  const raw = game.value.expPercent != null
    ? game.value.expPercent
    : (game.value.exp != null && game.value.expMax)
      ? (game.value.exp / game.value.expMax) * 100
      : 0;
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, num));
});
const expPercentText = computed(() => `${expPercent.value.toFixed(1)}%`);
const expText = computed(() => `${fmtNumber(game.value.exp ?? 0)} / ${fmtNumber(game.value.expMax ?? 0)}`);
const speedText = computed(() => `${fmtNumber(game.value.goldPerSecond ?? 0)} 金币/秒`);
const GOURMET_ITEMS = [
  { id: 990103, name: '萌新大胃王' },
  { id: 990104, name: '精英大胃王' },
  { id: 990105, name: '王牌大胃王' },
];

const gourmetRows = computed(() => {
  const byType = (game.value.gourmet && game.value.gourmet.byType) || {};
  return GOURMET_ITEMS.map((item) => ({
    ...item,
    count: Number(byType[item.name] || 0),
  }));
});

const expUpgradable = computed(() => (
  game.value.exp != null && game.value.expMax != null && Number(game.value.exp) >= Number(game.value.expMax)
));

/* --------------------------- 装修等级 --------------------------- */
const decorPercent = computed(() => {
  const d = game.value.decor;
  if (!d || d.percent == null) return 0;
  return Math.max(0, Math.min(100, Number(d.percent)));
});
const decorPercentText = computed(() => {
  const d = game.value.decor;
  if (!d || d.percent == null) return '—';
  return `${decorPercent.value.toFixed(1)}%`;
});
const decorText = computed(() => {
  const d = game.value.decor;
  if (!d) return '—';
  const cur = fmtNumber(d.value ?? 0);
  return d.next ? `${cur} / ${fmtNumber(d.next)}` : cur;
});

const gourmetTotal = computed(() => {
  const g = game.value.gourmet;
  if (g && typeof g === 'object' && g.total != null) return fmtNumber(g.total);
  if (typeof g === 'number') return fmtNumber(g);
  return gourmetRows.value.reduce((sum, row) => sum + row.count, 0);
});

const gourmetUsing = ref(0);

/* ---------------------- 批量使用弹框 ---------------------- */
const batchTarget = ref(null);   // { id, name, count }
const batchValue = ref(1);
const batchText = ref('1');
const batchUsing = ref(false);
const batchInput = ref(null);

const batchMax = computed(() => Math.max(1, Number(batchTarget.value ? batchTarget.value.count : 1) || 1));
const batchReward = computed(() => {
  const row = batchTarget.value;
  if (!row || !Array.isArray(game.value.logs)) return null;
  // 从最近一次同款使用日志里取单只收益，估算批量收益（仅展示，实际以服务端回包为准）
  const hit = game.value.logs.find((item) => typeof item.message === 'string'
    && item.message.includes(`您成功使用了1个${row.name}`));
  if (!hit) return null;
  const coin = /获得了(\d+)金币/.exec(hit.message);
  const exp = /，(\d+)经验/.exec(hit.message);
  if (!coin || !exp) return null;
  return { coin: Number(coin[1]), exp: Number(exp[1]) };
});

function setBatch(value) {
  const n = Math.max(1, Math.min(batchMax.value, Number(value) || 1));
  batchValue.value = n;
  batchText.value = String(n);
}

function openBatch(row) {
  if (row.count < 1 || batchUsing.value || game.value.status !== 'online') return;
  batchTarget.value = { id: row.id, name: row.name, count: row.count };
  setBatch(1);
  nextTick(() => {
    if (batchInput.value) {
      batchInput.value.focus();
      batchInput.value.select();
    }
  });
}

function closeBatch() {
  if (batchUsing.value) return;
  batchTarget.value = null;
}

function stepBatch(delta) {
  setBatch(batchValue.value + delta);
}

function onBatchInput(event) {
  const raw = String(event.target.value).replace(/[^\d]/g, '');
  if (raw === '') {
    batchText.value = '';
    return;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) {
    batchText.value = '';
    return;
  }
  // 超过持有量时直接把输入框也钳到上限，避免「显示 99 实际只发 5」
  if (n > batchMax.value) {
    batchValue.value = batchMax.value;
    batchText.value = String(batchMax.value);
    return;
  }
  batchValue.value = n;
  batchText.value = raw;
}

function onBatchBlur() {
  setBatch(batchText.value === '' ? 1 : batchValue.value);
}

/** 滚轮：上滑增加，下滑减少 */
function onBatchWheel(event) {
  event.preventDefault();
  stepBatch(event.deltaY < 0 ? 1 : -1);
}

async function confirmBatch() {
  const row = batchTarget.value;
  if (!row || batchUsing.value) return;
  const n = Math.min(batchMax.value, Math.max(1, batchValue.value));
  batchUsing.value = true;
  const { status, data } = await api('/api/game/bigeater/use', {
    method: 'POST',
    body: { itemId: row.id, count: n },
    auth: true,
  });
  batchUsing.value = false;
  if (status === 200 && data.ok) {
    if (data.gourmet) game.value = { ...game.value, gourmet: data.gourmet };
    batchTarget.value = null;
    emit('toast', { message: data.message || `已使用 ×${n}` });
  } else {
    emit('toast', { message: data.message || '使用失败', error: true });
  }
  await loadGame();
}

async function useGourmet(row) {
  if (gourmetUsing.value) return;
  gourmetUsing.value = row.id;
  const { status, data } = await api('/api/game/bigeater/use', {
    method: 'POST',
    body: { itemId: row.id },
    auth: true,
  });
  gourmetUsing.value = 0;
  if (status === 200 && data.ok) {
    if (data.gourmet) game.value = { ...game.value, gourmet: data.gourmet };
    emit('toast', { message: data.message || '已使用' });
  } else {
    emit('toast', { message: data.message || '使用失败', error: true });
  }
  await loadGame();
}
const gameStatusDot = computed(() => ({
  online: 'bg-success',
  connecting: 'bg-warning',
  error: 'bg-destructive',
  offline: 'bg-destructive',
}[game.value.status] || 'bg-muted-foreground'));

const filteredLogs = computed(() => (
  logFilter.value === 'all'
    ? game.value.logs
    : game.value.logs.filter((item) => item.level === logFilter.value)
));

function logCount(level) {
  if (level === 'all') return game.value.logs.length;
  return game.value.logs.filter((item) => item.level === level).length;
}

function levelDot(level) {
  if (level === 'fatal') return 'bg-destructive';
  if (level === 'warn') return 'bg-warning';
  if (level === 'skip') return 'bg-muted-foreground';
  if (level === 'info') return 'bg-primary';
  return 'bg-success';
}

function levelText(level) {
  if (level === 'fatal') return 'text-destructive';
  if (level === 'warn') return 'text-foreground';
  if (level === 'skip') return 'text-muted-foreground';
  return 'text-foreground/80';
}

function levelLabel(level) {
  return LEVEL_LABEL[level] || '成功';
}

function levelBadge(level) {
  if (level === 'fatal') return 'bg-destructive/10 text-destructive';
  if (level === 'warn') return 'bg-warning/15 text-foreground';
  if (level === 'skip') return 'bg-muted text-muted-foreground';
  if (level === 'info') return 'bg-primary/10 text-primary';
  return 'bg-success/15 text-success';
}

function logModule(log) {
  return (log && log.module) || '';
}

/** 模块标签已经单独显示，消息里的 [模块] 前缀去掉 */
function logMessage(log) {
  return String((log && log.message) || '').replace(/^\[[^\]]{1,12}\]\s*/, '');
}

function logTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  const pad = (n) => String(n).padStart(2, '0');
  // 小时不补零，与「0:21:21」这种日志格式一致
  return `${date.getHours()}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function applyGame(data) {
  if (!data || typeof data !== 'object') return;
  const nextAvatar = data.avatarUrl || '';
  if (nextAvatar !== game.value.avatarUrl) avatarBroken.value = false;
  noGameAccount.value = false;
  game.value = {
    status: data.status || 'idle',
    gold: data.gold ?? null,
    coupon: data.coupon ?? null,
    playerName: data.playerName || '',
    level: data.level ?? null,
    exp: data.exp ?? null,
    expMax: data.expMax ?? null,
    expPercent: data.expPercent ?? null,
    avatarUrl: nextAvatar,
    goldPerSecond: data.goldPerSecond ?? null,
    gourmet: data.gourmet ?? null,
    decor: data.decor || null,
    upgradeCoin: data.upgradeCoin ?? null,
    items: data.items && typeof data.items === 'object' ? data.items : {},
    logs: Array.isArray(data.logs) ? data.logs : [],
    updatedAt: data.updatedAt || null,
    lastError: data.lastError || '',
  };
}

async function loadGame(manual = false) {
  // 请求在途时不并发拉取，但必须记下来补一次：
  // 否则「删号后立刻刷新」会被正在跑的 30 秒轮询挡掉，主页一直停在已删账号的旧数据上
  if (gameLoading.value) {
    gameReloadPending = true;
    return;
  }
  gameLoading.value = true;
  const { status, data } = await api('/api/game/resources', { auth: true });
  gameLoading.value = false;

  if (status === 200 && data.ok) {
    applyGame(data);
    if (manual) emit('toast', { message: '游戏资源已刷新' });
  } else if (status === 403) {
    // 名下已无游戏账号：必须清空残留的头像、等级、金币，回到默认态。
    // 以前这里直接 return，删号后主页会一直显示已删账号的缓存数据。
    resetGame();
    if (manual) emit('toast', { message: data.message || '名下还没有游戏账号' });
  } else if (manual) {
    emit('toast', { message: data.message || '读取游戏资源失败', error: true });
  }

  if (gameReloadPending) {
    gameReloadPending = false;
    loadGame();
  }
}

function goAccounts() {
  selectNav({ id: 'account', label: '账号' });
}

const roleLabel = computed(() => ({
  admin: '管理员',
  distributor: '分发者',
  user: '用户',
}[props.account.role] || props.account.role || '用户'));

const statusLabel = computed(() => props.account.status === 'active' ? '正常' : (props.account.status || '正常'));

function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const expiry = computed(() => (
  props.account.unlimitedLicense ? '永久' : formatDate(props.account.licenseExpiresAt)
));
const quotaTotal = computed(() => (
  props.account.unlimitedQuota ? '∞' : (props.account.gameAccountQuota ?? 0)
));

// 额度构成：基础额度（永久）+ 额度卡额度（带到期时间）
const quotaBreakdown = computed(() => {
  const used = props.account.gameAccountUsed || 0;
  if (props.account.unlimitedQuota) return `已用 ${used}`;
  const total = props.account.gameAccountQuota ?? 0;
  const base = props.account.gameAccountBaseQuota ?? total;
  const extra = Math.max(0, total - base);
  return extra > 0 ? `基础 ${base} + 额度卡 ${extra} · 已用 ${used}` : `基础 ${base} · 已用 ${used}`;
});

// 额度卡带来的额度到期时间；到期只失效这部分额度，不影响账号登录时长
const quotaExpiry = computed(() => (
  props.account.unlimitedQuota || !props.account.quotaExpiresAt
    ? ''
    : `额度卡额度 ${formatDate(props.account.quotaExpiresAt)} 到期`
));

const BASE_NAV_GROUPS = [
  {
    label: '概览',
    items: [
      { id: 'home', label: '主页', icon: House },
      // 个人页先占位，页面内容随后再做
      { id: 'profile', label: '个人', icon: UserRound },
    ],
  },
  {
    label: '餐厅经营',
    items: [
      { id: 'recipes', label: '菜谱', icon: BookOpen },
      { id: 'decor', label: '装修', icon: Paintbrush },
      { id: 'staff', label: '员工', icon: BriefcaseBusiness },
      { id: 'pets', label: '宠物', icon: PawPrint },
      { id: 'shop', label: '商城', icon: Store },
    ],
  },
  {
    label: '社交与收集',
    items: [
      { id: 'friends', label: '好友', icon: Users },
      { id: 'collection', label: '图鉴', icon: BookMarked },
      { id: 'messages', label: '消息', icon: Mail },
      { id: 'activity', label: '活动', icon: PartyPopper },
    ],
  },
  {
    label: '账户与系统',
    items: [
      { id: 'cardkeys', label: '卡密', icon: Ticket },
      { id: 'account', label: '账号', icon: CircleUserRound },
      { id: 'automation', label: '自动化', icon: Bot },
      { id: 'settings', label: '设置', icon: Settings },
    ],
  },
];

const isAdmin = computed(() => props.account.role === 'admin');

// 卡密属于管理员功能：普通账号不显示入口，也无法通过导航到达
// 账号页对所有账号开放，但页内「网页账号」列表仍仅管理员可见
const ADMIN_ONLY = ['cardkeys'];
const navGroups = computed(() => BASE_NAV_GROUPS
  .map((group) => ({
    ...group,
    items: group.items.filter((item) => isAdmin.value || !ADMIN_ONLY.includes(item.id)),
  }))
  .filter((group) => group.items.length > 0));

const activeNav = ref('home');
/** 切换账号后自增，用来强制子页面重新挂载并按新账号拉数据 */
const accountEpoch = ref(0);

const allNavItems = computed(() => navGroups.value.flatMap((group) => group.items));
const activeModule = computed(() => allNavItems.value.find((item) => item.id === activeNav.value) || allNavItems.value[0] || { label: '主页', icon: House });
const isHome = computed(() => activeNav.value === 'home');

const BUILT_PAGES = ['home', 'profile', 'recipes', 'cardkeys', 'account', 'shop', 'staff', 'pets', 'friends', 'collection', 'messages', 'activity', 'settings', 'automation'];

function selectNav(item) {
  if (ADMIN_ONLY.includes(item.id) && !isAdmin.value) {
    emit('toast', { message: '该功能仅管理员可用', error: true });
    return;
  }
  activeNav.value = item.id;
  mobileOpen.value = false;
  // 导航项较多（矮屏会滚动），切页后把当前项滚进可视区
  nextTick(() => {
    const el = document.querySelector('.nav-scroll .nav-link.is-active');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  });
  // 主页数据挂在 HomeView 自身（组件常驻，切页不重建），必须切回来时立刻重拉，
  // 否则会停留在上次进入时的等级/经验/金币快照，要等 30 秒轮询或 F5 才更新
  if (item.id === 'home') loadGame();
  if (!BUILT_PAGES.includes(item.id)) {
    emit('toast', { message: `${item.label}：功能开发中` });
  }
}

/** 子页操作成功后立刻同步主页资源快照，避免切回主页看到旧等级/金币 */
function forwardToast(payload) {
  if (!payload || !payload.error) loadGame();
  emit('toast', payload);
}

function onAccountSwitched(payload) {
  accountEpoch.value += 1;
  loadGame(true);
  emit('toast', { message: `已切换到「${(payload && payload.name) || '新账号'}」` });
}

/* ---------------------- App 会话令牌（左侧栏最下方） ---------------------- */
const appSessionInfo = ref(null);
const appTokenShown = ref(false);
/** 令牌详情默认收起：矮视口下底部卡片会把导航挤到没法用 */
const appPanelOpen = ref(false);
const appTokenBusy = ref(false);
let appTokenTimer = null;

const appTokenText = computed(() => {
  const token = appSessionInfo.value?.appToken || '';
  if (!token) return '正在读取…';
  return appTokenShown.value ? token : `${token.slice(0, 8)}••••••${token.slice(-6)}`;
});

const appTokenExpiry = computed(() => {
  const raw = appSessionInfo.value?.expiresAt;
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
});

async function loadAppSession() {
  const { status, data } = await api('/api/app/session', { auth: true });
  appSessionInfo.value = status === 200 && data.ok ? data : null;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

async function copyAppToken() {
  const token = appSessionInfo.value?.appToken;
  if (!token) return;
  await copyText(token);
  emit('toast', { message: '会话令牌已复制' });
}

async function copyAppEndpoint() {
  const endpoint = appSessionInfo.value?.endpoint;
  if (!endpoint) return;
  await copyText(endpoint);
  emit('toast', { message: '接口地址已复制' });
}

async function rotateAppToken() {
  if (appTokenBusy.value) return;
  appTokenBusy.value = true;
  const { status, data } = await api('/api/app/session/rotate', { method: 'POST', auth: true });
  appTokenBusy.value = false;
  if (status === 200 && data.ok) {
    appSessionInfo.value = data;
    appTokenShown.value = true;
    emit('toast', { message: '会话令牌已重置，旧令牌立即失效' });
  } else {
    emit('toast', { message: data.message || '重置失败', error: true });
  }
}

function hideIcon() {
  if (icon.value) icon.value.hidden = true;
}

onMounted(() => {
  if (icon.value && icon.value.complete && icon.value.nativeWidth === 0) hideIcon();

  loadGame();
  loadAppSession();
  appTokenTimer = setInterval(() => {
    if (document.visibilityState !== 'hidden') loadAppSession();
  }, 60000);
  // 任意页面都持续同步资源快照，子页操作后切回主页时能立刻看到最新数据
  gameTimer = setInterval(() => {
    if (document.visibilityState !== 'hidden') loadGame();
  }, 30000);
});

onUnmounted(() => {
  if (gameTimer) clearInterval(gameTimer);
  if (appTokenTimer) clearInterval(appTokenTimer);
  gameTimer = null;
  appTokenTimer = null;
});
</script>

<template>
  <div class="shell" :class="{ 'mobile-open': mobileOpen }">
    <!-- ───────────── 侧栏 ───────────── -->
    <aside class="sidebar">
      <div class="sidebar-card brand-card">
        <span class="brand-icon"><UtensilsCrossed class="h-5 w-5" :stroke-width="2" /></span>
        <span class="brand-copy">
          <strong>代号：餐厅</strong>
          <small>辅助控制台</small>
        </span>
        <button type="button" class="mobile-close" aria-label="关闭菜单" @click="mobileOpen = false">×</button>
      </div>

      <div class="sidebar-card user-card">
        <span class="avatar">{{ avatarText }}</span>
        <span class="user-copy">
          <strong>{{ account.email || '—' }}</strong>
          <small>
            <span class="status-dot online"></span>
            {{ roleLabel }} · {{ statusLabel }}
          </small>
        </span>
      </div>

      <nav class="sidebar-card nav-card" aria-label="主导航">
        <div class="nav-scroll">
          <div v-for="group in navGroups" :key="group.label">
            <div class="nav-label">{{ group.label }}</div>
            <button
              v-for="item in group.items"
              :key="item.id"
              type="button"
              class="nav-link"
              :class="{ 'is-active': activeNav === item.id }"
              :aria-current="activeNav === item.id ? 'page' : undefined"
              @click="selectNav(item)"
            >
              <span class="nav-icon"><component :is="item.icon" class="h-4 w-4" :stroke-width="2" /></span>
              <span class="nav-text">{{ item.label }}</span>
              <span v-if="!BUILT_PAGES.includes(item.id) && activeNav !== item.id" class="nav-tag">待接入</span>
            </button>
          </div>
        </div>
      </nav>

      <div class="sidebar-card footer-card">
        <div class="service-state">
          <span class="service-icon"><CircleCheck class="h-3.5 w-3.5" :stroke-width="2.2" /></span>
          <div>
            <strong class="text-xs">服务正常</strong>
            <small class="text-[10.5px] text-muted-foreground">许可 {{ expiry }} · 额度 {{ quotaTotal }}</small>
          </div>
        </div>

        <div class="mt-2.5 border-t border-border pt-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10.5px] font-bold tracking-[0.08em] text-muted-foreground">APP 会话令牌</span>
            <Smartphone class="h-3.5 w-3.5 shrink-0 text-muted-foreground" :stroke-width="1.8" />
          </div>

          <div class="mt-1.5 flex items-center gap-1.5 rounded-[9px] border border-border bg-muted px-2.5 py-1.5">
            <KeyRound class="h-3 w-3 shrink-0 text-muted-foreground" :stroke-width="1.8" />
            <code class="min-w-0 flex-1 break-all font-mono text-[10.5px] leading-relaxed">{{ appTokenText }}</code>
            <button
              type="button"
              class="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
              :aria-label="appTokenShown ? '隐藏令牌' : '显示令牌'"
              @click="appTokenShown = !appTokenShown"
            >
              <component :is="appTokenShown ? EyeOff : Eye" class="h-3 w-3" :stroke-width="1.8" />
            </button>
            <button type="button" class="shrink-0 text-muted-foreground transition-colors hover:text-foreground" aria-label="复制令牌" @click="copyAppToken">
              <Copy class="h-3 w-3" :stroke-width="1.8" />
            </button>
          </div>

          <div class="mt-2 flex gap-2">
            <Button variant="outline" size="sm" class="flex-1" :loading="appTokenBusy" @click="rotateAppToken">
              <RotateCcw class="h-3 w-3" /> 重置令牌
            </Button>
            <Button variant="ghost" size="sm" :aria-label="appPanelOpen ? '收起详情' : '展开详情'" @click="appPanelOpen = !appPanelOpen">
              <component :is="appPanelOpen ? ChevronUp : ChevronDown" class="h-3.5 w-3.5" />
            </Button>
          </div>

          <dl v-if="appPanelOpen" class="mt-2 space-y-1 border-t border-border pt-2 text-[10.5px]">
            <div class="flex items-start justify-between gap-2">
              <dt class="text-muted-foreground">有效期至</dt>
              <dd class="font-mono font-semibold tabular-nums">{{ appTokenExpiry || '—' }}</dd>
            </div>
            <div class="flex items-start justify-between gap-2">
              <dt class="text-muted-foreground">可读取账号</dt>
              <dd class="font-mono font-semibold tabular-nums">{{ appSessionInfo?.gameAccountCount ?? '—' }} 个</dd>
            </div>
          </dl>

          <div v-if="appPanelOpen" class="mt-2 border-t border-border pt-2">
            <span class="text-[10px] font-bold tracking-[0.08em] text-muted-foreground">客户端接口 · GET</span>
            <div class="mt-1 flex items-start gap-1.5">
              <code class="min-w-0 flex-1 break-all font-mono text-[10px] leading-relaxed">{{ appSessionInfo?.endpoint || '—' }}</code>
              <button type="button" class="shrink-0 text-muted-foreground transition-colors hover:text-foreground" aria-label="复制接口地址" @click="copyAppEndpoint">
                <Copy class="h-3 w-3" :stroke-width="1.8" />
              </button>
            </div>
            <p class="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
              请求头 X-App-Token: &lt;会话令牌&gt;。退出、封禁或重置后旧令牌立即失效。
            </p>
          </div>
        </div>
      </div>
    </aside>

    <button type="button" class="mobile-mask" aria-label="关闭菜单" @click="mobileOpen = false"></button>

    <!-- ───────────── 主区 ───────────── -->
    <div class="main-col">
      <header class="topbar">
        <button type="button" class="menu-button" aria-label="打开菜单" @click="mobileOpen = true">
          <Menu class="h-4 w-4" />
        </button>
        <div class="page-heading">
          <small>{{ isHome ? 'OVERVIEW' : 'MODULE' }}</small>
          <strong>{{ isHome ? '经营概览' : activeModule.label }}</strong>
        </div>
        <div class="topbar-right">
          <span class="service-pill">
            <span class="status-dot" :class="game.status === 'online' ? 'online' : ''"></span>
            {{ gameStatusText }}
          </span>
          <Button variant="outline" size="sm" @click="emit('logout')">
            <LogOut class="h-3.5 w-3.5" /> 退出
          </Button>
        </div>
      </header>

      <div class="content">

      <CardKeysView
        :key="accountEpoch"
        v-if="activeNav === 'cardkeys' && isAdmin"
        :account="account"
        @toast="forwardToast"
      />

      <AccountsView
        :key="accountEpoch"
        v-else-if="activeNav === 'account'"
        :account="account"
        @toast="forwardToast"
        @account-switched="onAccountSwitched"
      />

      <DishView
        :key="accountEpoch"
        v-else-if="activeNav === 'recipes'"
        :account="account"
        @toast="forwardToast"
      />

      <StaffView
        :key="accountEpoch"
        v-else-if="activeNav === 'staff'"
        :account="account"
        @toast="forwardToast"
      />

      <PetView
        :key="accountEpoch"
        v-else-if="activeNav === 'pets'"
        :account="account"
        @toast="forwardToast"
      />

      <FriendView
        :key="accountEpoch"
        v-else-if="activeNav === 'friends'"
        :account="account"
        @toast="forwardToast"
      />

      <ShopView
        :key="accountEpoch"
        v-else-if="activeNav === 'shop'"
        :account="account"
        @toast="forwardToast"
      />

      <DexView
        :key="accountEpoch"
        v-else-if="activeNav === 'collection'"
        :account="account"
        @toast="forwardToast"
      />

      <MessagesView
        :key="accountEpoch"
        v-else-if="activeNav === 'messages'"
        :account="account"
        @toast="forwardToast"
      />

      <ActivityView
        :key="accountEpoch"
        v-else-if="activeNav === 'activity'"
        :account="account"
        @toast="forwardToast"
      />

      <ProfileView
        :key="accountEpoch"
        v-else-if="activeNav === 'profile'"
        :account="account"
        @toast="forwardToast"
      />

      <AutomationView
        :key="accountEpoch"
        v-else-if="activeNav === 'automation'"
        @toast="forwardToast"
      />

      <SettingsView
        :key="accountEpoch"
        v-else-if="activeNav === 'settings'"
        :account="account"
        @toast="forwardToast"
        @account-updated="emit('account-updated')"
      />

      <motion.section
        v-else
        class="min-w-0 surface p-5"
        :initial="{ opacity: 0, y: 12 }"
        :animate="{ opacity: 1, y: 0 }"
        :transition="{ duration: 0.4, delay: 0.12, ease }"
      >
        <div>
                    <template v-if="isHome">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span class="inline-flex items-center gap-1.5">
                  <span class="status-dot" :class="game.status === 'online' ? 'online' : (game.status === 'error' || game.status === 'offline' ? 'error' : '')"></span>
                  {{ gameStatusText }}
                </span>
                <span class="text-border">·</span>
                <span>{{ gameUpdatedText }}</span>
                <span v-if="game.playerName" class="text-border">·</span>
                <span v-if="game.playerName">{{ game.playerName }}</span>
              </div>
              <div class="flex items-center gap-2">
                <Button size="sm" variant="ghost" class="px-2 text-[0.6875rem]" :disabled="gameLoading" @click="loadGame(true)">
                  <RefreshCw class="h-3 w-3" /> 刷新
                </Button>
                <Button size="sm" variant="ghost" class="px-2 text-[0.6875rem]" @click="goAccounts">
                  <Plug class="h-3 w-3" /> 管理账号
                </Button>
              </div>
            </div>

            <Alert v-if="noGameAccount" variant="info" class="mb-3">
              <template #icon><CircleUserRound class="mt-0.5 h-4 w-4 shrink-0" /></template>
              <span class="flex flex-wrap items-center gap-x-3 gap-y-2">
                名下还没有游戏账号，下面显示的是默认空数据。
                <button type="button" class="text-link" @click="goAccounts">去添加账号</button>
              </span>
            </Alert>

            <!-- 上排：玩家 / 货币 / 大胃王 -->
            <div class="grid gap-3 lg:grid-cols-[1.35fr_1fr_1fr]">
              <!-- 玩家卡片：头像 + 等级 + 经验进度条 + 装修等级 -->
              <div class="flex flex-col rounded-md border border-border bg-muted/50 p-4">
              <div class="flex gap-4">
                <div class="grid h-[4.5rem] w-[4.5rem] shrink-0 place-items-center overflow-hidden rounded-md bg-muted">
                  <img
                    v-if="game.avatarUrl && !avatarBroken"
                    :src="game.avatarUrl"
                    alt=""
                    class="h-full w-full object-cover"
                    referrerpolicy="no-referrer"
                    @error="avatarBroken = true"
                  />
                  <CircleUserRound v-else class="h-8 w-8 text-muted-foreground" :stroke-width="1.5" />
                </div>

                <div class="min-w-0 flex-1">
                  <span class="block truncate text-[11px] font-semibold text-muted-foreground">
                    {{ game.playerName || '未连接' }}
                  </span>

                  <div class="mt-1.5 flex items-end justify-between gap-2">
                    <span class="text-lg font-extrabold leading-none">Lv.{{ game.level ?? '—' }}</span>
                    <span class="text-right text-[11px] leading-none tabular-nums text-muted-foreground">
                      {{ expText }}
                      <span class="ml-1 font-bold text-primary">{{ expPercentText }}</span>
                    </span>
                  </div>

                  <div class="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      class="absolute inset-0 exp-gradient"
                      :style="{ clipPath: `inset(0 ${100 - expPercent}% 0 0)` }"
                    ></div>
                  </div>

                  <div class="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <TrendingUp class="h-3 w-3 text-primary" :stroke-width="1.8" />
                    当前升级速度
                    <span class="font-bold text-foreground">{{ speedText }}</span>
                    <span v-if="expUpgradable" class="ml-auto rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-bold text-accent">
                      可升级
                    </span>
                  </div>
                </div>
              </div>

                <!-- 装修等级：与上方等级同格式 -->
                <div class="mt-3 border-t border-border pt-3">
                  <div class="flex items-end justify-between gap-2">
                    <span class="flex items-baseline gap-1.5">
                      <span class="text-[11px] font-semibold text-muted-foreground">装修</span>
                      <span class="text-lg font-extrabold leading-none">
                        Lv.{{ game.decor && game.decor.level != null ? game.decor.level : '—' }}
                      </span>
                    </span>
                    <span class="text-right text-[11px] leading-none tabular-nums text-muted-foreground">
                      {{ decorText }}
                      <span class="ml-1 font-bold text-warning">{{ decorPercentText }}</span>
                    </span>
                  </div>

                  <div class="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      class="absolute inset-0 exp-gradient"
                      :style="{ clipPath: `inset(0 ${100 - decorPercent}% 0 0)` }"
                    ></div>
                  </div>
                </div>
              </div>

              <!-- 货币卡片 -->
              <div class="rounded-md border border-border bg-muted/50 p-4">
                <span class="flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground">
                  <Coins class="h-3.5 w-3.5 text-warning" :stroke-width="1.8" /> 货币
                </span>
                <div class="mt-3 space-y-2.5">
                  <div class="flex items-baseline justify-between gap-2">
                    <span class="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Coins class="h-3.5 w-3.5" :stroke-width="1.6" /> 金币
                    </span>
                    <span class="metric-value text-[#d97706]">{{ fmtNumber(game.gold) }}</span>
                  </div>
                  <div class="h-px bg-border"></div>
                  <div class="flex items-baseline justify-between gap-2">
                    <span class="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Gem class="h-3.5 w-3.5" :stroke-width="1.6" /> 点券
                    </span>
                    <span class="metric-value text-primary">{{ fmtNumber(game.coupon) }}</span>
                  </div>
                </div>
              </div>

              <!-- 大胃王卡片：每种数量 + 使用 -->
              <div class="flex flex-col rounded-md border border-border bg-muted/50 p-4">
                <div class="flex items-center justify-between gap-2">
                  <span class="flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground">
                    <ChefHat class="h-3.5 w-3.5 text-success" :stroke-width="1.8" /> 大胃王
                  </span>
                  <span class="text-[11px] text-muted-foreground">
                    合计 <span class="font-bold text-foreground tabular-nums">{{ gourmetTotal }}</span>
                  </span>
                </div>

                <div class="mt-2 space-y-1">
                  <div
                    v-for="row in gourmetRows"
                    :key="row.id"
                    class="flex items-center gap-2 rounded-[9px] border border-border bg-card px-2.5 py-1.5"
                  >
                    <span class="min-w-0 flex-1 truncate text-[11px]">{{ row.name }}</span>
                    <span class="text-[11px] font-bold tabular-nums">{{ row.count }}</span>
                    <div class="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        class="h-6 px-1.5 text-[0.625rem]"
                        :disabled="row.count < 1 || Boolean(gourmetUsing) || game.status !== 'online'"
                        @click="useGourmet(row)"
                      >
                        {{ gourmetUsing === row.id ? '使用中' : '使用' }}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        class="h-6 px-1.5 text-[0.625rem]"
                        :disabled="row.count < 1 || batchUsing || game.status !== 'online'"
                        @click="openBatch(row)"
                      >
                        批量
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 下排：运行日志 -->
            <div class="mt-3 overflow-hidden rounded-md border border-border bg-card">
              <header class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
                <div class="flex items-center gap-2">
                  <ScrollText class="h-4 w-4 text-primary" :stroke-width="1.8" />
                  <span class="text-sm font-bold">运行日志</span>
                  <span class="pill">{{ filteredLogs.length }} 条</span>
                </div>
                <div class="flex items-center gap-1">
                  <ListFilter class="mr-1 h-3.5 w-3.5 text-muted-foreground" :stroke-width="1.8" />
                  <button
                    v-for="item in LOG_FILTERS"
                    :key="item.value"
                    class="rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors"
                    :class="logFilter === item.value ? 'bg-primary text-white' : 'bg-muted text-muted-foreground hover:text-foreground'"
                    @click="logFilter = item.value"
                  >
                    {{ item.label }}
                    <span class="ml-1 tabular-nums opacity-60">{{ logCount(item.value) }}</span>
                  </button>
                </div>
              </header>

              <div class="max-h-[280px] overflow-auto px-4 py-1">
                <div v-if="!filteredLogs.length" class="py-10 text-center text-xs text-muted-foreground">
                  暂无日志
                </div>
                <div
                  v-for="log in filteredLogs"
                  :key="log.id"
                  class="flex items-start gap-2 border-b border-border/60 py-1.5 last:border-0"
                >
                  <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" :class="levelDot(log.level)"></span>
                  <span class="shrink-0 font-mono text-[10.5px] leading-5 text-muted-foreground">{{ logTime(log.at) }}</span>
                  <span
                    v-if="logModule(log)"
                    class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold leading-none text-muted-foreground"
                  >{{ logModule(log) }}</span>
                  <span
                    class="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none"
                    :class="levelBadge(log.level)"
                  >{{ levelLabel(log.level) }}</span>
                  <span class="min-w-0 flex-1 text-xs leading-5" :class="levelText(log.level)">{{ logMessage(log) }}</span>
                </div>
              </div>
            </div>
          </template>

          <div v-else class="flex min-h-[520px] flex-col items-center justify-center text-center">
            <div class="grid h-16 w-16 place-items-center rounded-lg bg-primary/10">
              <component :is="activeModule.icon" class="h-7 w-7 text-primary" :stroke-width="1.8" />
            </div>
            <h2 class="mt-5 text-2xl font-extrabold">{{ activeModule.label }}</h2>
            <p class="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
              该分类入口已建好，页面内容正在制作中。后续功能将接入这里。
            </p>
            <Badge variant="quiet" class="mt-5">
              <Construction class="h-3 w-3" /> 页面待接入
            </Badge>
          </div>
        </div>
      </motion.section>
      </div>
    </div>

    <!-- 批量使用弹框 -->
    <Modal
      :open="Boolean(batchTarget)"
      :title="batchTarget ? `批量使用 · ${batchTarget.name}` : '批量使用'"
      :subtitle="batchTarget ? `当前持有 ${batchTarget.count} 个，最多可使用 ${batchTarget.count} 个` : ''"
      width="max-w-md"
      @close="closeBatch"
    >
      <div class="space-y-4">
        <div>
          <label class="mb-1.5 block font-mono text-[0.625rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
            使用数量
          </label>
          <div class="flex items-stretch overflow-hidden rounded-[10px] border border-border bg-card">
            <button
              type="button"
              class="h-10 shrink-0 border-r border-border px-2 font-mono text-[0.625rem] font-bold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              :disabled="batchValue <= 1"
              @click="setBatch(1)"
            >
              MIN
            </button>
            <button
              type="button"
              class="grid h-10 w-9 shrink-0 place-items-center border-r border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              :disabled="batchValue <= 1"
              aria-label="减少一个"
              @click="stepBatch(-1)"
            >
              <Minus class="h-3.5 w-3.5" :stroke-width="2.2" />
            </button>
            <input
              ref="batchInput"
              :value="batchText"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              class="h-10 min-w-0 flex-1 border-r border-border bg-transparent text-center font-mono text-lg font-bold tabular-nums outline-none"
              @input="onBatchInput"
              @blur="onBatchBlur"
              @wheel="onBatchWheel"
              @keydown.enter="confirmBatch"
            />
            <button
              type="button"
              class="grid h-10 w-9 shrink-0 place-items-center border-r border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              :disabled="batchValue >= batchMax"
              aria-label="增加一个"
              @click="stepBatch(1)"
            >
              <Plus class="h-3.5 w-3.5" :stroke-width="2.2" />
            </button>
            <button
              type="button"
              class="h-10 shrink-0 px-2 font-mono text-[0.625rem] font-bold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              :disabled="batchValue >= batchMax"
              @click="setBatch(batchMax)"
            >
              MAX
            </button>
          </div>
          <p class="mt-2 text-[11px] text-muted-foreground">
            滚轮上下滑动可增减数量 · 上限 {{ batchMax }} 个
          </p>
        </div>

        <div v-if="batchReward" class="soft-panel">
          <p class="text-[11px] font-semibold text-muted-foreground">预计收益（按上一只估算）</p>
          <p class="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span class="font-display text-lg font-bold tabular-nums text-accent">{{ fmtNumber(batchReward.coin * batchValue) }}</span>
            <span class="text-[0.625rem] text-muted-foreground">金币</span>
            <span class="font-display text-lg font-bold tabular-nums text-accent">{{ fmtNumber(batchReward.exp * batchValue) }}</span>
            <span class="text-[0.625rem] text-muted-foreground">经验</span>
          </p>
        </div>
      </div>

      <template #footer>
        <Button variant="ghost" :disabled="batchUsing" @click="closeBatch">取消</Button>
        <Button :disabled="batchUsing || batchValue < 1" @click="confirmBatch">
          {{ batchUsing ? '使用中…' : `确认使用 ${batchValue} 个` }}
        </Button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
/* ───────────── 外壳：左侧栏 + 顶栏 + 内容区 ───────────── */
.shell {
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  height: 100dvh;
  overflow: hidden;
  background: rgb(var(--background));
  color: rgb(var(--foreground));
}

.sidebar {
  position: relative;
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  padding: 10px;
  background: rgb(var(--background));
  border-right: 1px solid rgb(var(--border));
  overflow: hidden;
}

.sidebar-card {
  border: 1px solid rgb(var(--border));
  border-radius: 12px;
  background: rgb(var(--card) / 0.86);
  box-shadow: 0 1px 2px rgb(15 23 42 / 0.03);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
}

.brand-card {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 54px;
  padding: 10px 12px;
}
.brand-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  color: #fff;
  background: linear-gradient(135deg, #3b82f6, #2563eb);
  box-shadow: 0 4px 12px rgb(37 99 235 / 0.25);
}
.brand-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.25;
}
.brand-copy strong {
  font-size: 14px;
  font-weight: 800;
  color: transparent;
  background: linear-gradient(135deg, #3b82f6, #2563eb);
  -webkit-background-clip: text;
  background-clip: text;
}
.brand-copy small {
  margin-top: 2px;
  font-size: 11px;
  color: rgb(var(--muted-foreground));
}
.mobile-close {
  display: none;
  margin-left: auto;
  border: 0;
  background: none;
  font-size: 22px;
  line-height: 1;
  color: rgb(var(--muted-foreground));
}

.user-card {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 58px;
  padding: 10px;
}
.avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  color: #fff;
  font-size: 13px;
  font-weight: 800;
  background: linear-gradient(135deg, #3b82f6, #2563eb);
  box-shadow: 0 4px 12px rgb(37 99 235 / 0.22);
}
.user-copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.user-copy strong {
  font-size: 12.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.user-copy small {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: rgb(var(--muted-foreground));
}

.nav-card {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.nav-scroll {
  height: 100%;
  padding: 9px;
  overflow-y: auto;
}
.nav-label {
  margin: 4px 10px 7px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: rgb(var(--muted-foreground));
}
.nav-link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 42px;
  margin: 3px 0;
  padding: 6px 10px 6px 7px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: rgb(var(--muted-foreground));
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  transition: color 0.2s, background 0.2s, box-shadow 0.2s;
}
.nav-link:hover {
  background: rgb(var(--muted));
  color: rgb(var(--foreground));
}
.nav-link.is-active {
  background: rgb(var(--primary));
  color: #fff;
  box-shadow: 0 3px 10px rgb(37 99 235 / 0.24);
}
.nav-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: rgb(var(--muted));
  color: rgb(var(--muted-foreground));
  transition: transform 0.2s, color 0.2s, background 0.2s;
}
.nav-link:hover .nav-icon { transform: scale(1.05); }
.nav-link.is-active .nav-icon {
  background: rgb(255 255 255 / 0.2);
  color: #fff;
}
.nav-text { flex: 1; }
.nav-tag { font-size: 10px; opacity: 0.75; }

.footer-card {
  flex: none;
  padding: 9px;
}
.service-state {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 9px;
  border-radius: 9px;
  background: rgb(var(--muted));
}
.service-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  border-radius: 8px;
  color: rgb(var(--success));
  background: rgb(var(--success) / 0.12);
}
.service-state > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.main-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  overflow: hidden;
}

.topbar {
  position: relative;
  z-index: 40;
  flex: none;
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 64px;
  padding: 10px 22px;
  background: rgb(var(--card) / 0.92);
  border-bottom: 1px solid rgb(var(--border));
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
}
.menu-button {
  display: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid rgb(var(--border));
  border-radius: 9px;
  background: transparent;
  color: rgb(var(--muted-foreground));
}
.page-heading {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.page-heading small {
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.15em;
  color: rgb(var(--muted-foreground));
}
.page-heading strong {
  font-size: 18px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  margin-left: auto;
}
.service-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 10px;
  border: 1px solid rgb(var(--border));
  border-radius: 999px;
  background: rgb(var(--muted) / 0.7);
  color: rgb(var(--muted-foreground));
  font-size: 11.5px;
}

.content {
  flex: 1;
  min-height: 0;
  padding: 20px;
  overflow-y: auto;
}

.mobile-mask { display: none; }

@media (max-width: 980px) {
  .shell { grid-template-columns: 1fr; }
  .sidebar {
    position: fixed;
    inset: 0 auto 0 0;
    width: min(280px, 84vw);
    transform: translateX(-105%);
    transition: transform 0.24s;
  }
  .mobile-open .sidebar {
    transform: translateX(0);
    box-shadow: 18px 0 48px rgb(15 23 42 / 0.18);
  }
  .mobile-mask {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 45;
    border: 0;
    background: rgb(17 24 39 / 0.42);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.24s;
  }
  .mobile-open .mobile-mask { opacity: 1; pointer-events: auto; }
  .menu-button { display: grid; }
  .mobile-close { display: block; }
}

@media (max-width: 720px) {
  .topbar { gap: 8px; min-height: 58px; padding: 8px 12px; }
  .service-pill { display: none; }
  .page-heading strong { font-size: 15px; }
  .content { padding: 12px; }
}
</style>
