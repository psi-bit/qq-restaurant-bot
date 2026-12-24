'use strict';

const crypto = require('node:crypto');
const store = require('./store');
const security = require('./security');
const mailer = require('./mailer');
const notify = require('./notify');
const cardkeys = require('./cardkeys');
const { validateEmail, validatePassword, validateCardKey } = require('./validators');
const manager = require('./game/manager');
const { gourmetName, isGourmet } = require('./game/gourmet');
const gameConfig = require('./game/config');
const gameStore = require('./game/store');
const gameProvider = require('./game/provider');
const automation = require('./game/automation');
const gameVersion = require('./game/version');
const activityLib = require('./game/activity');

const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
const CAPTCHA_TTL = 5 * 60 * 1000;
const CAPTCHA_RESEND_MS = 60 * 1000;
const CAPTCHA_MAX_ATTEMPTS = 5;
const MAX_FAILED = 5;
const LOCK_MS = 5 * 60 * 1000;

const captchas = new Map();
// 上次「成功签发」时间：输错验证码不重置，只有真正重发才开始 60 秒冷却
const captchaResendAt = new Map();

// 虚拟账号：不存在的账号也做等价密码计算，抹平响应时间差异，防止账号枚举
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
const DUMMY_HASH = crypto.scryptSync('not-a-real-password', DUMMY_SALT, 64).toString('hex');

function json(status, body) {
  return { status, body };
}

function bearer(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

function sessionAccount(req) {
  const decoded = security.readToken(bearer(req));
  if (!decoded) return null;
  const session = security.getSession(decoded.sid);
  if (!session || session.sub !== decoded.sub) return null;
  return store.findById(decoded.sub) || null;
}

/** App 接入令牌的会话信息：只认网页登录态，且会话必须仍然有效 */
function appSessionGuard(req) {
  const decoded = security.readToken(bearer(req));
  if (!decoded) return null;
  const session = security.getSession(decoded.sid);
  if (!session || session.sub !== decoded.sub) return null;
  const account = store.findById(decoded.sub);
  if (!account) return null;
  return { sid: decoded.sid, session, account };
}

/** 客户端取令牌的完整地址：按请求自身的协议与 Host 拼，局域网也能直接填进 App */
function appEndpoint(req) {
  const scheme = req.socket?.encrypted ? 'https' : 'http';
  const host = req.headers.host || `localhost:${process.env.PORT || 3010}`;
  return `${scheme}://${host}/api/app/token`;
}

function adminGuard(req, label = '卡密') {
  const account = sessionAccount(req);
  if (!account) {
    return { error: json(401, { ok: false, message: '登录状态已失效，请重新登录' }) };
  }
  const usable = accountUsable(account);
  if (!usable.ok) {
    return { error: json(usable.status, { ok: false, message: usable.message }) };
  }
  if (account.role !== 'admin') {
    return { error: json(403, { ok: false, message: `只有管理员可以管理${label}` }) };
  }
  return { account };
}

// 仅要求已登录且账号可用（不校验身份），用于「任何用户可看」的页面
function userGuard(req) {
  const account = sessionAccount(req);
  if (!account) {
    return { error: json(401, { ok: false, message: '登录状态已失效，请重新登录' }) };
  }
  const usable = accountUsable(account);
  if (!usable.ok) {
    return { error: json(usable.status, { ok: false, message: usable.message }) };
  }
  return { account };
}

/** 当前网页账号能看到的游戏账号：管理员全量，其他人只看归属自己的 */
function gameScope(account) {
  const list = gameStore.all();
  if (!account || account.role === 'admin') return list;
  return list.filter((item) => item.ownerId && item.ownerId === account.id);
}

/** 作用域内「当前查看」的游戏账号：优先用切换过的，其次在线，最后第一个 */
function pickScopedRecord(account) {
  const scope = gameScope(account);
  if (!scope.length) return null;
  if (account && account.activeGameAccountId) {
    const hit = scope.find((item) => item.id === account.activeGameAccountId);
    if (hit) return hit;
  }
  return scope.find((item) => item.status === 'online' && item.running)
    || scope.find((item) => item.status === 'online')
    || scope[0];
}

/** 游戏操作统一守卫：已登录 + 名下至少有一个游戏账号 */
function gameGuard(req) {
  const guard = userGuard(req);
  if (guard.error) return guard;
  const scope = gameScope(guard.account);
  const record = pickScopedRecord(guard.account);
  if (!record) {
    return { error: json(403, { ok: false, message: '你名下还没有游戏账号，请先在「账号」页添加' }) };
  }
  return { account: guard.account, record, scope };
}

/** 冷却键：配了邮箱按邮箱，演示模式按 IP */
function captchaKey(email, ip) {
  return email ? `mail:${email.toLowerCase()}` : `ip:${ip}`;
}

function resendWaitMs(key) {
  const last = captchaResendAt.get(key) || 0;
  return Math.max(0, last + CAPTCHA_RESEND_MS - Date.now());
}

/** 只生成候选码，不入库；邮件发送成功后才 activateCaptcha 生效 */
function makeCaptchaChallenge() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i += 1) code += alphabet[crypto.randomInt(alphabet.length)];
  return { id: crypto.randomUUID(), code };
}

/**
 * 重发：这是唯一会销毁上一个验证码有效期的地方。
 * 顺手清掉所有过期码与新码同邮箱（演示模式下同为空邮箱）的旧码。
 */
function activateCaptcha(email, challenge) {
  const normalized = String(email || '').toLowerCase();
  const now = Date.now();
  for (const [key, value] of captchas) {
    if (value.exp < now || value.email === normalized) captchas.delete(key);
  }
  for (const [key, at] of captchaResendAt) {
    if (at + CAPTCHA_RESEND_MS < now) captchaResendAt.delete(key);
  }
  captchas.set(challenge.id, {
    code: challenge.code,
    email: normalized,
    exp: now + CAPTCHA_TTL,
    attempts: 0,
  });
}

/** 校验不销毁验证码：错误可重试，只有重发或 5 分钟到期才失效；输错 5 次锁死防爆破 */
function checkCaptcha(id, value, email = '') {
  const key = String(id || '');
  const entry = captchas.get(key);
  if (!entry) return { ok: false, message: '验证码已失效，请重新获取' };
  if (entry.exp < Date.now()) {
    captchas.delete(key);
    return { ok: false, message: '验证码已过期，请重新获取' };
  }
  if (entry.email && entry.email !== String(email || '').toLowerCase()) {
    return { ok: false, message: '验证码与邮箱不匹配，请重新获取' };
  }
  if (String(value || '').trim().toUpperCase() !== entry.code) {
    entry.attempts = (entry.attempts || 0) + 1;
    if (entry.attempts >= CAPTCHA_MAX_ATTEMPTS) {
      captchas.delete(key);
      return { ok: false, message: '验证码错误次数过多，请重新获取' };
    }
    return { ok: false, message: '验证码不正确' };
  }
  return { ok: true };
}

// 剩余时长的中文短描述，用于封禁提示
function formatRemainShort(ms) {
  if (ms == null) return '永久';
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  // 预留 1 分钟容差：1 天封禁在提交后剩余略少于 24 小时，仍应显示「1 天」
  const dayCutoff = day - minute;
  if (ms <= minute) return '不到 1 分钟';
  if (ms < hour) return `${Math.ceil(ms / minute)} 分钟`;
  if (ms < dayCutoff) return `${Math.ceil(ms / hour)} 小时`;
  return `${Math.ceil(ms / day)} 天`;
}

function accountUsable(account) {
  if (!account) return { ok: false, status: 401, message: '账号或密码错误' };
  // 封禁：带到期时间的封禁，到期后自动失效，不再拦截
  if (store.isBannedNow(account)) {
    const remain = store.banRemainingMs(account);
    return {
      ok: false,
      status: 403,
      message: `账号已被封禁，${formatRemainShort(remain)}后自动解封`,
    };
  }
  if (account.status && account.status !== 'active' && account.status !== 'banned') {
    return { ok: false, status: 403, message: '账号已被禁用，请联系管理员' };
  }
  // 管理员默认无限时长；永久卡账号也不受有效期限制
  if (account.role === 'admin' || account.licensePermanent) return { ok: true };
  if (account.licenseExpiresAt && new Date(account.licenseExpiresAt).getTime() < Date.now()) {
    return { ok: false, status: 403, code: 'expired', message: '账号许可已过期，请先续费再登录' };
  }
  return { ok: true };
}

async function captcha(req, body, query) {
  const ip = security.clientIp(req);
  if (!security.rateLimit('captcha', ip, 20, 60 * 1000)) {
    return json(429, { ok: false, message: '操作过于频繁，请稍后再试' });
  }

  const rawEmail = String((query && query.get('email')) || body.email || '');
  const emailResult = validateEmail(rawEmail);
  const email = emailResult.ok ? emailResult.value : '';
  const key = captchaKey(email, ip);

  // 60 秒重发冷却：输错验证码不会重置，也不会作废旧码
  const wait = resendWaitMs(key);
  if (wait > 0) {
    const seconds = Math.ceil(wait / 1000);
    return json(429, {
      ok: false,
      message: `验证码已发送，请 ${seconds} 秒后再重发`,
      retryAfterSeconds: seconds,
      resendSeconds: CAPTCHA_RESEND_MS / 1000,
    });
  }

  const mail = mailer.loadConfig();
  if (mail) {
    // 配了 SMTP 但缺依赖：明确报错，绝不退化成把验证码明文回给浏览器
    if (!mailer.isAvailable()) {
      return json(502, { ok: false, message: '邮件服务缺少 nodemailer 依赖，请在项目根目录执行 npm ci 后重启' });
    }
    if (!email) {
      return json(400, { ok: false, message: '请先输入 QQ 邮箱，再获取验证码' });
    }
  }

  const challenge = makeCaptchaChallenge();
  if (mail) {
    const result = await mailer.sendCaptcha(email, challenge.code);
    if (!result.sent) {
      // 发送失败：不激活新码、不销毁旧码、不启动冷却，允许立刻重试
      console.error('[mail] 验证码发送失败：', result.reason);
      return json(502, { ok: false, message: '验证码邮件发送失败，请稍后重试' });
    }
  }

  activateCaptcha(email, challenge);
  captchaResendAt.set(key, Date.now());
  const common = {
    id: challenge.id,
    ttlSeconds: CAPTCHA_TTL / 1000,
    resendSeconds: CAPTCHA_RESEND_MS / 1000,
  };
  if (mail) {
    const masked = email.replace(/^(\d{3})\d+(@qq\.com)$/i, '$1****$2');
    return json(200, { ...common, delivered: true, maskedEmail: masked });
  }
  return json(200, { ...common, code: challenge.code, demo: true });
}

