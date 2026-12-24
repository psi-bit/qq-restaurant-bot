<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { KeyRound, ShieldAlert, ShieldCheck, Ticket, Coins, CircleAlert, Check, CalendarClock } from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Input from '../components/ui/Input.vue';
import Label from '../components/ui/Label.vue';
import Alert from '../components/ui/Alert.vue';
import Modal from '../components/ui/Modal.vue';
import { api } from '../api';

const props = defineProps({
  account: { type: Object, default: () => ({}) },
  // 由父级 SettingsView 控制显示哪些区块：默认都显示
  showSecurity: { type: Boolean, default: true },
  showRenew: { type: Boolean, default: true },
});
const emit = defineEmits(['toast', 'account-updated']);

const CONFIRM_SECONDS = 10;

const info = ref({ email: '', skipEmailVerify: false, account: null });
const loading = ref(false);

/* ------------------------------ 修改密码 ------------------------------ */
const pwd = ref({ current: '', next: '', confirm: '' });
const pwdBusy = ref(false);
const pwdError = ref('');
const pwdDone = ref('');

/* ------------------------------ 免验证登录 ------------------------------ */
const verifyBusy = ref(false);
const confirmOpen = ref(false);
const confirmLeft = ref(CONFIRM_SECONDS);
let confirmTimer = null;

/* ------------------------------ 卡密续费 ------------------------------ */
const licenseCode = ref('');
const quotaCode = ref('');
const licenseBusy = ref(false);
const quotaBusy = ref(false);
const licenseError = ref('');
const quotaError = ref('');

const view = computed(() => info.value.account || props.account || {});
const skipVerify = computed(() => Boolean(info.value.skipEmailVerify));

function fmtDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const licenseText = computed(() => {
  if (view.value.unlimitedLicense) return '永久（管理员）';
  if (view.value.licensePermanent) return '永久有效';
  return fmtDate(view.value.licenseExpiresAt);
});

const quotaText = computed(() => {
  if (view.value.unlimitedQuota) return '不限额度';
  const total = view.value.gameAccountQuota ?? 0;
  const used = view.value.gameAccountUsed ?? 0;
  return `${total}（已用 ${used}）`;
});

async function load() {
  loading.value = true;
  const { status, data } = await api('/api/account/security', { auth: true });
  loading.value = false;
  if (status === 200 && data.ok) {
    info.value = { email: data.email, skipEmailVerify: data.skipEmailVerify, account: data.account };
  }
}

async function submitPassword() {
  pwdError.value = '';
  pwdDone.value = '';
  const { current, next, confirm } = pwd.value;
  if (!current) { pwdError.value = '请输入当前密码'; return; }
  if (!next) { pwdError.value = '请输入新密码'; return; }
  if (next !== confirm) { pwdError.value = '两次输入的新密码不一致'; return; }
  if (next === current) { pwdError.value = '新密码不能与原密码相同'; return; }

  pwdBusy.value = true;
  const { status, data } = await api('/api/account/password', {
    method: 'POST',
    auth: true,
    body: { currentPassword: current, newPassword: next },
  });
  pwdBusy.value = false;

  if (status === 200 && data.ok) {
    pwdDone.value = data.message || '密码已修改';
    pwd.value = { current: '', next: '', confirm: '' };
    emit('toast', { message: pwdDone.value });
    return;
  }
  pwdError.value = data.message || '修改失败';
  emit('toast', { message: pwdError.value, error: true });
}

/* 关闭免验证：直接生效，不需要二次确认 */
async function applyVerifyMode(enabled) {
  verifyBusy.value = true;
  const { status, data } = await api('/api/account/verify-mode', {
    method: 'POST',
    auth: true,
    body: { skipEmailVerify: enabled },
  });
  verifyBusy.value = false;
  if (status === 200 && data.ok) {
    info.value = { ...info.value, skipEmailVerify: data.skipEmailVerify, account: data.account };
    emit('toast', { message: data.message });
    emit('account-updated');
    return;
  }
  emit('toast', { message: data.message || '设置失败', error: true });
}

function onToggleVerify() {
  if (verifyBusy.value) return;
  if (skipVerify.value) {
    applyVerifyMode(false);
    return;
  }
  // 开启是高风险操作：必须弹窗确认，且确定按钮 10 秒后才能按
  confirmLeft.value = CONFIRM_SECONDS;
  confirmOpen.value = true;
  clearInterval(confirmTimer);
  confirmTimer = setInterval(() => {
    confirmLeft.value -= 1;
    if (confirmLeft.value <= 0) {
      confirmLeft.value = 0;
      clearInterval(confirmTimer);
      confirmTimer = null;
    }
  }, 1000);
}

