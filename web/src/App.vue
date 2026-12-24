<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { AnimatePresence, motion } from 'motion-v';
import { UtensilsCrossed, LayoutGrid, Users, ShieldCheck, CircleCheck } from '@lucide/vue';
import { api } from './api';
import Tabs from './components/ui/Tabs.vue';
import LoginView from './views/LoginView.vue';
import RegisterView from './views/RegisterView.vue';
import RenewView from './views/RenewView.vue';
import HomeView from './views/HomeView.vue';

const AUTH_VIEWS = ['login', 'register', 'renew'];
const TAB_LABELS = { login: '登录', register: '注册', renew: '续费' };
const tabItems = AUTH_VIEWS.map((value) => ({ value, label: TAB_LABELS[value] }));

const FEATURES = [
  { icon: LayoutGrid, title: '菜单与库存', desc: '实时查看菜品、员工和经营状态', chip: '59 130 246' },
  { icon: Users, title: '多账号管理', desc: 'Code 添加、启停和会话统一控制', chip: '16 185 129' },
  { icon: ShieldCheck, title: '本地安全运行', desc: '登录票据只保存在本机服务中', chip: '245 158 11' },
];

const view = ref('login');
const account = ref(null);

const toastMessage = ref('');
const toastVisible = ref(false);
const toastError = ref(false);
let toastTimer = null;

const activeTab = computed({
  get: () => (view.value === 'home' ? 'login' : view.value),
  set: (value) => goto(value),
});

function showToast(message, error = false) {
  toastMessage.value = message;
  toastError.value = error;
  toastVisible.value = true;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastVisible.value = false; }, 3600);
}

function onToast(payload) {
  const message = typeof payload === 'string' ? payload : payload.message;
  const error = typeof payload === 'object' && Boolean(payload.error);
  showToast(message, error);
}

const isLoggedIn = computed(() => Boolean(account.value) && Boolean(localStorage.getItem('qr-token')));

function goto(target) {
  if (target === 'home' && !localStorage.getItem('qr-token')) return;
  location.hash = `#/${target}`;
}

function applyTitle(value) {
  document.title = value === 'home'
    ? '控制台 · 代号：餐厅'
    : `${TAB_LABELS[value]} · 代号：餐厅`;
}

function route() {
  const hash = location.hash || '#/login';
  if (hash.startsWith('#/home')) {
    if (!localStorage.getItem('qr-token')) {
      location.hash = '#/login';
      return;
    }
    view.value = 'home';
  } else {
    const name = hash.replace('#/', '');
    view.value = AUTH_VIEWS.includes(name) ? name : 'login';
  }
  applyTitle(view.value);
}

function onLogin(payload) {
  localStorage.setItem('qr-token', payload.token);
  account.value = payload.account;
  showToast('登录成功，正在进入控制台');
  goto('home');
}

async function onLogout() {
  await api('/api/auth/logout', { method: 'POST', auth: true });
  localStorage.removeItem('qr-token');
  account.value = null;
  showToast('已退出登录');
  goto('login');
}

/** 子页面改了密码、免验证登录或兑换卡密后，重新拉一次账号快照（许可时间、额度会变） */
async function refreshAccount() {
  const { status, data } = await api('/api/auth/me', { auth: true });
  if (status === 200 && data.ok) account.value = data.account;
}

async function boot() {
  const token = localStorage.getItem('qr-token');
  if (token) {
    // 先按 hash 立即路由，避免刷新时闪登录页；再后台异步验证 token
    route();
    const { status, data } = await api('/api/auth/me', { auth: true });
    if (status === 200 && data.ok) {
      account.value = data.account;
    } else {
      // token 失效：清掉并踢回登录页
      localStorage.removeItem('qr-token');
      account.value = null;
      if (view.value === 'home') {
        location.hash = '#/login';
        route();
      }
    }
    return;
  }
  route();
}

watch(view, applyTitle);

onMounted(() => {
  window.addEventListener('hashchange', route);
  boot();
});

onUnmounted(() => {
  window.removeEventListener('hashchange', route);
  clearTimeout(toastTimer);
});
</script>