async function register(req, body) {
  const ip = security.clientIp(req);
  if (!security.rateLimit('register', ip, 10, 60 * 60 * 1000)) {
    return json(429, { ok: false, message: '注册请求过于频繁，请一小时后再试' });
  }

  const emailResult = validateEmail(body.email);
  if (!emailResult.ok) return json(400, { ok: false, message: emailResult.message });
  const email = emailResult.value;

  const passwordResult = validatePassword(body.password, email);
  if (!passwordResult.ok) return json(400, { ok: false, message: passwordResult.message });

  const cardResult = validateCardKey(body.cardKey);
  if (!cardResult.ok) return json(400, { ok: false, message: cardResult.message });

  // 先验证验证码，再校验卡密实体，避免未通过验证码就能探测卡密是否存在
  const captchaResult = checkCaptcha(body.captchaId, body.captcha, email);
  if (!captchaResult.ok) return json(400, { ok: false, message: captchaResult.message });

  if (store.findByEmail(email)) {
    return json(409, { ok: false, message: '该邮箱已注册，每个邮箱只能有一个账号' });
  }

  const cardCheck = cardkeys.precheckForRegister(cardResult.value);
  if (!cardCheck.ok) return json(400, { ok: false, message: cardCheck.message });

  // 注册许可完全由卡密决定：永久卡置 permanent，其余为注册时刻 + 卡密时长
  const item = cardCheck.item;
  const licensePermanent = item.durationMs == null;
  const licenseExpiresAt = licensePermanent
    ? null
    : new Date(Date.now() + item.durationMs).toISOString();

  const created = await store.createAccount({
    email,
    password: passwordResult.value,
    cardKeyId: item.id,
    licenseExpiresAt,
    licensePermanent,
  });
  if (!created.ok) return json(409, created);

  const consumed = await cardkeys.consumeForRegister(item.id, created.account);
  if (!consumed.ok) {
    await store.removeAccount(created.account.id);
    return json(409, { ok: false, message: '卡密刚被使用，请换一张注册卡密' });
  }

  return json(201, {
    ok: true,
    message: '注册成功，现在可以登录了',
    account: store.publicView(created.account),
  });
}

/**
 * 账号不存在时的等价失败计数。
 * 不存在的邮箱也按同样规则累计失败、同样会被锁 5 分钟，
 * 否则「连错 5 次会不会锁定」就成了账号是否存在的探测器。
 */
const shadowLocks = new Map();

function shadowEntry(email) {
  if (shadowLocks.size > 5000) {
    // 超出上限时淘汰最早写入的条目（Map 保持插入顺序），避免长期运行内存膨胀
    const overflow = shadowLocks.size - 5000;
    let removed = 0;
    for (const key of shadowLocks.keys()) {
      if (removed >= overflow) break;
      shadowLocks.delete(key);
      removed += 1;
    }
  }
  let entry = shadowLocks.get(email);
  if (!entry) {
    entry = { failedAttempts: 0, lockedUntil: null };
    shadowLocks.set(email, entry);
  }
  return entry;
}

async function login(req, body) {
  const ip = security.clientIp(req);
  if (!security.rateLimit('login', ip, 30, 5 * 60 * 1000)) {
    return json(429, { ok: false, message: '登录尝试过于频繁，请稍后再试' });
  }

  const emailResult = validateEmail(body.email);
  if (!emailResult.ok) return json(400, { ok: false, message: emailResult.message });
  const email = emailResult.value;

  const account = store.findByEmail(email);
  // 免密登录：账号标记 passwordless 后不再校验密码；账号状态与验证码设置照常生效
  const passwordless = Boolean(account && account.passwordless);

  if (!passwordless) {
    const password = String(body.password || '');
    if (!password) return json(400, { ok: false, message: '请输入密码' });

    // 计数器：真实账号用自身字段，不存在的账号用影子记录，两条路径行为完全一致
    const counter = account || shadowEntry(email);
    const now = Date.now();

    const lockedUntil = counter.lockedUntil ? new Date(counter.lockedUntil).getTime() : 0;
    if (lockedUntil > now) {
      const seconds = Math.ceil((lockedUntil - now) / 1000);
      return json(423, {
        ok: false,
        locked: true,
        retryAfterSeconds: seconds,
        message: `账号已锁定，请在 ${Math.ceil(seconds / 60)} 分钟后重试`,
      });
    }
    if (counter.lockedUntil) {
      counter.lockedUntil = null;
      counter.failedAttempts = 0;
    }

    // 账号不存在也做一次等价密码计算抹平耗时，但结果恒为失败
    const passed = account
      ? store.verifyPassword(password, account.passwordSalt, account.passwordHash)
      : (store.verifyPassword(password, DUMMY_SALT, DUMMY_HASH), false);

    if (!passed) {
      counter.failedAttempts = (counter.failedAttempts || 0) + 1;
      if (counter.failedAttempts >= MAX_FAILED) {
        counter.failedAttempts = MAX_FAILED;
        counter.lockedUntil = new Date(now + LOCK_MS).toISOString();
        if (account) await store.updateAccount(account);
        return json(423, {
          ok: false,
          locked: true,
          retryAfterSeconds: LOCK_MS / 1000,
          message: '账号或密码错误次数过多，账号已锁定 5 分钟',
        });
      }
      if (account) await store.updateAccount(account);
      // 「账号不存在」与「密码错误」回同一句话，也不告诉还剩几次，否则等于开放账号枚举
      return json(401, { ok: false, message: '账号或密码错误' });
    }
  }

  // 密码正确或免密账号：立刻清空失败计数，避免几次手滑跨会话累计到锁定
  if (account) {
    account.failedAttempts = 0;
    account.lockedUntil = null;
    await store.updateAccount(account);
  }

  // 通过凭证校验之后才暴露账号状态：过期、封禁、禁用在这里才提示
  const usable = accountUsable(account);
  if (!usable.ok) {
    return json(usable.status, { ok: false, message: usable.message, code: usable.code || null });
  }

  // 开了免验证登录的账号直接放行，其余账号仍要校验验证码
  if (!account.skipEmailVerify) {
    const captchaResult = checkCaptcha(body.captchaId, body.captcha, email);
    if (!captchaResult.ok) return json(400, { ok: false, message: captchaResult.message });
  }

  account.failedAttempts = 0;
  account.lockedUntil = null;
  account.lastLoginAt = new Date().toISOString();
  await store.updateAccount(account);

  const sid = security.createSession(account.id);
  const token = security.signToken({ sub: account.id, sid, exp: Date.now() + SESSION_TTL });
  return json(200, {
    ok: true,
    message: '登录成功',
    token,
    account: store.publicView(account),
  });
}

async function me(req) {
  const decoded = security.readToken(bearer(req));
  if (!decoded) return json(401, { ok: false, message: '登录状态已失效，请重新登录' });
  const session = security.getSession(decoded.sid);
  if (!session || session.sub !== decoded.sub) {
    return json(401, { ok: false, message: '登录状态已失效，请重新登录' });
  }
  const account = store.findById(decoded.sub);
  const usable = accountUsable(account);
  if (!usable.ok) return json(usable.status, { ok: false, message: usable.message });
  return json(200, { ok: true, account: store.publicView(account) });
}

async function logout(req) {
  const decoded = security.readToken(bearer(req));
  if (decoded?.sid) security.deleteSession(decoded.sid);
  return json(200, { ok: true, message: '已退出登录' });
}

/* ---------------------- 账号设置（改密码 / 免验证登录 / 卡密兑换） ---------------------- */

/** 账号设置页读取当前安全项与许可状态 */
async function accountSecurity(req) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  return json(200, {
    ok: true,
    email: guard.account.email,
    skipEmailVerify: Boolean(guard.account.skipEmailVerify),
    account: store.publicView(guard.account),
  });
}

/** 修改当前登录账号的密码：先验原密码，新密码不能与原密码相同，也过不了弱口令规则 */
async function accountPassword(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;

  const ip = security.clientIp(req);
  if (!security.rateLimit('password-change', ip, 10, 5 * 60 * 1000)) {
    return json(429, { ok: false, message: '改密操作过于频繁，请 5 分钟后再试' });
  }

  const account = guard.account;
  const current = String((body && body.currentPassword) || '');
  const next = String((body && body.newPassword) || '');

  if (!current) return json(400, { ok: false, message: '请输入当前密码' });
  if (!store.verifyPassword(current, account.passwordSalt, account.passwordHash)) {
    return json(401, { ok: false, message: '当前密码不正确' });
  }
  if (!next) return json(400, { ok: false, message: '请输入新密码' });
  // 明文相同或与库里哈希相同都算重复
  if (next === current || store.verifyPassword(next, account.passwordSalt, account.passwordHash)) {
    return json(400, { ok: false, message: '新密码不能与原密码相同' });
  }
  const checked = validatePassword(next, account.email);
  if (!checked.ok) return json(400, { ok: false, message: checked.message });

  await store.setPassword(account, checked.value);

  // 改密后其他设备的会话立刻失效，只保留当前这个
  const decoded = security.readToken(bearer(req));
  const kicked = security.deleteSessionsForExcept(account.id, decoded && decoded.sid);

  return json(200, {
    ok: true,
    message: kicked > 0 ? `密码已修改，已踢出其他 ${kicked} 台设备的登录` : '密码已修改',
    kickedSessions: kicked,
  });
}

