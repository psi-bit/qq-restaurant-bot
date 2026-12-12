<script setup>
import { reactive, ref } from 'vue';
import { AnimatePresence, motion } from 'motion-v';
import { ArrowRight, AtSign, CalendarClock, CircleAlert, Construction } from '@lucide/vue';
import Button from '../components/ui/Button.vue';
import Input from '../components/ui/Input.vue';
import Label from '../components/ui/Label.vue';
import Alert from '../components/ui/Alert.vue';
import { api } from '../api';
import { validateForm } from '../validators';
import { useNotice } from '../useNotice';

const emit = defineEmits(['toast', 'goto']);
const form = reactive({ renewEmail: '2330940045@qq.com' });
const busy = ref(false);
const { message, kind, set } = useNotice();

async function submit() {
  const error = validateForm('renew', form);
  if (error) { set(error, 'error'); return; }
  busy.value = true;
  set('');
  const { status, data } = await api('/api/license/renew', {
    method: 'POST',
    body: { email: form.renewEmail.trim(), days: 30 },
  });
  busy.value = false;
  const text = `${data.message || (status === 0 ? '服务不可用' : '操作未完成')}（续费为预留功能，当前仅演示接口调用）`;
  set(text, 'error');
  emit('toast', { message: text, error: true });
}
</script>

<template>
  <form class="space-y-5" novalidate @submit.prevent="submit">
    <div class="mb-7">
      <span class="font-mono text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-accent">RENEW LICENSE</span>
      <h2 class="mt-2 font-display text-3xl font-bold leading-tight">续费许可</h2>
      <p class="mt-2 text-sm text-muted-foreground">为网页账号延长登录许可有效期</p>
    </div>

    <div class="space-y-1.5">
      <Label for="renew-email" class="flex items-center gap-1.5"><AtSign class="h-3.5 w-3.5" /> 账号 QQ 邮箱</Label>
      <Input id="renew-email" v-model="form.renewEmail" name="renewEmail" placeholder="123456789@qq.com" inputmode="email" spellcheck="false" />
    </div>

    <Alert variant="info">
      <template #icon><Construction class="mt-0.5 h-4 w-4 shrink-0" /></template>
      <p class="text-sm leading-relaxed">
        <span class="font-mono text-xs font-bold uppercase tracking-wider text-primary">预留接口</span>
        <span class="mt-1.5 block">续费流程尚未接入。<code class="font-mono text-xs">POST /api/license/renew</code> 已预留，后续补充支付与卡密核销逻辑。</span>
      </p>
    </Alert>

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
          <Alert variant="destructive">
            <template #icon><CircleAlert class="mt-0.5 h-4 w-4 shrink-0" /></template>
            {{ message }}
          </Alert>
        </motion.div>
      </AnimatePresence>
    </div>

    <Button type="submit" class="w-full" :loading="busy">
      提交续费申请 <ArrowRight class="h-4 w-4" />
    </Button>

    <p class="flex items-center justify-center gap-1.5 text-center text-sm text-muted-foreground">
      <CalendarClock class="h-3.5 w-3.5" />
      <button class="font-semibold text-foreground underline decoration-dashed underline-offset-4 hover:text-accent" type="button" @click="emit('goto', 'login')">返回登录</button>
    </p>
  </form>
</template>
