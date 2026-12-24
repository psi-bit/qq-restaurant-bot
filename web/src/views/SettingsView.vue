<script setup>
import { ref, computed, onMounted } from 'vue';
import { Gamepad2, Save, RotateCcw, BellRing, ExternalLink } from '@lucide/vue';
import AccountSettingsView from './AccountSettingsView.vue';
import Button from '../components/ui/Button.vue';
import Input from '../components/ui/Input.vue';
import Label from '../components/ui/Label.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast', 'account-updated']);

/* ------------------------------ 顶部切换 ------------------------------ */
const tab = ref('account');
const mainTabs = [
  { value: 'account', label: '账号设置' },
  { value: 'renew', label: '账号续费' },
  { value: 'notify', label: '通知提醒' },
];

/* ------------------------------ 游戏版本 ------------------------------ */
const DEFAULT_VERSION = '1.201.888.1';
const VERSION_RE = /^(\d{1,3})\.(\d{1,4})\.(\d{1,4})\.(\d{1,5})$/;

const version = ref(DEFAULT_VERSION);
const savedVersion = ref(DEFAULT_VERSION);
const savedBuild = ref(null);
const defaultVersion = ref(DEFAULT_VERSION);
const versionBusy = ref(false);
const versionError = ref('');

/** 与后端一致的构建号推导：第二段 × 100000 + 第四段（1.201.888.1 → 20100001） */
const previewBuild = computed(() => {
  const hit = version.value.trim().match(VERSION_RE);
  if (!hit) return null;
  const build = Number(hit[2]) * 100000 + Number(hit[4]);
  return build >= 1 && build <= 4294967295 ? build : null;
});
const versionDirty = computed(() => version.value.trim() !== savedVersion.value);

async function loadVersion() {
  const { status, data } = await api('/api/game/version', { auth: true });
  if (status === 200 && data.ok) {
    savedVersion.value = data.version || DEFAULT_VERSION;
    savedBuild.value = data.build ?? null;
    version.value = savedVersion.value;
    defaultVersion.value = data.defaultVersion || DEFAULT_VERSION;
  }
}

async function saveVersion(target) {
  versionError.value = '';
  const next = String(target ?? version.value).trim();
  if (!VERSION_RE.test(next)) {
    versionError.value = '版本号格式需为四段数字，例如 1.201.888.1';
    return;
  }
  if (!previewBuild.value) {
    versionError.value = '版本号超出可表示范围，请检查各段数字';
    return;
  }
  versionBusy.value = true;
  const { status, data } = await api('/api/game/version', {
    method: 'POST',
    auth: true,
    body: { version: next },
  });
  versionBusy.value = false;
  if (status === 200 && data.ok) {
    savedVersion.value = data.version;
    savedBuild.value = data.build ?? null;
    version.value = data.version;
    emit('toast', { message: data.message || '游戏版本已保存' });
    return;
  }
  versionError.value = data.message || '保存失败';
  emit('toast', { message: versionError.value, error: true });
}

/* ------------------------------ 通知提醒（QMsg 酱） ------------------------------ */
const notify = ref({
  bound: false,
  apiKeyMasked: '',
  apiKey: '',
  title: '',
  content: '',
  defaultTitle: '[QQ经典餐厅]账号掉线通知',
  defaultContent: '您的账号已经掉线，token凭证可能失效，请前往网页端查看！',
});
const notifyBusy = ref(false);
const testBusy = ref(false);
const notifyError = ref('');

async function loadNotify() {
  const { status, data } = await api('/api/notify', { auth: true });
  if (status === 200 && data.ok) {
    notify.value = { ...notify.value, ...data, apiKey: '' };
  }
}

