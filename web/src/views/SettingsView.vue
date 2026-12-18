<script setup>
import { ref, computed, onMounted } from 'vue';
import { Settings2, Gamepad2, Save, RotateCcw } from '@lucide/vue';
import AccountSettingsView from './AccountSettingsView.vue';
import Button from '../components/ui/Button.vue';
import Input from '../components/ui/Input.vue';
import Label from '../components/ui/Label.vue';
import { api } from '../api';

defineProps({
  account: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['toast', 'account-updated']);

/* ------------------------------ 游戏版本 ------------------------------ */
const DEFAULT_VERSION = '1.169.888.1';
const VERSION_RE = /^(\d{1,3})\.(\d{1,4})\.(\d{1,4})\.(\d{1,5})$/;

const version = ref(DEFAULT_VERSION);
const savedVersion = ref(DEFAULT_VERSION);
const savedBuild = ref(null);
const defaultVersion = ref(DEFAULT_VERSION);
const versionBusy = ref(false);
const versionError = ref('');

/** 与后端一致的构建号推导：第二段 × 100000 + 第四段（1.169.888.1 → 16900001） */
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
    versionError.value = '版本号格式需为四段数字，例如 1.169.888.1';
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

onMounted(loadVersion);
</script>

<template>
  <div class="page-shell">
    <header class="surface surface-pad">
      <div class="card-head">
        <span class="icon-chip" style="--chip: 139 92 246"><Settings2 class="h-4 w-4" /></span>
        <div class="min-w-0">
          <h1 class="section-title">账号设置</h1>
          <p class="section-subtitle">修改当前登录账号的密码、免验证登录开关与卡密兑换，以及游戏客户端版本。</p>
        </div>
      </div>
    </header>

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
              placeholder="1.169.888.1"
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
      @toast="emit('toast', $event)"
      @account-updated="emit('account-updated')"
    />
  </div>
</template>
