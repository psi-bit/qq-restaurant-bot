<script setup>
import { reactive, ref } from 'vue';
import { AnimatePresence, motion } from 'motion-v';
import { ArrowRight, AtSign, KeyRound, ScanLine, RefreshCw, CircleAlert } from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Input from '../components/ui/Input.vue';
import Label from '../components/ui/Label.vue';
import Alert from '../components/ui/Alert.vue';
import Tooltip from '../components/ui/Tooltip.vue';
import { api } from '../api';
import { validateForm } from '../validators';
import { useCaptcha } from '../useCaptcha';
import { useNotice } from '../useNotice';

const emit = defineEmits(['login', 'toast', 'goto']);
const form = reactive({ email: '2330940045@qq.com', password: 'admin', captcha: '' });
const busy = ref(false);
const { challenge, emailSent, maskedEmail, loading: captchaLoading, error: captchaError, resendLeft, refresh } = useCaptcha(() => form.email);
const { message, kind, set, startLockCountdown } = useNotice();

const noticeVariant = () => (kind.value === 'error' ? 'destructive' : kind.value === 'ok' ? 'success' : 'info');

async function submit() {
  const error = validateForm('login', form);
  if (error) { set(error, 'error'); return; }
  busy.value = true;
  set('');
  const { status, data } = await api('/api/auth/login', {
    method: 'POST',
    body: {
      email: form.email.trim(),
      password: form.password,
      captchaId: challenge.value.id,
      captcha: form.captcha.trim(),
    },
  });
  busy.value = false;

  if (data.locked && typeof data.retryAfterSeconds === 'number') {
    startLockCountdown(data.retryAfterSeconds);
    return;
  }
  // 登录失败不再自动重发：验证码 5 分钟内一直有效，只有主动重发才作废旧码
  if (data.ok) {
    emit('login', { token: data.token, account: data.account });
    return;
  }
  form.captcha = '';
  const text = data.message || (status === 0 ? '服务不可用' : '登录失败');
  set(text, 'error');
  emit('toast', { message: text, error: true });
}
</script>

<template>
  <form class="space-y-5" novalidate @submit.prevent="submit">
    <div class="mb-7">
      <span class="font-mono text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-accent">WELCOME BACK</span>
      <h2 class="mt-2 font-display text-3xl font-bold leading-tight">欢迎回来</h2>
      <p class="mt-2 text-sm text-muted-foreground">输入账号、密码和验证码以继续</p>
    </div>

    <div class="space-y-1.5">
      <Label for="login-email" class="flex items-center gap-1.5"><AtSign class="h-3.5 w-3.5" /> QQ 邮箱</Label>
      <Input id="login-email" v-model="form.email" name="email" placeholder="123456789@qq.com" autocomplete="username" inputmode="email" spellcheck="false" />
    </div>

    <div class="space-y-1.5">
      <Label for="login-password" class="flex items-center gap-1.5"><KeyRound class="h-3.5 w-3.5" /> 密码</Label>
      <Input id="login-password" v-model="form.password" name="password" type="password" placeholder="请输入密码" autocomplete="current-password" />
    </div>

    <div class="space-y-1.5">
      <Label for="login-captcha" class="flex items-center gap-1.5"><ScanLine class="h-3.5 w-3.5" /> 验证码</Label>
      <div class="flex items-end gap-4">
        <Input id="login-captcha" v-model="form.captcha" name="captcha" class="min-w-0 flex-1" placeholder="4 位字符" maxlength="4" autocomplete="off" spellcheck="false" />
        <Tooltip>
          <button
            type="button"
            class="mb-px flex h-[46px] min-w-[124px] shrink-0 items-center justify-center gap-2 border border-dashed border-muted-foreground bg-butter px-3 font-mono text-base font-bold tracking-[0.08em] transition-transform duration-200 ease-out-quart hover:rotate-0 -rotate-1 disabled:opacity-60"
            :disabled="captchaLoading || resendLeft > 0"
            @click="refresh"
          >
            <span v-if="resendLeft > 0" class="text-xs">{{ resendLeft }}s 后可重发</span>
            <span v-else-if="emailSent" class="text-xs">已发送</span>
            <span v-else-if="captchaLoading" class="text-xs">发送中</span>
            <span v-else-if="challenge.id" class="tracking-[0.14em]">{{ challenge.code }}</span>
            <span v-else class="text-xs">获取</span>
            <RefreshCw class="h-3.5 w-3.5" :stroke-width="2.2" />
          </button>
          <template #content>{{ resendLeft > 0 ? `请 ${resendLeft} 秒后再重发` : (emailSent ? '验证码已发送，点击重发' : '点击获取验证码') }}</template>
        </Tooltip>
      </div>
      <p v-if="emailSent" class="font-mono text-[0.6875rem] text-success">验证码已发送至 {{ maskedEmail }}，请查收（含垃圾箱）</p>
      <p v-if="captchaError" class="font-mono text-[0.6875rem] text-destructive">{{ captchaError }}</p>
      <p v-else-if="challenge.demo" class="font-mono text-[0.6875rem] text-muted-foreground">演示模式 · 验证码直接显示（未配置邮件）</p>
      <p v-else-if="!emailSent" class="font-mono text-[0.6875rem] text-muted-foreground">登录需要验证码，请先点击右侧「获取」</p>
      <p class="font-mono text-[0.6875rem] text-muted-foreground">验证码 5 分钟内有效，重发需等待 60 秒；输错不会作废</p>
    </div>

    <div class="min-h-[44px]">
      <AnimatePresence mode="wait">
        <motion.div
          v-if="message"
          key="notice"
          :initial="{ opacity: 0, y: 6 }"
          :animate="{ opacity: 1, y: 0 }"
          :exit="{ opacity: 0, y: -6 }"
          :transition="{ duration: 0.22, ease: [0.165, 0.84, 0.44, 1] }"
        >
          <Alert :variant="noticeVariant()">
            <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
            {{ message }}
          </Alert>
        </motion.div>
      </AnimatePresence>
    </div>

    <Button type="submit" variant="accent" class="w-full" :loading="busy">
      登录管理台 <ArrowRight class="h-4 w-4" />
    </Button>

    <p class="text-center text-sm text-muted-foreground">
      还没有账号？<button class="font-semibold text-foreground underline decoration-dashed underline-offset-4 transition-colors hover:text-accent" type="button" @click="emit('goto', 'register')">注册账号</button>
      <span class="mx-2 text-border">·</span>
      <button class="font-semibold text-foreground underline decoration-dashed underline-offset-4 transition-colors hover:text-accent" type="button" @click="emit('goto', 'renew')">续费许可</button>
    </p>
  </form>
</template>
