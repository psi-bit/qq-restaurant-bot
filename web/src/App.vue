<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { AnimatePresence, motion } from 'motion-v';
import { UtensilsCrossed, CircleCheck, LogOut } from '@lucide/vue';
import { api } from './api';
import Button from './components/ui/Button.vue';
import Tabs from './components/ui/Tabs.vue';
import BrandPanelScene from './components/BrandPanelScene.vue';
import LoginView from './views/LoginView.vue';
import RegisterView from './views/RegisterView.vue';
import RenewView from './views/RenewView.vue';
import HomeView from './views/HomeView.vue';

const AUTH_VIEWS = ['login', 'register', 'renew'];
const TAB_LABELS = { login: '登录', register: '注册', renew: '续费' };
const tabItems = AUTH_VIEWS.map((value) => ({ value, label: TAB_LABELS[value] }));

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

/** 左上角品牌区：已登录回主页，未登录才去登录页 */
function goBrand() {
  goto(isLoggedIn.value ? 'home' : 'login');
}

function applyTitle(value) {
  document.title = value === 'home'
    ? '主页 · QQ经典餐厅智能助手'
    : `${TAB_LABELS[value]} · QQ经典餐厅智能助手`;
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
  showToast('登录成功，正在进入主页');
  goto('home');
}

async function onLogout() {
  await api('/api/auth/logout', { method: 'POST', auth: true });
  localStorage.removeItem('qr-token');
  account.value = null;
  showToast('已退出登录');
  goto('login');
}

async function boot() {
  const token = localStorage.getItem('qr-token');
  if (token) {
    const { status, data } = await api('/api/auth/me', { auth: true });
    if (data.ok && status === 200) {
      account.value = data.account;
    } else {
      localStorage.removeItem('qr-token');
      account.value = null;
    }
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
  <div class="paper-grain pointer-events-none fixed inset-0 z-0 opacity-30" aria-hidden="true" />

  <header class="relative z-10 border-b border-border bg-card">
    <div class="mx-auto flex h-[72px] w-[calc(100%-32px)] sm:w-[calc(100%-64px)] max-w-[1680px] items-center justify-between gap-6">
      <a class="flex items-center gap-3 text-foreground no-underline" :href="isLoggedIn ? '#/home' : '#/login'" @click.prevent="goBrand">
        <span class="grid h-9 w-9 place-items-center border border-ink bg-ink font-display text-xl text-butter">
          <UtensilsCrossed class="h-5 w-5" :stroke-width="1.8" />
        </span>
        <span class="flex flex-col leading-tight">
          <strong class="text-base">QQ经典餐厅</strong>
          <small class="mt-1 font-mono text-[0.625rem] tracking-[0.12em] text-muted-foreground">智能助手管理台 / CONSOLE</small>
        </span>
      </a>
      <div class="flex items-center gap-3">
        <div class="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <CircleCheck class="h-3.5 w-3.5 text-success" :stroke-width="2" />
          <span>服务正常</span>
          <span class="mx-1 text-border">/</span>
          <span class="hidden sm:inline">VUE 3 · SHADCN</span>
        </div>
        <Button v-if="view === 'home'" variant="outline" size="sm" @click="onLogout">
          <LogOut class="h-4 w-4" /> 退出登录
        </Button>
      </div>
    </div>
  </header>

  <main v-if="view !== 'home'" class="relative z-10 mx-auto my-10 grid w-[min(1120px,calc(100%-32px))] overflow-hidden border border-ink bg-card shadow-hard-lg lg:grid-cols-[1fr_1fr]">
    <section class="relative flex flex-col overflow-hidden bg-ink p-10 text-background">
      <span class="font-mono text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-butter">EST. 2009 · 经典回归</span>
      <h1 class="mt-5 font-display text-[clamp(2.5rem,4vw,3.5rem)] font-bold leading-[1.08]">把餐厅<br>交给助手</h1>
      <p class="mt-4 max-w-[34ch] text-sm leading-[1.8] text-background/80">
        登录你的管理账号，查看许可有效期与游戏账号额度。熟悉的餐厅，换一种方式营业。
      </p>

      <BrandPanelScene />

      <ul class="relative mt-auto space-y-2.5 pt-7">
        <li v-for="(line, index) in ['账号许可与有效期一目了然', '游戏账号额度集中管理', '后续功能持续接入']" :key="line" class="flex items-baseline gap-3 border-t border-background/15 pt-2.5 text-xs text-background/80">
          <span class="font-mono text-[0.625rem] text-butter">0{{ index + 1 }}</span>
          {{ line }}
        </li>
      </ul>
      <div class="pointer-events-none absolute bottom-[168px] right-8 grid h-[74px] w-[74px] -rotate-12 place-items-center rounded-full border-2 border-accent text-center font-mono text-[0.6875rem] leading-tight tracking-wider text-accent">
        OPEN<br><span class="font-display tracking-normal">营业中</span>
      </div>
    </section>

    <section class="p-9 sm:p-10">
      <Tabs v-model="activeTab" :tabs="tabItems" class="mb-7" />
      <AnimatePresence mode="wait">
        <motion.div
          :key="view"
          :initial="{ opacity: 0, y: 12 }"
          :animate="{ opacity: 1, y: 0 }"
          :exit="{ opacity: 0, y: -8 }"
          :transition="{ duration: 0.28, ease: [0.165, 0.84, 0.44, 1] }"
        >
          <LoginView v-if="view === 'login'" @login="onLogin" @toast="onToast" @goto="goto" />
          <RegisterView v-else-if="view === 'register'" @toast="onToast" @goto="goto" />
          <RenewView v-else @toast="onToast" @goto="goto" />
        </motion.div>
      </AnimatePresence>
    </section>
  </main>

  <div v-else class="relative z-10">
    <HomeView :account="account || {}" @toast="onToast" />
  </div>

  <AnimatePresence>
    <motion.div
      v-if="toastVisible"
      key="toast"
      class="fixed bottom-7 left-1/2 z-50 max-w-[min(520px,calc(100%-32px))] border px-5 py-3 text-sm shadow-hard"
      :class="toastError ? 'border-destructive bg-destructive text-white' : 'border-ink bg-ink text-background'"
      :initial="{ opacity: 0, y: 16, x: '-50%' }"
      :animate="{ opacity: 1, y: 0, x: '-50%' }"
      :exit="{ opacity: 0, y: 12, x: '-50%' }"
      :transition="{ duration: 0.24, ease: [0.165, 0.84, 0.44, 1] }"
      role="status"
      aria-live="polite"
    >
      {{ toastMessage }}
    </motion.div>
  </AnimatePresence>
</template>
