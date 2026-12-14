'use strict';

// QQ 邮箱：5-11 位数字，首位不能为 0
const QQ_EMAIL_RE = /^[1-9]\d{4,10}@qq\.com$/i;

// 允许的字符：字母、数字，以及常用符号 . * , ' ! @ # $ % & + - _ ?
const PASSWORD_ALLOWED_RE = /^[A-Za-z0-9.*,'!@#$%&+_\-?]+$/;

const WEAK_PASSWORDS = new Set([
  '123456', '1234567', '12345678', '123456789', '1234567890',
  '654321', '7654321', '87654321', '111111', '222222', '333333',
  'aaaaaa', 'abc123', 'abcd1234', 'password', 'password123',
  'qwerty', 'qwerty123', 'asdfgh', 'zxcvbn', 'admin123',
  'iloveyou', '5201314', '888888', '666666', '000000',
]);

const runLength = (text, step) => {
  let best = 1;
  let current = 1;
  for (let i = 1; i < text.length; i += 1) {
    if (text.charCodeAt(i) - text.charCodeAt(i - 1) === step) {
      current += 1;
      if (current > best) best = current;
    } else {
      current = 1;
    }
  }
  return best;
};

const hasRepeat = (text, min = 5) => {
  let current = 1;
  for (let i = 1; i < text.length; i += 1) {
    current = text[i] === text[i - 1] ? current + 1 : 1;
    if (current >= min) return true;
  }
  return false;
};

function validateEmail(value) {
  const email = String(value || '').trim();
  if (!email) return { ok: false, message: '请输入 QQ 邮箱' };
  if (!QQ_EMAIL_RE.test(email)) {
    return { ok: false, message: '账号只能是 QQ 邮箱，例如 123456789@qq.com' };
  }
  return { ok: true, value: email.toLowerCase() };
}

function validatePassword(value, email = '') {
  const password = String(value || '');
  if (!password) return { ok: false, message: '请输入密码' };
  // 弱口令优先拦：123456 这类即使长度不够，也应该直接告诉用户「过于简单」
  if (WEAK_PASSWORDS.has(password.toLowerCase())) {
    return { ok: false, message: '密码过于简单，请换一个' };
  }
  if (password.length < 8 || password.length > 32) {
    return { ok: false, message: '密码长度需为 8-32 位' };
  }
  if (!PASSWORD_ALLOWED_RE.test(password)) {
    return {
      ok: false,
      message: '密码只能包含字母、数字和常用符号 . * , \' ! @ # $ % & + - _ ?',
    };
  }

  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;
  if (classes < 2) {
    return { ok: false, message: '密码需至少包含两种字符类型（大写/小写/数字/符号）' };
  }

  const lower = password.toLowerCase();
  if (WEAK_PASSWORDS.has(lower)) {
    return { ok: false, message: '密码过于简单，请换一个' };
  }
  if (runLength(password, 1) >= 5 || runLength(password, -1) >= 5) {
    return { ok: false, message: '密码包含连续数字或连续字母，请换一个' };
  }
  if (/^(\d)\1+$/.test(password) || hasRepeat(password)) {
    return { ok: false, message: '密码包含大量重复字符，请换一个' };
  }
  if (/(qwerty|asdfgh|zxcvbn|password|abcdef)/i.test(lower)) {
    return { ok: false, message: '密码包含常见弱口令片段，请换一个' };
  }

  const local = String(email).split('@')[0];
  if (local && local.length >= 5 && lower.includes(local.toLowerCase())) {
    return { ok: false, message: '密码不能包含邮箱账号数字' };
  }

  return { ok: true, value: password };
}

function validateCardKey(value) {
  const key = String(value || '').trim();
  if (!key) return { ok: false, message: '请输入注册卡密' };
  if (key.length < 6 || key.length > 64) {
    return { ok: false, message: '卡密格式看起来不正确（6-64 位）' };
  }
  return { ok: true, value: key };
}

function validateCaptcha(value) {
  const code = String(value || '').trim();
  if (!code) return { ok: false, message: '请输入验证码' };
  if (code.length > 12) return { ok: false, message: '验证码格式不正确' };
  return { ok: true, value: code };
}

module.exports = { validateEmail, validatePassword, validateCardKey, validateCaptcha };
