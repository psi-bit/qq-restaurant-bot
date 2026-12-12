import { ref, onUnmounted } from 'vue';
import { api } from './api';

export function useCaptcha(getEmail = () => '') {
  const challenge = ref({ id: '', code: '----' });
  const emailSent = ref(false);
  const maskedEmail = ref('');
  const loading = ref(false);
  const error = ref('');
  // 重发冷却剩余秒数；验证码本身 5 分钟内有效，输错不会作废
  const resendLeft = ref(0);
  let timer = null;

  function startCooldown(seconds) {
    resendLeft.value = Math.max(0, Math.ceil(Number(seconds) || 0));
    if (timer) clearInterval(timer);
    timer = null;
    if (resendLeft.value <= 0) return;
    timer = setInterval(() => {
      resendLeft.value -= 1;
      if (resendLeft.value <= 0) {
        resendLeft.value = 0;
        clearInterval(timer);
        timer = null;
      }
    }, 1000);
  }

  onUnmounted(() => {
    if (timer) clearInterval(timer);
    timer = null;
  });

  async function refresh() {
    if (loading.value || resendLeft.value > 0) return;
    loading.value = true;
    error.value = '';
    const email = getEmail();
    const query = email ? `?email=${encodeURIComponent(email)}` : '';
    const { status, data } = await api(`/api/auth/captcha${query}`);
    loading.value = false;

    // 冷却未到：保留当前验证码，只提示倒计时，绝不把 challenge 清成 ERR
    if (status === 429 && data.retryAfterSeconds) {
      startCooldown(data.retryAfterSeconds);
      error.value = data.message || '请稍后再重发';
      return;
    }

    if (status !== 200 || !data.id) {
      challenge.value = { id: '', code: 'ERR' };
      error.value = data.message || '验证码获取失败';
      emailSent.value = false;
      return;
    }

    challenge.value = data;
    if (data.delivered) {
      emailSent.value = true;
      maskedEmail.value = data.maskedEmail || '';
    } else {
      emailSent.value = false;
    }
    startCooldown(data.resendSeconds);
  }

  return { challenge, emailSent, maskedEmail, loading, error, resendLeft, refresh };
}