function closeConfirm() {
  clearInterval(confirmTimer);
  confirmTimer = null;
  confirmOpen.value = false;
}

function confirmEnable() {
  if (confirmLeft.value > 0) return;
  closeConfirm();
  applyVerifyMode(true);
}

async function redeem(kind) {
  const code = (kind === 'account' ? licenseCode.value : quotaCode.value).trim();
  const setError = (text) => { if (kind === 'account') licenseError.value = text; else quotaError.value = text; };
  setError('');
  if (!code) { setError('请输入卡密'); return; }

  if (kind === 'account') licenseBusy.value = true; else quotaBusy.value = true;
  const { status, data } = await api('/api/account/redeem', {
    method: 'POST',
    auth: true,
    body: { kind, code },
  });
  if (kind === 'account') licenseBusy.value = false; else quotaBusy.value = false;

  if (status === 200 && data.ok) {
    if (kind === 'account') licenseCode.value = ''; else quotaCode.value = '';
    if (data.account) info.value = { ...info.value, account: data.account };
    emit('toast', { message: data.message || '兑换成功' });
    emit('account-updated');
    return;
  }
  setError(data.message || '兑换失败');
  emit('toast', { message: data.message || '兑换失败', error: true });
}

onMounted(load);
onUnmounted(() => { clearInterval(confirmTimer); confirmTimer = null; });
</script>