async function saveNotify() {
  notifyError.value = '';
  const title = notify.value.title.trim();
  const content = notify.value.content.trim();
  if (!title) { notifyError.value = '请填写通知标题'; return; }
  if (!content) { notifyError.value = '请填写通知内容'; return; }
  notifyBusy.value = true;
  const { status, data } = await api('/api/notify', {
    method: 'POST',
    auth: true,
    body: {
      apiKey: notify.value.apiKey.trim(),
      title,
      content,
    },
  });
  notifyBusy.value = false;
  if (status === 200 && data.ok) {
    notify.value = { ...notify.value, ...data, apiKey: '' };
    emit('toast', { message: data.message || '通知设置已保存' });
    return;
  }
  notifyError.value = data.message || '保存失败';
  emit('toast', { message: notifyError.value, error: true });
}

async function testNotify() {
  if (testBusy.value) return;
  testBusy.value = true;
  const { status, data } = await api('/api/notify/test', { method: 'POST', auth: true, body: {} });
  testBusy.value = false;
  if (status === 200 && data.ok) {
    emit('toast', { message: data.message || '测试通知已发送' });
    return;
  }
  emit('toast', { message: data.message || '发送失败', error: true });
}

onMounted(() => {
  loadVersion();
  loadNotify();
});
</script>

