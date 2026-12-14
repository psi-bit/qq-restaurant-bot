<script setup>
import { reactive, ref } from 'vue';
import { AnimatePresence, motion } from 'motion-v';
import { ArrowRight, AtSign, Ticket, CalendarClock, CircleAlert, CircleCheck } from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Input from '../components/ui/Input.vue';
import Label from '../components/ui/Label.vue';
import Alert from '../components/ui/Alert.vue';
import { api } from '../api';
import { validateForm } from '../validators';
import { useNotice } from '../useNotice';

const emit = defineEmits(['toast', 'goto']);
const form = reactive({ renewEmail: '', renewCardKey: '' });
const busy = ref(false);
const { message, kind, set } = useNotice();

const noticeVariant = () => (kind.value === 'error' ? 'destructive' : kind.value === 'ok' ? 'success' : 'info');

async function submit() {
  const error = validateForm('renew', form);
  if (error) { set(error, 'error'); return; }
  busy.value = true;
  set('');
  const { status, data } = await api('/api/license/renew', {
    method: 'POST',
    body: {
      email: form.renewEmail.trim(),
      cardKey: form.renewCardKey.trim(),
    },
  });
  busy.value = false;

  if (status === 200 && data.ok) {
    set(data.message || '续费成功，现在可以登录了', 'ok');
    emit('toast', { message: data.message || '续费成功' });
    form.renewCardKey = '';
    return;
  }
  const text = data.message || (status === 0 ? '服务不可用' : '续费失败');
  set(text, 'error');
  emit('toast', { message: text, error: true });
}
</script>

<template>
  <form class="space-y-5" novalidate @submit.prevent="submit">
    <div class="mb-7">
      <span class="font-mono text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-accent">RENEW LICENSE</span>
      <h2 class="mt-2 text-3xl font-extrabold leading-tight">续费许可</h2>
      <p class="mt-2 text-sm text-muted-foreground">账号过期登不进去？在这里用注册卡密延长可登录时间</p>
    </div>

    <div class="space-y-1.5">
      <Label for="renew-email" class="flex items-center gap-1.5"><AtSign class="h-3.5 w-3.5" /> 账号</Label>
      <Input id="renew-email" v-model="form.renewEmail" name="renewEmail" placeholder="123456789@qq.com" autocomplete="username" inputmode="email" spellcheck="false" />
    </div>

    <div class="space-y-1.5">
      <Label for="renew-card" class="flex items-center gap-1.5"><Ticket class="h-3.5 w-3.5" /> 注册卡密</Label>
      <Input id="renew-card" v-model="form.renewCardKey" name="renewCardKey" placeholder="ABCD-EFGH-JKLM-NPQR" spellcheck="false" autocomplete="off" />
      <p class="font-mono text-[0.6875rem] text-muted-foreground">只能用注册卡密（账号卡）；额度卡请登录后在「设置 → 账号设置」里兑换</p>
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
            <template #icon>
              <CircleCheck v-if="kind === 'ok'" class="mt-0.5 h-4 w-4 shrink-0" />
              <CircleAlert v-else class="mt-0.5 h-4 w-4 shrink-0" />
            </template>
            {{ message }}
          </Alert>
        </motion.div>
      </AnimatePresence>
    </div>

    <Button type="submit" class="w-full" :loading="busy">
      确认续费 <ArrowRight class="h-4 w-4" />
    </Button>

    <p class="flex items-center justify-center gap-1.5 text-center text-sm text-muted-foreground">
      <CalendarClock class="h-3.5 w-3.5" />
      <button class="font-semibold text-foreground underline decoration-dashed underline-offset-4 hover:text-accent" type="button" @click="emit('goto', 'login')">返回登录</button>
    </p>
  </form>
</template>
