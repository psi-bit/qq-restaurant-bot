const QQ_EMAIL = /^[1-9]\d{4,10}@qq\.com$/i;
const PASSWORD_ALLOWED = /^[A-Za-z0-9.*,'!@#$%&+_\-?]+$/;
const WEAK = new Set([
  '123456', '1234567', '12345678', '123456789', '654321',
  '111111', 'aaaaaa', 'abc123', 'password', 'qwerty',
  'admin123', '5201314', '888888', '666666',
]);

function checkEmail(value) {
  if (!value.trim()) return '请输入 QQ 邮箱';
  if (!QQ_EMAIL.test(value.trim())) return '账号只能是 QQ 邮箱，例如 123456789@qq.com';
  return '';
}

function checkPassword(value, email = '', forLogin = false) {
  // 登录页允许密码留空：免密账号直接登录，其他账号由服务端返回「请输入密码」
  if (forLogin) return '';
  if (!value) return '请输入密码';
  if (value.length < 8 || value.length > 32) return '密码长度需为 8-32 位';
  if (!PASSWORD_ALLOWED.test(value)) return "密码只能包含字母、数字和常用符号 . * , ' ! @ # $ % & + - _ ?";

  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
  if (kinds < 2) return '密码需至少包含两种字符类型';
  if (WEAK.has(value.toLowerCase())) return '密码过于简单，请换一个';

  const run = (step) => {
    let best = 1;
    let current = 1;
    for (let i = 1; i < value.length; i += 1) {
      current = value.charCodeAt(i) - value.charCodeAt(i - 1) === step ? current + 1 : 1;
      best = Math.max(best, current);
    }
    return best;
  };
  if (run(1) >= 5 || run(-1) >= 5) return '密码包含连续数字或连续字母，请换一个';

  const local = String(email).split('@')[0];
  if (local.length >= 5 && value.toLowerCase().includes(local.toLowerCase())) {
    return '密码不能包含邮箱账号数字';
  }
  return '';
}

export function validateForm(view, values) {
  if (view === 'renew') {
    if (!QQ_EMAIL.test(values.renewEmail.trim())) return '请输入正确的 QQ 邮箱';
    if (!values.renewCardKey || values.renewCardKey.trim().length < 6) {
      return '请输入注册卡密（16 位，如 ABCD-EFGH-JKLM-NPQR）';
    }
    return '';
  }
  const emailError = checkEmail(values.email);
  if (emailError) return emailError;
  const passwordError = checkPassword(values.password, values.email, view === 'login');
  if (passwordError) return passwordError;
  if (view === 'register' && (!values.cardKey.trim() || values.cardKey.trim().length < 6)) {
    return '请输入注册卡密（16 位，如 ABCD-EFGH-JKLM-NPQR）';
  }
  // 登录页允许留空：是否需要验证码由服务端按账号设置判断，前端不能替它决定，
  // 否则「验证码框消失」本身就等于对外宣告这个账号没开二次验证。
  if (view === 'register' && !values.captcha.trim()) return '请输入验证码';
  return '';
}

export { QQ_EMAIL };
