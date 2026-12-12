import { ref, onUnmounted } from 'vue';

export function useNotice() {
  const message = ref('');
  const kind = ref('');
  let timer = null;

  function set(text = '', type = '') {
    message.value = text;
    kind.value = type;
  }

  function startLockCountdown(seconds) {
    if (timer) clearInterval(timer);
    let left = Math.max(1, Math.floor(seconds));
    const render = () => {
      set(`账号已锁定，请在 ${Math.ceil(left / 60)} 分钟 ${left % 60} 秒后重试`, 'error');
    };
    render();
    timer = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(timer);
        timer = null;
        set('锁定已解除，请重新登录');
        return;
      }
      render();
    }, 1000);
  }

  onUnmounted(() => {
    if (timer) clearInterval(timer);
  });

  return { message, kind, set, startLockCountdown };
}