<template>
  <!-- 已登录：整套侧栏 + 顶栏 + 内容区由 HomeView 负责 -->
  <HomeView
    v-if="view === 'home'"
    :account="account || {}"
    @toast="onToast"
    @logout="onLogout"
    @account-updated="refreshAccount"
  />

  <!-- 未登录：左品牌卖点 + 右表单卡 -->
  <div v-else class="relative min-h-screen bg-background">
    <div class="paper-grain pointer-events-none fixed inset-0 z-0 opacity-60" aria-hidden="true" />

    <div class="relative z-10 mx-auto grid min-h-screen w-full max-w-[1160px] items-center gap-10 px-4 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)] lg:gap-14 lg:px-8">
      <section class="min-w-0">
        <div class="flex items-center gap-3">
          <span class="grid h-11 w-11 place-items-center rounded-[12px] bg-primary text-white shadow-[0_8px_20px_rgb(37_99_235/0.3)]">
            <UtensilsCrossed class="h-5 w-5" :stroke-width="2" />
          </span>
          <span class="flex flex-col leading-tight">
            <strong class="text-lg font-extrabold tracking-tight">代号：餐厅</strong>
            <small class="mt-0.5 text-[11px] font-semibold tracking-[0.14em] text-muted-foreground">辅助控制台</small>
          </span>
        </div>

        <h1 class="mt-8 text-[clamp(2rem,3.6vw,2.75rem)] font-extrabold leading-[1.16] tracking-[-0.02em]">
          欢迎回来，<br>继续打理你的餐厅
        </h1>
        <p class="mt-4 max-w-[42ch] text-sm leading-[1.8] text-muted-foreground">
          登录管理账号，查看许可有效期与游戏账号额度。熟悉的餐厅，换一种方式营业。
        </p>

        <ul class="mt-8 space-y-3">
          <li
            v-for="item in FEATURES"
            :key="item.title"
            class="surface flex items-start gap-3.5 px-4 py-3.5"
          >
            <span class="icon-chip" :style="{ '--chip': item.chip }">
              <component :is="item.icon" class="h-4 w-4" :stroke-width="2" />
            </span>
            <span class="min-w-0">
              <strong class="block text-sm font-bold">{{ item.title }}</strong>
              <small class="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{{ item.desc }}</small>
            </span>
          </li>
        </ul>

        <p class="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
          <CircleCheck class="h-3.5 w-3.5 text-success" :stroke-width="2" />
          服务正常运行中 · 登录票据仅保存在本机
        </p>
      </section>

      <section class="surface min-w-0 p-6 sm:p-8">
        <Tabs v-model="activeTab" :tabs="tabItems" class="mb-6" />
        <AnimatePresence mode="wait">
          <motion.div
            :key="view"
            :initial="{ opacity: 0, y: 10 }"
            :animate="{ opacity: 1, y: 0 }"
            :exit="{ opacity: 0, y: -6 }"
            :transition="{ duration: 0.24, ease: [0.165, 0.84, 0.44, 1] }"
          >
            <LoginView v-if="view === 'login'" @login="onLogin" @toast="onToast" @goto="goto" />
            <RegisterView v-else-if="view === 'register'" @toast="onToast" @goto="goto" />
            <RenewView v-else @toast="onToast" @goto="goto" />
          </motion.div>
        </AnimatePresence>
      </section>
    </div>
  </div>

  <AnimatePresence>
    <motion.div
      v-if="toastVisible"
      key="toast"
      class="fixed left-1/2 top-5 z-50 max-w-[min(520px,calc(100%-32px))] rounded-[10px] px-4 py-2.5 text-[13px] font-semibold shadow-pop"
      :class="toastError ? 'bg-destructive text-white' : 'bg-[#0f172a] text-white'"
      :initial="{ opacity: 0, y: -12, x: '-50%' }"
      :animate="{ opacity: 1, y: 0, x: '-50%' }"
      :exit="{ opacity: 0, y: -8, x: '-50%' }"
      :transition="{ duration: 0.22, ease: [0.165, 0.84, 0.44, 1] }"
      role="status"
      aria-live="polite"
    >
      {{ toastMessage }}
    </motion.div>
  </AnimatePresence>
</template>