<template>
  <div class="page-shell">
    <!-- 顶部切换：账号设置 / 账号续费 / 通知提醒（iOS 分段控件） -->
    <div class="inline-flex w-full max-w-[420px] gap-1 rounded-xl bg-[#eef0f4] p-1">
      <button
        v-for="t in mainTabs"
        :key="t.value"
        type="button"
        class="flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-all"
        :class="tab === t.value
          ? 'bg-white text-foreground shadow-[0_2px_6px_rgb(0_0_0/0.08)]'
          : 'text-[#8a8f98] hover:text-foreground'"
        @click="tab = t.value"
      >
        {{ t.label }}
      </button>
    </div>

    <!-- 账号设置：游戏版本 + 登录安全 -->
    <template v-if="tab === 'account'">
      <!-- 游戏客户端版本：全局生效，游戏更新导致 10027 时改这里 -->
      <section class="surface overflow-hidden">
        <header class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-3">
          <span class="flex items-center gap-1.5 text-xs font-semibold">
            <Gamepad2 class="h-3.5 w-3.5" :stroke-width="1.8" /> 游戏版本
          </span>
          <span class="font-mono text-[0.5625rem] text-muted-foreground">
            当前生效 {{ savedVersion }} · 构建号 {{ savedBuild ?? '—' }}
          </span>
        </header>

        <div class="p-4">
          <p class="text-xs font-semibold">客户端版本号</p>
          <p class="mt-0.5 text-[0.5625rem] leading-relaxed text-muted-foreground">
            登录时向游戏服务端上报的客户端版本（完整四段 A.B.C.D）。构建号按「第二段 × 100000 + 第四段」自动推导。游戏更新后若出现错误码 10027（客户端版本被拒），把这里改成新版本号即可。
          </p>

          <div class="mt-3 flex max-w-md flex-col gap-2 sm:flex-row sm:items-end">
            <div class="min-w-0 flex-1">
              <Label for="game-version">版本号</Label>
              <Input
                id="game-version"
                v-model="version"
                placeholder="1.201.888.1"
                spellcheck="false"
                autocomplete="off"
                class="mt-1 font-mono"
                @keyup.enter="saveVersion()"
              />
            </div>
            <div class="flex shrink-0 gap-2">
              <Button size="sm" :loading="versionBusy" :disabled="!versionDirty || !previewBuild" @click="saveVersion()">
                <Save class="h-3.5 w-3.5" /> 保存版本
              </Button>
              <Button
                variant="outline"
                size="sm"
                :disabled="versionBusy || savedVersion === defaultVersion"
                @click="saveVersion(defaultVersion)"
              >
                <RotateCcw class="h-3.5 w-3.5" /> 恢复默认
              </Button>
            </div>
          </div>

          <p v-if="versionError" class="mt-2 font-mono text-[0.6875rem] text-destructive">{{ versionError }}</p>
          <p v-else-if="!previewBuild" class="mt-2 font-mono text-[0.6875rem] text-muted-foreground">
            版本号需为四段数字，例如 {{ defaultVersion }}
          </p>
          <p v-else class="mt-2 text-[0.6875rem] text-muted-foreground">
            该版本对应构建号 <span class="font-mono font-semibold text-foreground">{{ previewBuild }}</span>。保存后对<strong class="font-semibold text-foreground">之后启动或重连</strong>的游戏账号生效；已在线账号需要先在「账号」页停止再启动一次。默认版本 {{ defaultVersion }}。
          </p>
        </div>
      </section>

      <AccountSettingsView
        :account="account"
        :show-renew="false"
        @toast="emit('toast', $event)"
        @account-updated="emit('account-updated')"
      />
    </template>

    <!-- 通知提醒（QMsg 酱） -->
    <template v-else-if="tab === 'notify'">
      <section class="surface overflow-hidden">
        <header class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-3">
          <span class="flex items-center gap-1.5 text-xs font-semibold">
            <BellRing class="h-3.5 w-3.5" :stroke-width="1.8" /> 通知提醒
          </span>
          <span class="font-mono text-[0.5625rem] text-muted-foreground">
            {{ notify.bound ? `已绑定 ${notify.apiKeyMasked}` : '未绑定' }}
          </span>
        </header>

        <div class="p-4">
          <p class="text-xs font-semibold">QMsg 酱推送</p>
          <p class="mt-0.5 text-[0.5625rem] leading-relaxed text-muted-foreground">
            绑定 QMsg 酱后，游戏账号掉线时会自动向你的 QQ 推送提醒。用 QQ 登录 QMsg 官网获取 API Key，并扫码添加机器人为好友完成绑定。
          </p>

          <div class="mt-3 flex gap-2">
            <a
              href="https://qmsg.zendee.cn/"
              target="_blank"
              rel="noopener"
              class="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
            >
              <ExternalLink class="h-3.5 w-3.5" :stroke-width="2" /> 前往 QMsg 官网
            </a>
          </div>

          <div class="mt-3 max-w-md space-y-2.5">
            <div>
              <Label for="notify-key">API Key</Label>
              <Input
                id="notify-key"
                v-model="notify.apiKey"
                type="password"
                :placeholder="notify.bound ? `已绑定 ${notify.apiKeyMasked}，留空不修改` : '粘贴 QMsg 酱的 API Key'"
                autocomplete="off"
                spellcheck="false"
                class="mt-1 font-mono"
              />
            </div>
            <div>
              <Label for="notify-title">通知标题</Label>
              <Input id="notify-title" v-model="notify.title" :placeholder="notify.defaultTitle" class="mt-1" />
            </div>
            <div>
              <Label for="notify-content">通知内容</Label>
              <textarea
                id="notify-content"
                v-model="notify.content"
                rows="3"
                :placeholder="notify.defaultContent"
                class="mt-1 w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-primary"
              ></textarea>
            </div>
          </div>

          <p v-if="notifyError" class="mt-2 font-mono text-[0.6875rem] text-destructive">{{ notifyError }}</p>

          <div class="mt-3 flex gap-2">
            <Button size="sm" :loading="notifyBusy" @click="saveNotify">
              <Save class="h-3.5 w-3.5" /> 保存
            </Button>
            <Button size="sm" variant="outline" :loading="testBusy" :disabled="!notify.bound && !notify.apiKey.trim()" @click="testNotify">
              <BellRing class="h-3.5 w-3.5" /> 测试发送
            </Button>
          </div>
        </div>
      </section>
    </template>

    <!-- 账号续费：续费与额度 -->
    <template v-else-if="tab === 'renew'">
      <AccountSettingsView
        :account="account"
        :show-security="false"
        @toast="emit('toast', $event)"
        @account-updated="emit('account-updated')"
      />
    </template>
  </div>
</template>