/** 免验证登录开关：开启后登录只要账号密码，不再校验邮箱验证码 */
async function accountVerifyMode(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;

  const enabled = Boolean(body && body.skipEmailVerify);
  guard.account.skipEmailVerify = enabled;
  await store.updateAccount(guard.account);

  return json(200, {
    ok: true,
    message: enabled
      ? '已开启免验证登录：下次登录只需账号密码'
      : '已关闭免验证登录：登录需要邮箱验证码',
    skipEmailVerify: enabled,
    account: store.publicView(guard.account),
  });
}

/** 已登录账号兑换卡密：kind=account 延长可登录时间，kind=quota 增加额度 */
async function accountRedeem(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;

  const ip = security.clientIp(req);
  if (!security.rateLimit('account-redeem', ip, 20, 5 * 60 * 1000)) {
    return json(429, { ok: false, message: '兑换过于频繁，请 5 分钟后再试' });
  }

  const kind = body && body.kind === 'quota' ? 'quota' : 'account';
  const cardResult = validateCardKey(body && body.code);
  if (!cardResult.ok) return json(400, { ok: false, message: cardResult.message });

  const result = await cardkeys.redeem({
    code: cardResult.value,
    account: guard.account,
    expectKind: kind,
  });
  if (!result.ok) return json(400, result);

  const view = store.publicView(guard.account);
  const message = kind === 'account'
    ? (view.licensePermanent
      ? '续费成功：账号已是永久有效'
      : `续费成功，可登录时间延长至 ${formatDateTime(view.licenseExpiresAt)}`)
    : `兑换成功，当前可用额度 ${view.gameAccountQuota}`;

  return json(200, { ...result, message, account: view });
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* ---------------------- App 会话令牌（客户端接入） ---------------------- */

function appSessionView(req, guard, appToken) {
  return {
    ok: true,
    appToken,
    expiresAt: new Date(guard.session.exp).toISOString(),
    endpoint: appEndpoint(req),
    email: guard.account.email,
    gameAccountCount: gameScope(guard.account).length,
  };
}

/** 左侧栏读取当前登录会话的 App 接入令牌 */
async function appSession(req) {
  const guard = appSessionGuard(req);
  if (!guard) return json(401, { ok: false, message: '登录状态已失效，请重新登录' });
  return json(200, appSessionView(req, guard, security.sessionAppToken(guard.sid)));
}

/** 手动重置：旧令牌立即失效，已配好的客户端需要重新填 */
async function appSessionRotate(req) {
  const guard = appSessionGuard(req);
  if (!guard) return json(401, { ok: false, message: '登录状态已失效，请重新登录' });
  const appToken = security.rotateAppToken(guard.sid);
  return json(200, { ...appSessionView(req, guard, appToken), message: '会话令牌已重置' });
}

/**
 * 客户端凭 App 接入令牌读取名下游戏账号的登录令牌信息。
 * 认证只认 qrs_ 令牌，与网页登录态互相独立；会话过期/退出/封禁即失效。
 */
async function appGameToken(req, body, query) {
  const ip = security.clientIp(req);
  if (!security.rateLimit('app-token', ip, 60, 60 * 1000)) {
    return json(429, { ok: false, message: '请求过于频繁，请稍后再试' });
  }
  const header = req.headers['x-app-token'];
  const auth = String(req.headers.authorization || '');
  const raw = String(header || (auth.startsWith('Bearer ') ? auth.slice(7) : '') || (query && query.get('token')) || '');
  const hit = security.getSessionByAppToken(raw.trim());
  if (!hit) return json(401, { ok: false, message: '会话令牌无效或已过期' });
  const account = store.findById(hit.session.sub);
  const usable = accountUsable(account);
  if (!usable.ok) return json(usable.status, { ok: false, message: usable.message });

  const scope = gameScope(account);
  const active = pickScopedRecord(account);
  const items = scope.map((record) => {
    const credentials = gameStore.credentials(record);
    const view = gameStore.publicView(record);
    return {
      id: record.id,
      name: record.name,
      accountValue: credentials.accountValue,
      token: credentials.token,
      wsToken: credentials.wsToken,
      hashKey: credentials.hashKey,
      hasToken: Boolean(credentials.token),
      status: view.status,
      running: view.running,
      playerName: view.playerName,
      updatedAt: view.updatedAt,
      active: Boolean(active && active.id === record.id),
    };
  });
  return json(200, {
    ok: true,
    email: account.email,
    expiresAt: new Date(hit.session.exp).toISOString(),
    issuedAt: new Date().toISOString(),
    activeId: active ? active.id : null,
    items,
  });
}

/**
 * App 推送登录凭证（三值 + 版本号，兼容旧单 Code）：
 * 服务器负责接收并自动命名，认证只认会话令牌，与网页登录态互相独立。
 * 三值模式：token(32hex) + account_value(32hex) + hash_key(数字) + version(可选)。
 * 旧 Code 模式：只传 code/token 一个字段（8-128 位）。
 * 命名取 1-99999 里最小的空闲序号，删除空出的号会被下一个补上。
 * 建号后可选择自动上线（autoStart=true）。
 */
async function appPush(req, body) {
  const ip = security.clientIp(req);
  if (!security.rateLimit('app-push', ip, 30, 60 * 1000)) {
    return json(429, { ok: false, message: '推送过于频繁，请稍后再试' });
  }
  const header = req.headers['x-app-token'];
  const auth = String(req.headers.authorization || '');
  const raw = String(header || (auth.startsWith('Bearer ') ? auth.slice(7) : '') || '');
  const hit = security.getSessionByAppToken(raw.trim());
  if (!hit) return json(401, { ok: false, message: '会话令牌无效或已过期' });
  const account = store.findById(hit.session.sub);
  const usable = accountUsable(account);
  if (!usable.ok) return json(usable.status, { ok: false, message: usable.message });

  const qq = String((body && body.qq) || '').trim();
  if (qq && !/^\d{5,12}$/.test(qq)) return json(400, { ok: false, message: 'QQ 号需为 5-12 位数字' });

  // 三值：token（登录票据）/ account_value（会话标识）/ hash_key（签名值），版本号可选
  const token = String((body && body.token) || '').trim();
  const accountValue = String((body && body.account_value) || (body && body.accountValue) || '').trim().toUpperCase();
  const hashKey = String((body && body.hash_key) || (body && body.hashKey) || '').trim();
  const version = String((body && body.version) || '').trim();
  const autoStart = body && (body.autoStart === true || body.autoStart === 'true' || body.auto_start === true);

  if (version && !/^\d{1,3}\.\d{1,4}\.\d{1,4}\.\d{1,5}$/.test(version)) {
    return json(400, { ok: false, message: '版本号格式需为四段数字，如 1.201.888.1' });
  }

  const isTriple = token || accountValue || hashKey;
  let code = '';
  if (isTriple) {
    // 三值模式：必须三者齐备
    if (!/^[0-9A-Fa-f]{32}$/.test(token)) return json(400, { ok: false, message: 'token 需为 32 位十六进制字符' });
    if (!/^[0-9A-F]{32}$/.test(accountValue)) return json(400, { ok: false, message: 'account_value 需为 32 位十六进制字符' });
    if (!/^\d{6,20}$/.test(hashKey)) return json(400, { ok: false, message: 'hash_key 需为 6-20 位数字' });
  } else {
    // 旧 Code 模式：单字段
    code = extractCode((body && (body.code || body.token)) || '');
    if (!code) return json(400, { ok: false, message: '缺少登录凭证（token/account_value/hash_key 或 code）' });
    if (!/^[0-9A-Za-z_-]{8,128}$/.test(code)) {
      return json(400, { ok: false, message: '登录 Code 格式不对' });
    }
  }

  // 重复推送：同一 account_value 已存在时，更新三值与版本号，而不是报"已存在"
  let record = isTriple ? gameStore.findByAccountValue(accountValue) : null;
  let isUpdate = Boolean(record);

  if (isUpdate) {
    // 更新已有账号的三值 + 版本号（token 一次性，重推即换新 token）
    gameStore.update(record.id, {
      accountValue,
      token,
      hashKey,
      version,
      qq: qq || record.qq,
    });
    record = gameStore.find(record.id);
    manager.pushLog('normal', `App 推送已更新游戏账号${record.name}${version ? `（版本 ${version}）` : ''}`, 'account');
  } else {
    const name = gameStore.nextAutoName();
    if (!name) return json(409, { ok: false, message: '命名序号 1-99999 已用尽，请先清理不用的账号' });
    record = gameStore.create({
      name,
      qq,
      accountValue: isTriple ? accountValue : '',
      token: isTriple ? token : '',
      hashKey: isTriple ? hashKey : '',
      code: isTriple ? token : code,
      version,
      ownerId: account.id,
    });
    manager.pushLog('normal', `App 推送已添加游戏账号${name}${version ? `（版本 ${version}）` : ''}`, 'account');
  }

  // 可选自动上线（重复推送更新后也按开关决定是否重启上线）
  let started = false;
  let startError = '';
  if (autoStart) {
    try {
      const session = manager.ensureSession(record);
      await manager.start(record.id);
      started = true;
    } catch (err) {
      startError = err.message;
    }
  }

  return json(201, {
    ok: true,
    message: isUpdate ? `已更新账号 ${record.name}` : `已接收并命名为 ${record.name}`,
    started,
    startError: startError || undefined,
    account: gameStore.publicView(gameStore.find(record.id)),
  });
}

async function adminListCardKeys(req, body, query) {
  const guard = adminGuard(req);
  if (guard.error) return guard.error;

  const kind = String((query && query.get('kind')) || 'account');
  if (!cardkeys.KINDS[kind]) return json(400, { ok: false, message: '卡密分类不合法' });

  const result = cardkeys.list({
    kind,
    page: query.get('page'),
    pageSize: query.get('pageSize'),
  });

  return json(200, {
    ok: true,
    kind,
    ...result,
    types: cardkeys.catalog(kind),
    summary: cardkeys.summary(),
  });
}

async function adminGenerateCardKeys(req, body) {
  const guard = adminGuard(req);
  if (guard.error) return guard.error;

  const ip = security.clientIp(req);
  if (!security.rateLimit('card-generate', ip, 60, 60 * 1000)) {
    return json(429, { ok: false, message: '生成操作过于频繁，请稍后再试' });
  }

  const result = await cardkeys.generate({
    kind: body.kind,
    type: body.type,
    count: body.count,
    customMs: body.customMs,
    customQuota: body.customQuota,
    admin: guard.account,
  });
  if (!result.ok) return json(400, result);

  return json(201, { ok: true, created: result.created });
}

async function adminDeleteCardKeys(req, body) {
  const guard = adminGuard(req);
  if (guard.error) return guard.error;

  const result = await cardkeys.remove(body.ids);
  if (!result.ok) return json(400, result);

  return json(200, {
    ok: true,
    removed: result.removed,
    removedUsed: result.removedUsed || 0,
    revoked: result.revoked || 0,
    affected: result.affected || [],
  });
}

async function redeemCardKey(req, body) {
  const account = sessionAccount(req);
  if (!account) return json(401, { ok: false, message: '登录状态已失效，请重新登录' });
  const result = await cardkeys.redeem({ code: body.code, account });
  if (!result.ok) return json(400, result);
  return json(200, result);
}

async function verifyCardKey() {
  return json(501, { ok: false, message: '卡密核验接口已预留，功能待接入' });
}

// ===== 账号管理（仅管理员） =====

const DEFAULT_RESET_PASSWORD = '123456';
const PASSWORD_MASK = '********';

const BAN_HOUR = 60 * 60 * 1000;
const BAN_DAY = 24 * BAN_HOUR;
const BAN_MIN_MS = 1 * BAN_HOUR;
const BAN_MAX_MS = 3650 * BAN_DAY;

// 封禁时长：前端传 durationMs（1 小时 / 12 小时 / 各档天数都换算成毫秒）
function resolveBanDuration(body) {
  const raw = Number(body?.durationMs);
  if (!Number.isFinite(raw)) return { ok: false, message: '请选择封禁时长' };
  const value = Math.round(raw);
  if (value < BAN_MIN_MS || value > BAN_MAX_MS) {
    return { ok: false, message: '封禁时长需在 1 小时到 3650 天之间' };
  }
  return { ok: true, value };
}

async function listAccounts(req, body, query) {
  const kind = (query && query.get('kind')) === 'game' ? 'game' : 'web';

  // 网页账号：仅管理员可查看
  if (kind === 'web') {
    const guard = adminGuard(req, '网页账号');
    // 网页账号属敏感数据：非管理员统一返回「无权限查看」
    if (guard.error) {
      if (guard.error.status === 403) {
        return json(403, { ok: false, message: '只有管理员可以查看网页账号列表' });
      }
      return guard.error;
    }

    const items = store.all().map((account) => {
    const used = cardkeys.usedByAccount(account.id);
    const isSelf = account.id === guard.account.id;
    const banned = store.isBannedNow(account);
    const remain = banned ? store.banRemainingMs(account) : 0;
    return {
      id: account.id,
      email: account.email,
      // 服务端只存哈希，明文不可还原；此处仅作固定掩码展示
      passwordMask: PASSWORD_MASK,
      role: account.role,
      roleLabel: store.roleLabel(account),
      status: account.status || 'active',
      banned,
      bannedUntil: banned ? account.bannedUntil : null,
      bannedAt: account.bannedAt || null,
      banRemainingMs: remain,
      // 剩余时长文案：<1 天按小时，其余按天（向上取整，带 1 分钟容差）
      banRemainingText: !banned
        ? ''
        : (remain == null
          ? '永久'
          : (remain < BAN_DAY - 60 * 1000
            ? `${Math.max(1, Math.ceil(remain / BAN_HOUR))} 小时`
            : `${Math.ceil(remain / BAN_DAY)} 天`)),
      accountCardKeys: used.filter((item) => item.kind === 'account'),
      quotaCardKeys: used.filter((item) => item.kind === 'quota'),
      licenseExpiresAt: account.role === 'admin' ? null : account.licenseExpiresAt,
      licensePermanent: Boolean(account.licensePermanent) || account.role === 'admin',
      quota: account.role === 'admin' ? null : store.effectiveQuota(account),
      quotaExpiresAt: account.role === 'admin' ? null : store.nextQuotaExpiry(account),
      passwordResetAt: account.passwordResetAt || null,
      createdAt: account.createdAt,
      lastLoginAt: account.lastLoginAt,
      isSelf,
      protected: account.role === 'admin',
    };
  });

    return json(200, {
      ok: true,
      kind: 'web',
      total: items.length,
      items,
      summary: {
        web: items.length,
        banned: items.filter((item) => item.banned).length,
      },
      defaultPassword: DEFAULT_RESET_PASSWORD,
      roles: Object.entries(store.ROLE_LABELS).map(([value, label]) => ({ value, label })),
    });
  }

  // 游戏账号：任何登录可用账号都可查看；管理员看全部，普通用户只看自己的
  const guard = userGuard(req);
  if (guard.error) return guard.error;

  return json(200, {
    ok: true,
    kind: 'game',
    total: 0,
    items: [],
    reserved: true,
    scope: guard.account.role === 'admin' ? 'all' : 'self',
  });
}

async function adminResetPassword(req, body) {
  const guard = adminGuard(req, '账号');
  if (guard.error) return guard.error;

  const target = store.findById(String(body.id || ''));
  if (!target) return json(404, { ok: false, message: '账号不存在' });

  if (target.role === 'admin' && target.id !== guard.account.id) {
    return json(403, { ok: false, message: '不能重置其他管理员的密码' });
  }

  await store.setPassword(target, DEFAULT_RESET_PASSWORD);
  // 重置他人密码后，其现有会话立即失效；重置自己则保留当前会话
  const kicked = target.id === guard.account.id ? 0 : security.deleteSessionsFor(target.id);

  return json(200, {
    ok: true,
    message: `密码已重置为 ${DEFAULT_RESET_PASSWORD}`,
    defaultPassword: DEFAULT_RESET_PASSWORD,
    kickedSessions: kicked,
  });
}

async function adminBanAccount(req, body) {
  const guard = adminGuard(req, '账号');
  if (guard.error) return guard.error;

  const target = store.findById(String(body.id || ''));
  if (!target) return json(404, { ok: false, message: '账号不存在' });
  if (target.id === guard.account.id) {
    return json(400, { ok: false, message: '不能封禁当前登录的管理员账号' });
  }
  if (target.role === 'admin') {
    return json(403, { ok: false, message: '不能封禁管理员账号' });
  }

  const banned = Boolean(body.banned);
  let until = null;

  if (banned) {
    const duration = resolveBanDuration(body);
    if (!duration.ok) return json(400, { ok: false, message: duration.message });
    until = new Date(Date.now() + duration.value).toISOString();
  }

  // 只改封禁状态，不动 licenseExpiresAt 与额度批次：封禁期间时间照常计时
  await store.setBan(target, { banned, until });
  const kicked = banned ? security.deleteSessionsFor(target.id) : 0;

  return json(200, {
    ok: true,
    banned,
    status: target.status,
    bannedUntil: target.bannedUntil,
    kickedSessions: kicked,
    message: banned
      ? `账号已封禁 ${formatRemainShort(store.banRemainingMs(target))}，时间照常计时但无法登录网页`
      : '账号已解封，可以正常登录',
    account: store.publicView(target),
  });
}

const ASSIGNABLE_ROLES = ['admin', 'svip', 'vip', 'user'];

async function adminSetRole(req, body) {
  const guard = adminGuard(req, '账号');
  if (guard.error) return guard.error;

  const target = store.findById(String(body.id || ''));
  if (!target) return json(404, { ok: false, message: '账号不存在' });
  if (target.id === guard.account.id) {
    return json(400, { ok: false, message: '不能修改当前登录账号的身份' });
  }

  const role = String(body.role || '');
  if (!ASSIGNABLE_ROLES.includes(role)) {
    return json(400, { ok: false, message: '身份不合法' });
  }
  if (target.role === role) {
    return json(400, { ok: false, message: `该账号已经是${store.roleLabel(target)}` });
  }

  await store.setRole(target, role);

  return json(200, {
    ok: true,
    message: `身份已改为${store.roleLabel(target)}`,
    role: target.role,
    roleLabel: store.roleLabel(target),
    account: store.publicView(target),
  });
}

async function adminDeleteAccounts(req, body) {
  const guard = adminGuard(req, '账号');
  if (guard.error) return guard.error;

  const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
  if (ids.length === 0) return json(400, { ok: false, message: '请选择要删除的账号' });

  let removed = 0;
  const skipped = [];
  for (const id of ids) {
    const target = store.findById(id);
    if (!target) {
      skipped.push({ id, reason: '账号不存在' });
      continue;
    }
    if (target.id === guard.account.id) {
      skipped.push({ id, email: target.email, reason: '不能删除当前登录账号' });
      continue;
    }
    if (target.role === 'admin') {
      skipped.push({ id, email: target.email, reason: '不能删除管理员账号' });
      continue;
    }
    security.deleteSessionsFor(target.id);
    // 已使用的卡密记录保留，作为消耗凭证，不随账号删除而回收
    if (await store.removeAccount(target.id)) removed += 1;
  }

  if (removed === 0) {
    return json(400, { ok: false, message: skipped[0]?.reason || '删除失败', skipped });
  }

  return json(200, {
    ok: true,
    removed,
    skipped,
    message: `已删除 ${removed} 个账号${skipped.length ? `，${skipped.length} 个被跳过` : ''}`,
  });
}

/**
 * 续费：过期账号登不进去，所以这个接口不要求登录。
 * 凭「账号 + 注册卡密」延长可登录时间；只收账号卡密，额度卡要去账号设置里兑换。
 */
async function renew(req, body) {
  const ip = security.clientIp(req);
  if (!security.rateLimit('renew', ip, 10, 5 * 60 * 1000)) {
    return json(429, { ok: false, message: '续费操作过于频繁，请 5 分钟后再试' });
  }

  const emailResult = validateEmail(body && body.email);
  if (!emailResult.ok) return json(400, { ok: false, message: emailResult.message });
  const cardResult = validateCardKey(body && body.cardKey);
  if (!cardResult.ok) return json(400, { ok: false, message: cardResult.message });

  const account = store.findByEmail(emailResult.value);
  // 不区分「账号不存在」与「卡密无效」，避免拿这个接口枚举账号
  if (!account) return json(400, { ok: false, message: '账号或卡密不正确' });
  if (store.isBannedNow(account)) {
    return json(403, { ok: false, message: '账号已被封禁，续费无效，请联系管理员' });
  }

  const result = await cardkeys.redeem({
    code: cardResult.value,
    account,
    expectKind: 'account',
  });
  if (!result.ok) return json(400, { ok: false, message: result.message });

  const view = store.publicView(account);
  return json(200, {
    ok: true,
    message: view.licensePermanent
      ? '续费成功：账号已是永久有效'
      : `续费成功，可登录时间延长至 ${formatDateTime(view.licenseExpiresAt)}`,
    account: view,
  });
}

/* --------------------------- 游戏账号（令牌维持登录） --------------------------- */

function pickPrimary(list) {
  return list.find((item) => item.status === 'online')
    || list.find((item) => item.running)
    || list[0]
    || null;
}

async function gameResources(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const list = guard.scope.map((item) => gameStore.publicView(item));
  const primary = gameStore.publicView(guard.record);
  const exp = primary ? primary.exp : null;
  // 经验上限按餐厅等级查配置表（登录快照里没有这个字段）
  // 以配置表为准：旧版本曾把装修值误存成 expMax，存量数据不可信
  const expMax = primary
    ? (gameConfig.restaurantExp(primary.level) ?? primary.expMax ?? null)
    : null;
  const expPercent = exp != null && expMax ? Math.max(0, Math.min(100, (exp / expMax) * 100)) : null;

  // 装修：等级取快照，进度按「下一级阈值」算（与客户端同一算法）
  const decorLevel = primary ? primary.decorLevel : null;
  const decorValue = primary ? primary.decorValue : null;
  const decorInfo = decorLevel != null && decorValue != null
    ? gameConfig.decorProgress(decorLevel, decorValue)
    : null;
  return json(200, {
    ok: true,
    accountId: primary.id,
    total: list.length,
    online: list.filter((item) => item.status === 'online').length,
    status: primary ? primary.status : 'idle',
    gold: primary ? primary.gold : null,
    coupon: primary ? primary.coupon : null,
    playerName: primary ? (primary.playerName || primary.name) : '',
    level: primary ? primary.level : null,
    exp,
    expMax,
    expPercent,
    avatarUrl: primary ? primary.avatarUrl : '',
    updatedAt: primary ? primary.updatedAt : null,
    lastError: primary ? primary.lastError : '',
    // 以下为可替换的预留字段：升级速度、大胃王数量、运行日志
    goldPerSecond: primary ? manager.goldPerSecond(primary.id) : null,
    upgradeCoin: primary ? gameConfig.restaurantUpgradeCoin(primary.level) : null,
    decor: decorInfo,
    gourmet: manager.gourmetInfo(guard.record.id),
    items: primary ? (primary.items || {}) : {},
    logs: manager.getLogs(120),
  });
}

/* --------------------------- 商城（大胃王） --------------------------- */

async function gameShop(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  return json(200, { ok: true, ...manager.shopView(guard.record.id) });
}

async function gameShopRefresh(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const shop = await manager.refreshShop(guard.record.id);
    return json(200, { ok: true, message: '商城数据已刷新', total: shop.length, ...manager.shopView(guard.record.id) });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

async function gameShopBuy(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const shopId = Number(body && body.shopId);
  const count = Math.max(1, Math.min(999, Math.floor(Number(body && body.count) || 1)));
  if (!shopId) return json(400, { ok: false, message: '缺少商品 ID' });

  const view = manager.shopView(guard.record.id);
  const goods = (view.items || []).find((item) => item.shopId === shopId);
  if (!goods) return json(404, { ok: false, message: '商品不存在，请先刷新商城' });

  const cost = (goods.price || 0) * count;
  const currencyName = goods.currencyName || '点券';
  const balance = goods.currency === 1 ? view.gold : view.coupon;
  if (!goods.free && balance != null && cost > balance) {
    return json(400, { ok: false, message: `${currencyName}不足：需要 ${cost}，当前 ${balance}` });
  }

  try {
    const result = await manager.buy(shopId, count, guard.record.id);
    if (!result.ok) {
      return json(400, { ok: false, message: `购买未成功：可能${currencyName}不足或已达购买上限`, ...result, shop: manager.shopView(guard.record.id) });
    }
    return json(200, {
      ok: true,
      message: `已购买「${goods.name}」×${count}`,
      result,
      ...manager.shopView(guard.record.id),
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/* --------------------------- 大胃王使用 --------------------------- */

async function gameBigEaterUse(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const itemId = Number(body && body.itemId);
  const count = Math.max(1, Math.min(99, Number(body && body.count) || 1));
  if (!isGourmet(itemId)) {
    return json(400, { ok: false, message: '不是有效的大胃王道具' });
  }

  const info = manager.gourmetInfo(guard.record.id);
  const name = gourmetName(itemId);
  const owned = info && info.byType ? (info.byType[name] || 0) : 0;
  if (owned < count) {
    return json(400, { ok: false, message: `「${name}」数量不足，当前 ${owned} 个` });
  }

  try {
    const result = await manager.useBigEater(itemId, count, guard.record.id);
    if (!result.ok) {
      return json(400, { ok: false, message: `「${name}」使用失败（result=${result.result}）`, result });
    }
    return json(200, {
      ok: true,
      message: `已使用「${name}」×${result.count}，获得 ${result.coin} 金币、${result.exp} 经验`,
      reward: { count: result.count, coin: result.coin, exp: result.exp, portions: result.portions },
      result,
      gourmet: manager.gourmetInfo(guard.record.id),
    });
  } catch (err) {
    manager.pushLog('fatal', `[道具使用]${name} 使用失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

/* --------------------------- 菜谱 / 菜单 --------------------------- */

async function gameDishMenu(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const view = manager.dishMenuView(guard.record.id);
  if (!view) return json(404, { ok: false, message: '暂无可用账号' });
  return json(200, { ok: true, ...view });
}

async function gameDishClear(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.clearMenu(guard.record.id);
    return json(200, {
      ok: true,
      message: '已清空菜单',
      menu: manager.dishMenuView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[清空菜单] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gameDishRemove(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const dishId = Number(body && body.dishId);
  const slotId = Number(body && body.slotId);
  if (!dishId || !slotId) {
    return json(400, { ok: false, message: '缺少菜品或槽位' });
  }
  try {
    const result = await manager.removeSlotDish(dishId, slotId, guard.record.id);
    return json(200, {
      ok: true,
      message: '已移除该槽菜品',
      menu: manager.dishMenuView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[移除菜单] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gameDishStock(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const raw = body && body.items
    ? body.items
    : [{ dishId: body && body.dishId, count: body && body.count }];
  const items = (Array.isArray(raw) ? raw : [raw])
    .map((x) => ({ dishId: Number(x && x.dishId), count: Math.floor(Number(x && x.count) || 0) }))
    .filter((x) => x.dishId > 0 && x.count > 0);
  if (!items.length) return json(400, { ok: false, message: '没有可补充的菜品' });

  try {
    const result = await manager.buyDishStock(items, guard.record.id);
    const total = items.reduce((sum, x) => sum + x.count, 0);
    return json(200, {
      ok: true,
      message: `已补充 ${items.length} 个槽位、共 ${total} 份`,
      menu: manager.dishMenuView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[补充食材] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gameDishAuto(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.autoAddDishes(guard.record.id);
    if (!result.added) {
      return json(200, {
        ok: true,
        message: '所有槽位都已是满库存，无需自动添加',
        menu: manager.dishMenuView(guard.record.id),
        result,
      });
    }
    return json(200, {
      ok: true,
      message: `已自动添加 ${result.slots} 个槽位、共 ${result.added} 份`,
      menu: manager.dishMenuView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[自动添加] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

/* ------------------------------ 员工 ------------------------------ */

async function gameStaff(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const view = manager.staffView(guard.record.id);
  if (!view) return json(404, { ok: false, message: '暂无可用账号' });
  return json(200, { ok: true, ...view });
}

/** 雇佣好友：body { uid, job }，job 1=厨师 2=服务员 */
async function gameStaffHire(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const uid = String((body && body.uid) || '').trim();
  const job = Number(body && body.job);
  if (!/^\d+$/.test(uid)) return json(400, { ok: false, message: '缺少好友 uid' });
  if (job !== 1 && job !== 2) return json(400, { ok: false, message: '岗位只能是厨师或服务员' });
  try {
    const result = await manager.hireStaff(uid, job, guard.record.id);
    return json(200, {
      ok: true,
      confirmed: Boolean(result.confirmed),
      message: result.confirmed
        ? `已雇佣${job === 1 ? '厨师' : '服务员'}（回包${result.refreshed ? '已刷新名册' : '未刷新，请稍后手动刷新'}）`
        : '雇佣请求已提交，但服务端还没返回员工信息，请稍后刷新确认',
      staff: manager.staffView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[雇佣员工] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

/** 预设岗位：body { ids: [...], job } */
async function gameStaffJob(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const ids = (Array.isArray(body && body.ids) ? body.ids : [body && body.id])
    .map((x) => String(x == null ? '' : x))
    .filter((x) => /^\d+$/.test(x));
  const job = Number(body && body.job);
  if (!ids.length) return json(400, { ok: false, message: '缺少员工 id' });
  if (job !== 1 && job !== 2) return json(400, { ok: false, message: '岗位只能是厨师或服务员' });
  try {
    const result = await manager.changeStaffJob(ids, job, guard.record.id);
    return json(200, {
      ok: true,
      message: `已设为${job === 1 ? '厨师' : '服务员'}`,
      staff: manager.staffView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[员工换岗] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gameStaffDismiss(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const id = String((body && body.id) || '');
  if (!/^\d+$/.test(id)) return json(400, { ok: false, message: '缺少员工 id' });
  try {
    const result = await manager.dismissStaff(id, guard.record.id);
    return json(200, {
      ok: true,
      message: '已解雇',
      staff: manager.staffView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[解雇员工] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

/** 续约：body { ids: [...] }；一键续约就是把全部 id 一次提交 */
async function gameStaffRenew(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const ids = (Array.isArray(body && body.ids) ? body.ids : [body && body.id])
    .map((x) => String(x == null ? '' : x))
    .filter((x) => /^\d+$/.test(x));
  if (!ids.length) return json(400, { ok: false, message: '缺少员工 id' });
  try {
    const result = await manager.renewStaff(ids, guard.record.id);
    return json(200, {
      ok: true,
      message: `已提交 ${ids.length} 人续约`,
      staff: manager.staffView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[续约员工] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

/* ------------------------------ 宠物 ------------------------------ */

async function gamePet(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const view = manager.petView(guard.record.id);
  if (!view) return json(404, { ok: false, message: '暂无可用账号' });
  return json(200, { ok: true, ...view });
}

async function gamePetOpen(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    await manager.petOpen(guard.record.id);
    return json(200, { ok: true, message: '宠物状态已同步', pet: manager.petView(guard.record.id) });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

async function gamePetFeed(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.petFeed(guard.record.id);
    return json(200, {
      ok: true,
      message: result.cost ? `已喂食，消耗 ${result.cost} 金币` : '已喂食',
      pet: manager.petView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[宠物喂食] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gamePetDeploy(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const petId = Number(body && body.petId);
  if (!petId) return json(400, { ok: false, message: '缺少宠物 id' });
  try {
    await manager.petDeploy(petId, guard.record.id);
    return json(200, { ok: true, message: '已启用守护', pet: manager.petView(guard.record.id) });
  } catch (err) {
    manager.pushLog('fatal', `[宠物启用] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gamePetRecall(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    await manager.petRecall(guard.record.id);
    return json(200, { ok: true, message: '已收回宠物', pet: manager.petView(guard.record.id) });
  } catch (err) {
    manager.pushLog('fatal', `[宠物收回] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gamePetRecords(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.petRecords(guard.record.id);
    return json(200, {
      ok: true,
      message: `已刷新守护记录（${result.records.length} 条）`,
      pet: manager.petView(guard.record.id),
      result,
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/* ------------------------------ 好友 ------------------------------ */

async function gameProfile(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const view = manager.profileView(guard.record.id);
  if (!view) return json(404, { ok: false, message: '暂无可用账号' });
  return json(200, { ok: true, ...view });
}

/** 餐厅升级 / 升星 / 领任务奖励：都只在回包判定允许时放行 */
async function gameProfileAction(req, body, action) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const view = manager.profileView(guard.record.id);
  if (!view) return json(404, { ok: false, message: '暂无可用账号' });
  const rules = {
    'upgrade-level': { ok: view.canUpgrade, label: '餐厅升级', run: () => manager.upgradeLevel(guard.record.id) },
    'upgrade-star': { ok: view.canUpgradeStar, label: '餐厅升星', run: () => manager.upgradeStar(guard.record.id) },
    'share-claim': {
      ok: view.online && Boolean(view.shareTask) && !view.shareTask.claimed,
      label: '分享奖励',
      run: () => manager.claimShareReward(guard.record.id),
    },
    'task-claim': {
      ok: view.online, label: '任务领取',
      run: () => {
        const id = Number(body && body.taskId) || 0;
        const hit = [...(view.daily || []), ...(view.growth || [])].find((t) => Number(t.taskId) === id);
        if (!hit || !hit.claimable) throw new Error('该任务当前不可领取');
        return manager.claimTask(id, guard.record.id);
      },
    },
  };
  const rule = rules[action];
  if (!rule) return json(404, { ok: false, message: '未知操作' });
  if (!rule.ok) {
    return json(400, { ok: false, message: rule.label === '餐厅升级'
      ? `当前无法升级：${(view.upgradeBlockers || []).join('、') || '未达到升级条件'}`
      : (rule.label === '餐厅升星' ? '当前未满足升星条件'
        : (rule.label === '分享奖励' ? '分享奖励已领取' : '账号未在线')) });
  }
  try {
    const result = await rule.run();
    return json(200, { ok: true, message: `${rule.label}完成`, profile: manager.profileView(guard.record.id), result });
  } catch (err) {
    manager.pushLog('warn', `[${rule.label}] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gameDexClaim(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const familyId = Number(body && body.familyId) || 0;
  const all = Boolean(body && body.all);
  const stage = Number(body && body.stage) || 0;
  if (!familyId) return json(400, { ok: false, message: '缺少菜系 ID' });
  // 护栏：只许领「回包判定为可领取」的档位，避免绕过前端误发协议
  if (!all) {
    const dex = manager.dexView(guard.record.id);
    const g = dex && dex.groups.find((x) => Number(x.familyId) === familyId);
    const tier = g && g.tiers.find((t) => Number(t.stage) === stage);
    if (!tier || !tier.claimable) {
      return json(400, { ok: false, message: '该档位当前不可领取（未达成或已领取）' });
    }
  }
  try {
    const result = all
      ? await manager.dexClaimAll(familyId, guard.record.id)
      : await manager.dexClaim(stage, familyId, guard.record.id);
    const count = all ? result.count : result.stages.length;
    return json(200, {
      ok: true,
      message: count ? `已领取 ${count} 档图鉴奖励` : '当前没有可领取的图鉴奖励',
      dex: manager.dexView(guard.record.id),
      result,
    });
  } catch (err) {
    manager.pushLog('warn', `[图鉴领取] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gameDex(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const view = manager.dexView(guard.record.id);
  if (!view) return json(404, { ok: false, message: '暂无可用账号' });
  return json(200, { ok: true, ...view });
}

async function gameFriends(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const view = manager.friendView(guard.record.id);
  if (!view) return json(404, { ok: false, message: '暂无可用账号' });
  return json(200, { ok: true, ...view });
}

/** 主动向游戏重新拉取好友名单，并返回最新视图（好友页/员工页共用） */
async function gameFriendRefresh(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.refreshFriends(guard.record.id);
    return json(200, {
      ok: true,
      message: result.pushed
        ? `好友名单已同步（${result.friends.length} 位）`
        : '已请求好友名单，服务端未推送新数据',
      friends: manager.friendView(guard.record.id),
      result,
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/* ------------------------------ 邮件 / 公告 ------------------------------ */
function mailCacheView(record) {
  return {
    mails: Array.isArray(record && record.mails) ? record.mails : [],
    mailsAt: (record && record.mailsAt) || null,
    online: Boolean(record && record.running && record.status === 'online'),
  };
}

/** 读取缓存的邮件列表（首次点刷新才会向游戏拉取） */
async function gameMail(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const rec = gameStore.find(guard.record.id) || guard.record;
  return json(200, { ok: true, ...mailCacheView(rec) });
}

/** 向游戏重新拉取邮件列表：CSMailList */
async function gameMailRefresh(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const mails = await manager.refreshMails(guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    return json(200, {
      ok: true,
      message: `邮件已同步（${mails.length} 封）`,
      ...mailCacheView(rec),
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 领取邮件附件：CSDrawAttach {1: mailId} */
async function gameMailDraw(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const mailId = Number((body && body.mailId) || 0);
  if (!mailId) return json(400, { ok: false, message: '缺少邮件 ID' });
  try {
    const result = await manager.drawMailAttach(mailId, guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    const r = result.reward;
    const rewardText = r ? `（奖励：类型 ${r.type} / 编号 ${r.id} / 数量 ${r.count}）` : '';
    return json(200, {
      ok: true,
      message: `已领取邮件附件${rewardText}`,
      result,
      ...mailCacheView(rec),
      mails: result.mails || mailCacheView(rec).mails,
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 删除邮件：CSDelMail {1: mailId, 2: 0} */
async function gameMailDelete(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const mailId = Number((body && body.mailId) || 0);
  if (!mailId) return json(400, { ok: false, message: '缺少邮件 ID' });
  try {
    const result = await manager.delMail(mailId, guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    return json(200, {
      ok: true,
      message: '邮件已删除',
      ...mailCacheView(rec),
      mails: result.mails || mailCacheView(rec).mails,
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

function noticeCacheView(record) {
  return {
    notices: Array.isArray(record && record.notices) ? record.notices : [],
    noticesAt: (record && record.noticesAt) || null,
    online: Boolean(record && record.running && record.status === 'online'),
  };
}

/** 读取缓存的系统公告 */
async function gameNotice(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const rec = gameStore.find(guard.record.id) || guard.record;
  return json(200, { ok: true, ...noticeCacheView(rec) });
}

/** 向游戏重新拉取系统公告：CSNoticeList */
async function gameNoticeRefresh(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const notices = await manager.refreshNotices(guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    return json(200, {
      ok: true,
      message: `公告已同步（${notices.length} 条）`,
      ...noticeCacheView(rec),
      notices,
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/* ------------------------------ 活动（集拼图） ------------------------------ */

function activityPayload(record) {
  const view = activityLib.buildActivityView(record);
  return {
    ...view,
    inviteCat: activityLib.buildInviteCatView(record),
    inviterUid: String((record && record.uid) || ''),
    online: Boolean(record && record.running && record.status === 'online'),
  };
}

/** 读取缓存的活动列表（首次进页面或点刷新时才向游戏拉取） */
async function gameActivity(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const rec = gameStore.find(guard.record.id) || guard.record;
  return json(200, { ok: true, ...activityPayload(rec) });
}

/** 向游戏重新拉活动列表：CSActivityList */
async function gameActivityRefresh(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.refreshActivities(guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    const count = result && result.activities ? result.activities.length : 0;
    return json(200, { ok: true, message: `活动已同步（${count} 个）`, ...activityPayload(rec) });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 活动邀请记录：CSActivityInviteeList */
async function gameActivityInvitees(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const activityId = Number((body && body.activityId) || 0);
  if (!activityId) return json(400, { ok: false, message: '缺少活动 ID' });
  try {
    const result = await manager.activityInvitees(activityId, guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    return json(200, {
      ok: true,
      message: `邀请记录已同步（${result.invitees.length} 位）`,
      activityId,
      ...activityPayload(rec),
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 领取活动档位奖励：CSActivityClaim */
async function gameActivityClaim(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const activityId = Number((body && body.activityId) || 0);
  const stageId = Number((body && body.stageId) || 0);
  if (!activityId || !stageId) return json(400, { ok: false, message: '缺少活动或档位 ID' });
  try {
    const result = await manager.claimActivityStage(activityId, stageId, guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    const rewards = (result.rewards || []).map((r) => activityLib.rewardMeta(r));
    const rewardText = rewards.length
      ? `：${rewards.map((r) => `${r.name} ×${r.count}`).join('、')}`
      : '';
    return json(200, {
      ok: true,
      message: `已领取第 ${stageId} 档奖励${rewardText}`,
      result,
      rewards,
      ...activityPayload(rec),
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 领取邀请小橘猫档位奖励：复用任务领取 CSTaskClaim */
async function gameInviteCatClaim(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const taskId = Number((body && body.taskId) || 0);
  if (!taskId) return json(400, { ok: false, message: '缺少任务 ID' });
  try {
    const result = await manager.claimTask(taskId, guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    const rewards = (result.rewards || []).map((r) => activityLib.rewardMeta(r));
    const rewardText = rewards.length
      ? `：${rewards.map((r) => `${r.name} ×${r.count}`).join('、')}`
      : '';
    return json(200, {
      ok: true,
      message: `已领取邀请奖励${rewardText}`,
      result,
      rewards,
      ...activityPayload(rec),
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 重新同步邀请小橘猫任务（复用 CSTaskDef/CSTaskList） */
async function gameInviteCatRefresh(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.refreshTasks(guard.record.id);
    const rec = gameStore.find(guard.record.id) || guard.record;
    return json(200, { ok: true, message: '邀请任务已同步', result, ...activityPayload(rec) });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 只读好友名片：CSFriendCard，不进场景、不产生互动 */
async function gameFriendCard(req, body, query) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const uid = String((query && query.get('uid')) || (body && body.uid) || '').trim();
  if (!/^\d+$/.test(uid)) return json(400, { ok: false, message: '缺少好友 uid' });
  try {
    const card = await manager.friendCard(uid, guard.record.id);
    const view = manager.friendView(guard.record.id);
    const hit = ((view && view.friends) || []).find((f) => String(f.uid) === String(uid)) || null;
    return json(200, { ok: true, card, friend: hit });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 重新同步任务定义与任务状态（任务名/分组以服务端为准） */
async function gameTasksRefresh(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.refreshTasks(guard.record.id);
    return json(200, {
      ok: true,
      message: `任务已同步（定义 ${result.defs} 条，状态 ${result.states} 条）`,
      result,
      profile: manager.profileView(guard.record.id),
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

async function gameFriendRecords(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  try {
    const result = await manager.socialRecords(guard.record.id);
    return json(200, {
      ok: true,
      message: `已刷新访问记录（${result.entries.length} 条）`,
      friends: manager.friendView(guard.record.id),
      result,
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

async function gameFriendSteal(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const uid = String((body && body.uid) || '').trim();
  if (!/^\d+$/.test(uid)) return json(400, { ok: false, message: '缺少好友 uid' });
  try {
    const result = await manager.stealStart(uid, guard.record.id);
    if (result.failed) {
      return json(400, {
        ok: false,
        message: result.dishes ? '偷师失败（可能已学会该菜或不在可偷时间）' : '该好友当前没有可偷师的菜品',
        result,
      });
    }
    return json(200, { ok: true, message: '已开始偷师', result });
  } catch (err) {
    manager.pushLog('fatal', `[偷师] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gameFriendMooch(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const uid = String((body && body.uid) || '').trim();
  if (!/^\d+$/.test(uid)) return json(400, { ok: false, message: '缺少好友 uid' });
  try {
    const result = await manager.mooch(uid, guard.record.id);
    return json(result.ok ? 200 : 400, {
      ok: result.ok,
      message: result.ok ? `蹭饭成功，获得 ${result.coin} 金币` : `蹭饭未成功（服务端原因码 ${result.reason}）`,
      result,
    });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

async function gameFriendExpose(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const uid = String((body && body.uid) || '').trim();
  if (!/^\d+$/.test(uid)) return json(400, { ok: false, message: '缺少好友 uid' });
  try {
    const result = await manager.stealExpose(uid, guard.record.id);
    if (!result.ok) {
      return json(400, {
        ok: false,
        message: result.ntf === false
          ? '揭发未成功：游戏没有返回揭发结果'
          : `揭发未成功（受理码 ${result.resCode}，原因码 ${result.reason}）`,
        result,
      });
    }
    return json(200, {
      ok: true,
      message: result.hits
        ? `已揭发 ${result.hits} 人，追回 ${result.coin} 金币`
        : '已揭发（该好友餐厅当前没人偷取）',
      result,
    });
  } catch (err) {
    manager.pushLog('fatal', `[揭发] 失败：${err.message}`);
    return json(400, { ok: false, message: err.message });
  }
}

async function gameList(req) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const scope = gameScope(guard.account);
  const active = pickScopedRecord(guard.account);
  const ownerLabel = (ownerId) => {
    if (!ownerId) return '未归属';
    const owner = store.findById(ownerId);
    return owner ? owner.email : '已删除的网页账号';
  };
  const items = scope.map((item) => {
    const view = gameStore.publicView(item);
    return {
      ...view,
      ownerEmail: guard.account.role === 'admin' ? ownerLabel(item.ownerId) : '',
      active: Boolean(active && item.id === active.id),
    };
  });
  return json(200, {
    ok: true,
    items,
    activeId: active ? active.id : null,
    scope: guard.account.role === 'admin' ? 'all' : 'self',
    canManageOwners: guard.account.role === 'admin',
  });
}

/** 切换当前查看的游戏账号（只影响自己的网页账号） */
async function gameActive(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const id = String((body && body.id) || '');
  const target = gameScope(guard.account).find((item) => item.id === id);
  if (!target) return json(404, { ok: false, message: '账号不存在或不在你的名下' });
  await store.setActiveGameAccount(guard.account, target.id);
  manager.pushLog('normal', `已切换到游戏账号${target.name}`, 'account');
  return json(200, {
    ok: true,
    message: `已切换到「${target.name}」`,
    activeId: target.id,
    account: gameStore.publicView(target),
  });
}

/** 从粘贴内容里提取 code：支持纯 code、code=xxx、或含 code= 的完整回调链接 */
function extractCode(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const fromQuery = text.match(/(?:^|[?&#])code=([^&\s#]+)/i);
  if (fromQuery) return decodeURIComponent(fromQuery[1]);
  return text;
}

function normalizeGameInput(body) {
  const name = String(body.name || '').trim();
  const qq = String(body.qq || '').trim();
  // 三值来自 QQMiniCode 抓包工具：token（32 位十六进制登录票据）/ account_value（32 位十六进制）/ hash_key（数字）
  // 兼容旧字段名 code / accountValue / hashKey；token 内部映射到一次性凭证 code 路径
  const token = String(body.token ?? body.code ?? '').trim();
  const accountValue = String(body.account_value ?? body.accountValue ?? '').trim().toUpperCase();
  const hashKey = String(body.hash_key ?? body.hashKey ?? '').trim();

  if (name.length < 2 || name.length > 32) return { error: '账号名称需 2-32 个字符' };
  if (qq && !/^\d{5,12}$/.test(qq)) return { error: 'QQ 号需为 5-12 位数字' };
  if (token && !/^[0-9A-Fa-f]{32}$/.test(token)) return { error: 'token 需为 32 位十六进制字符' };
  if (accountValue && !/^[0-9A-F]{32}$/.test(accountValue)) return { error: 'account_value 需为 32 位十六进制字符' };
  if (hashKey && !/^\d{6,20}$/.test(hashKey)) return { error: 'hash_key 需为 6-20 位数字' };

  return { value: { name, qq, token, accountValue, hashKey } };
}

async function gameCreate(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const parsed = normalizeGameInput(body || {});
  if (parsed.error) return json(400, { ok: false, message: parsed.error });
  const { value } = parsed;
  if (!value.token) return json(400, { ok: false, message: '请填入 token（32 位十六进制登录票据）' });
  if (!value.accountValue) return json(400, { ok: false, message: '请填入 account_value（32 位十六进制）' });
  if (!value.hashKey) return json(400, { ok: false, message: '请填入 hash_key（数字）' });
  if (gameStore.findByAccountValue(value.accountValue)) {
    return json(409, { ok: false, message: '该 account_value 已添加过游戏账号' });
  }

  // 归属：管理员可以指定给某个网页账号，其他人只能建在自己名下
  let ownerId = guard.account.id;
  const wantedOwner = String((body && body.ownerId) || '');
  if (wantedOwner && guard.account.role === 'admin') {
    const owner = store.findById(wantedOwner);
    if (!owner) return json(400, { ok: false, message: '指定的网页账号不存在' });
    ownerId = owner.id;
  }

  const record = gameStore.create({
    name: value.name,
    qq: value.qq,
    accountValue: value.accountValue,
    hashKey: value.hashKey,
    // 32 位票据与旧「登录 Code」同一入口：首次连接 CSGetAccount 换长期凭证
    code: value.token,
    ownerId,
  });
  manager.pushLog('normal', `已添加游戏账号${record.name}`, 'account');
  return json(201, { ok: true, message: '游戏账号已添加', account: gameStore.publicView(record) });
}

async function gameUpdate(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const scope = gameScope(guard.account);
  const record = scope.find((item) => item.id === String((body && body.id) || ''));
  if (!record) return json(404, { ok: false, message: '账号不存在或不在你的名下' });
  const parsed = normalizeGameInput({ ...(body || {}), name: (body && body.name) || record.name });
  if (parsed.error) return json(400, { ok: false, message: parsed.error });

  const { value } = parsed;
  const patch = {
    name: value.name,
    qq: value.qq,
    // 留空表示沿用现有凭证
    code: value.token || '',
  };
  if (value.accountValue) patch.accountValue = value.accountValue;
  if (value.hashKey) patch.hashKey = value.hashKey;
  const wantedOwner = String((body && body.ownerId) || '');
  if (wantedOwner && guard.account.role === 'admin') {
    const owner = store.findById(wantedOwner);
    if (!owner) return json(400, { ok: false, message: '指定的网页账号不存在' });
    patch.ownerId = owner.id;
  }

  const next = gameStore.update(record.id, patch);

  // 修改后如果正在运行或提交了新 token，自动重连/启动让新凭证立即生效
  if (next.running || value.token) {
    try {
      const session = manager.ensureSession(next);
      if (next.running) session.stop('配置已更新，准备重连');
      await manager.start(next.id);
    } catch (err) {
      return json(200, { ok: true, started: false, message: `已保存，但启动失败：${err.message}`, account: gameStore.publicView(gameStore.find(next.id)) });
    }
  }
  manager.pushLog('normal', `游戏账号${record.name}配置已更新`, 'account');
  return json(200, { ok: true, started: Boolean(next.running || value.token), message: value.token ? '账号已更新并上线' : '账号已更新', account: gameStore.publicView(gameStore.find(next.id)) });
}

/* --------------------------- 协议端通道（预留接口） --------------------------- */

/** 读取协议端配置（不回显令牌明文） */
async function gameProviderGet(req) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  return json(200, { ok: true, provider: gameProvider.publicConfig() });
}

/** 保存协议端配置 */
async function gameProviderSave(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const baseUrl = String((body && body.baseUrl) || '').trim();
  if (!baseUrl) return json(400, { ok: false, message: '协议端地址不能为空' });
  if (!/^https?:\/\//i.test(baseUrl)) return json(400, { ok: false, message: '协议端地址需以 http:// 或 https:// 开头' });
  try {
    return json(200, { ok: true, message: '协议端配置已保存', provider: gameProvider.saveConfig(body || {}) });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 测试协议端连通性 */
async function gameProviderTest(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const override = {};
  if (body && body.baseUrl) override.baseUrl = String(body.baseUrl).trim().replace(/\/+$/, '');
  if (body && typeof body.accessToken === 'string' && body.accessToken.trim()) override.accessToken = body.accessToken.trim();
  try {
    const result = await gameProvider.test(override);
    return json(200, { ok: true, result });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 用协议端给某个账号换新 code（一次性，用完即弃） */
async function gameRefreshCode(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const record = gameScope(guard.account).find((item) => item.id === String((body && body.id) || ''));
  if (!record) return json(404, { ok: false, message: '账号不存在或不在你的名下' });
  const qq = String((body && body.qq) || record.qq || '').trim();
  if (!qq) return json(400, { ok: false, message: '该账号没有绑定 QQ 号，无法向协议端取 Code' });
  try {
    const code = await gameProvider.fetchCode(qq);
    gameStore.update(record.id, { code, qq });
    manager.pushLog('normal', `已为${record.name}取到新的登录 Code`, 'account');
    return json(200, { ok: true, message: '已取到新 Code，启动时将自动使用', account: gameStore.publicView(gameStore.find(record.id)) });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

async function gameDelete(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const record = gameScope(guard.account).find((item) => item.id === String((body && body.id) || ''));
  if (!record) return json(404, { ok: false, message: '账号不存在或不在你的名下' });

  // 先记下哪些网页账号把「当前游戏账号」指向了它，删完要清掉这些悬空指针，
  // 否则这些账号下次读资源时会一直去查一个已经不存在的 id
  const pointing = store.all().filter((item) => item && item.activeGameAccountId === record.id);

  manager.remove(record.id);
  automation.forget(record.id);

  for (const item of pointing) {
    item.activeGameAccountId = null;
    await store.updateAccount(item);
  }

  manager.pushLog('normal', `已删除游戏账号${record.name}`, 'account');
  return json(200, {
    ok: true,
    message: `已删除游戏账号「${record.name}」`,
    // 名下已无游戏账号时告诉前端：主页必须立刻清空残留数据，不能继续显示已删账号的头像和资源
    remaining: gameScope(guard.account).length,
  });
}

async function gameStart(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const record = gameScope(guard.account).find((item) => item.id === String((body && body.id) || ''));
  if (!record) return json(404, { ok: false, message: '账号不存在或不在你的名下' });
  try {
    const snapshot = await manager.start(record.id);
    return json(200, { ok: true, account: snapshot });
  } catch (err) {
    return json(400, { ok: false, message: err.message, account: gameStore.publicView(gameStore.find(record.id)) });
  }
}

async function gameStop(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const record = gameScope(guard.account).find((item) => item.id === String((body && body.id) || ''));
  if (!record) return json(404, { ok: false, message: '账号不存在或不在你的名下' });
  const account = manager.stop(record.id);
  return json(200, { ok: true, message: `已停止「${record.name}」`, account });
}

/* --------------------------- 自动化设置 --------------------------- */

/** 当前查看的游戏账号的自动化配置（含默认值、范围、最近一次检测） */
async function gameSettings(req) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  return json(200, {
    ok: true,
    accountId: guard.record.id,
    accountName: guard.record.name || '',
    online: guard.record.status === 'online',
    tasks: automation.TASKS.map((t) => ({
      ...t,
      defaultText: automation.fmtMinutes(t.defaultMinutes),
      minText: automation.fmtMinutes(t.minMinutes),
      maxText: automation.fmtMinutes(t.maxMinutes),
    })),
    settings: automation.settingsOf(guard.record.id),
    strategyFields: automation.STRATEGY_FIELDS,
    strategy: automation.strategyOf(guard.record.id),
  });
}

/** 保存单项：{ key, enabled?, intervalMinutes? }，改完立即生效 */
async function gameSettingsUpdate(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const key = String((body && body.key) || '');
  try {
    const settings = automation.updateSetting(guard.record.id, key, {
      enabled: body && body.enabled,
      intervalMinutes: body && body.intervalMinutes,
    });
    return json(200, { ok: true, settings });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 保存策略参数：{ patch: { 字段名: 值 } }，逐项校验范围，未知字段忽略 */
async function gameStrategyUpdate(req, body) {
  const guard = gameGuard(req);
  if (guard.error) return guard.error;
  const patch = body && body.patch;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return json(400, { ok: false, message: '策略参数格式错误' });
  }
  try {
    const strategy = automation.updateStrategy(guard.record.id, patch);
    return json(200, { ok: true, strategy });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

/** 通知提醒：读取当前绑定状态（API Key 只回显后 4 位） */
async function notifyInfo(req) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  return json(200, { ok: true, ...notify.publicView() });
}

/** 通知提醒：保存 API Key / 标题 / 内容；保存后可用「测试发送」验证 */
async function notifyUpdate(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  const cfg = notify.loadConfig();
  const patch = body || {};
  if (patch.apiKey !== undefined) cfg.apiKey = String(patch.apiKey || '').trim();
  if (patch.title !== undefined) cfg.title = String(patch.title || '').trim();
  if (patch.content !== undefined) cfg.content = String(patch.content || '').trim();
  const saved = notify.saveConfig(cfg);
  return json(200, { ok: true, message: '通知设置已保存', ...notify.publicView() });
}

/** 通知提醒：测试发送（用当前标题/内容向绑定 QQ 推一条） */
async function notifyTest(req) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  if (!notify.isBound()) return json(400, { ok: false, message: '尚未绑定 API Key' });
  const result = await notify.testSend();
  if (result.sent) return json(200, { ok: true, message: '测试通知已发送', msgId: result.msgId });
  return json(400, { ok: false, message: `发送失败：${result.reason}` });
}

/** 读取当前游戏客户端版本设置（全局生效） */
async function gameVersionInfo(req) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  return json(200, { ok: true, ...gameVersion.getConfig() });
}

/** 手动修改游戏客户端版本：{ version: "1.169.888.1" }，重启账号后生效 */
async function gameVersionUpdate(req, body) {
  const guard = userGuard(req);
  if (guard.error) return guard.error;
  try {
    const saved = gameVersion.setVersion(body && body.version);
    manager.pushLog('normal', `游戏版本已设为 ${saved.version}`, 'settings');
    return json(200, { ok: true, message: `游戏版本已保存为 ${saved.version}`, ...saved });
  } catch (err) {
    return json(400, { ok: false, message: err.message });
  }
}

module.exports = {
  captcha,
  register,
  login,
  me,
  logout,
  accountSecurity,
  accountPassword,
  accountVerifyMode,
  accountRedeem,
  appSession,
  appSessionRotate,
  appGameToken,
  appPush,
  verifyCardKey,
  renew,
  adminListCardKeys,
  adminGenerateCardKeys,
  adminDeleteCardKeys,
  listAccounts,
  adminResetPassword,
  adminBanAccount,
  adminSetRole,
  adminDeleteAccounts,
  redeemCardKey,
  gameResources,
  gameActive,
  gameShop,
  gameShopRefresh,
  gameShopBuy,
  gameBigEaterUse,
  gameDishMenu,
  gameDishClear,
  gameDishRemove,
  gameDishStock,
  gameDishAuto,
  gameStaff,
  gameStaffHire,
  gameStaffJob,
  gameStaffDismiss,
  gameStaffRenew,
  gamePet,
  gamePetOpen,
  gamePetFeed,
  gamePetDeploy,
  gamePetRecall,
  gamePetRecords,
  gameDex,
  gameDexClaim,
  gameProfile,
  gameProfileAction,
  gameFriends,
  gameFriendRefresh,
  gameFriendCard,
  gameTasksRefresh,
  gameMail,
  gameMailRefresh,
  gameMailDraw,
  gameMailDelete,
  gameNotice,
  gameNoticeRefresh,
  gameActivity,
  gameActivityRefresh,
  gameActivityInvitees,
  gameActivityClaim,
  gameInviteCatClaim,
  gameInviteCatRefresh,
  gameFriendRecords,
  gameFriendSteal,
  gameFriendExpose,
  gameFriendMooch,
  gameList,
  gameCreate,
  gameUpdate,
  gameDelete,
  gameStart,
  gameStop,
  gameProviderGet,
  gameProviderSave,
  gameProviderTest,
  gameRefreshCode,
  gameSettings,
  gameSettingsUpdate,
  gameStrategyUpdate,
  gameVersionInfo,
  gameVersionUpdate,
  notifyInfo,
  notifyUpdate,
  notifyTest,
};
