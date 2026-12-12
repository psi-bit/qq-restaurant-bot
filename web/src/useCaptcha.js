import { ref } from 'vue';
import { api } from './api';

export function useCaptcha(getEmail = () => '') {
  const challenge = ref({ id: '', code: '----' });
  const emailSent = ref(false);
  const maskedEmail = ref('');
  const loading = ref(false);
  const error = ref('');

  async function refresh() {
    loading.value = true;
    error.value = '';
    const email = getEmail();
    const query = email ? `?email=${encodeURIComponent(email)}` : '';
    const { status, data } = await api(`/api/auth/captcha${query}`);
    loading.value = false;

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
  }

  return { challenge, emailSent, maskedEmail, loading, error, refresh };
}