<template>
  <div class="flex min-w-0 flex-col gap-3">
    <!-- 上方卡片：密码与免验证登录 -->
    <section v-if="showSecurity" class="surface overflow-hidden">
      <header class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-3">
        <span class="flex items-center gap-1.5 text-xs font-semibold">
          <KeyRound class="h-3.5 w-3.5" :stroke-width="1.8" /> 登录安全
        </span>
        <span class="font-mono text-[0.5625rem] text-muted-foreground">{{ info.email || view.email || '—' }}</span>
      </header>

      <div class="grid gap-4 p-4 lg:grid-cols-2">
        <!-- 改密码 -->
        <div class="min-w-0">
          <p class="text-xs font-semibold">修改密码</p>
          <p class="mt-0.5 text-[0.5625rem] leading-relaxed text-muted-foreground">
            新密码不能与原密码相同，也不能过于简单（8-32 位，至少两种字符类型，不能是 123456 这类弱口令）。改密后其他设备会被踢下线。
          </p>

          <div class="mt-3 space-y-2.5">
            <div>
              <Label for="sec-current">当前密码</Label>
              <Input id="sec-current" v-model="pwd.current" type="password" autocomplete="current-password" placeholder="当前登录密码" class="mt-1" />
            </div>
            <div>
              <Label for="sec-next">新密码</Label>
              <Input id="sec-next" v-model="pwd.next" type="password" autocomplete="new-password" placeholder="8-32 位，字母 + 数字/符号" class="mt-1" />
            </div>
            <div>
              <Label for="sec-confirm">确认新密码</Label>
              <Input id="sec-confirm" v-model="pwd.confirm" type="password" autocomplete="new-password" placeholder="再输一遍新密码" class="mt-1" />
            </div>
          </div>

          <p v-if="pwdError" class="mt-2 font-mono text-[0.6875rem] text-destructive">{{ pwdError }}</p>
          <p v-else-if="pwdDone" class="mt-2 font-mono text-[0.6875rem] text-success">{{ pwdDone }}</p>

          <Button class="mt-3" size="sm" :loading="pwdBusy" @click="submitPassword">
            <Check class="h-3.5 w-3.5" /> 保存新密码
          </Button>
        </div>

        <!-- 免验证登录 -->
        <div class="min-w-0 border-t border-border pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
          <div class="flex items-start gap-3">
            <div class="min-w-0 flex-1">
              <p class="text-xs font-semibold">免验证登录</p>
              <p class="mt-0.5 text-[0.5625rem] leading-relaxed text-muted-foreground">
                开启后下次登录不再需要邮箱验证码，只要账号和密码就能进管理台。
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="skipVerify"
              aria-label="免验证登录"
              :disabled="verifyBusy || loading"
              class="relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors duration-200 disabled:opacity-50"
              :class="skipVerify ? 'border-lime-500 bg-lime-400' : 'border-border bg-muted'"
              @click="onToggleVerify"
            >
              <span
                class="absolute top-[0.125rem] h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-all duration-200 ease-out"
                :style="{ left: skipVerify ? '1.125rem' : '0.125rem' }"
              />
            </button>
          </div>

          <Alert :variant="skipVerify ? 'destructive' : 'info'" class="mt-3">
            <template #icon>
              <ShieldAlert v-if="skipVerify" class="mt-0.5 h-4 w-4 shrink-0" />
              <ShieldCheck v-else class="mt-0.5 h-4 w-4 shrink-0" />
            </template>
            <p class="text-sm leading-relaxed">
              <template v-if="skipVerify">
                已开启：登录只校验账号密码。密码一旦泄露，别人不需要你的邮箱就能登录。
              </template>
              <template v-else>
                未开启：登录需要邮箱验证码，密码泄露也进不来。
              </template>
            </p>
          </Alert>
        </div>
      </div>
    </section>

    <!-- 下方卡片：卡密续费 -->
    <section v-if="showRenew" class="surface overflow-hidden">
      <header class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-3">
        <span class="flex items-center gap-1.5 text-xs font-semibold">
          <Ticket class="h-3.5 w-3.5" :stroke-width="1.8" /> 续费与额度
        </span>
        <span class="font-mono text-[0.5625rem] text-muted-foreground">
          可登录至 {{ licenseText }} · 额度 {{ quotaText }}
        </span>
      </header>

      <div class="grid gap-4 p-4 lg:grid-cols-2">
        <div class="min-w-0">
          <p class="text-xs font-semibold">注册卡密（延长可登录时间）</p>
          <p class="mt-0.5 text-[0.5625rem] leading-relaxed text-muted-foreground">
            时长从当前到期时间往后累加；已过期则从现在起算。永久卡直接变成永久有效。
          </p>
          <div class="mt-3">
            <Label for="sec-license">注册卡密</Label>
            <Input id="sec-license" v-model="licenseCode" placeholder="ABCD-EFGH-JKLM-NPQR" spellcheck="false" class="mt-1" @keyup.enter="redeem('account')" />
          </div>
          <p v-if="licenseError" class="mt-2 font-mono text-[0.6875rem] text-destructive">{{ licenseError }}</p>
          <Button class="mt-3" size="sm" :loading="licenseBusy" @click="redeem('account')">
            <CalendarClock class="h-3.5 w-3.5" /> 续费登录时间
          </Button>
        </div>

        <div class="min-w-0 border-t border-border pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
          <p class="text-xs font-semibold">额度卡密（增加可用游戏账号数）</p>
          <p class="mt-0.5 text-[0.5625rem] leading-relaxed text-muted-foreground">
            额度按批次记录，各自有到期时间；到期只扣这部分额度，不影响账号可登录时间。
          </p>
          <div class="mt-3">
            <Label for="sec-quota">额度卡密</Label>
            <Input id="sec-quota" v-model="quotaCode" placeholder="ABCD-EFGH-JKLM-NPQR" spellcheck="false" class="mt-1" @keyup.enter="redeem('quota')" />
          </div>
          <p v-if="quotaError" class="mt-2 font-mono text-[0.6875rem] text-destructive">{{ quotaError }}</p>
          <Button class="mt-3" size="sm" :loading="quotaBusy" @click="redeem('quota')">
            <Coins class="h-3.5 w-3.5" /> 兑换额度
          </Button>
        </div>
      </div>
    </section>

    <!-- 开启免验证登录的二次确认：确定按钮 10 秒后才能按 -->
    <Modal
      :open="confirmOpen"
      title="开启免验证登录"
      subtitle="这是一次高风险操作"
      @close="closeConfirm"
    >
      <Alert variant="destructive">
        <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
        <p class="text-sm leading-relaxed">您确定要这么做么？这可能会导致您的账号被盗</p>
      </Alert>
      <p class="mt-3 text-sm leading-relaxed text-muted-foreground">
        开启后，登录只需要账号和密码，不再校验邮箱验证码。密码一旦泄露，任何人都能直接进入你的管理台并读取名下的游戏令牌。
      </p>

      <template #footer>
        <Button variant="ghost" size="sm" @click="closeConfirm">取消</Button>
        <Button size="sm" :disabled="confirmLeft > 0" @click="confirmEnable">
          {{ confirmLeft > 0 ? `确定（${confirmLeft}s）` : '确定开启' }}
        </Button>
      </template>
    </Modal>
  </div>
</template>
