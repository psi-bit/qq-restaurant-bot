'use strict';

const fs = require('node:fs');
const path = require('node:path');
// 按需加载：nodemailer 是服务端唯一的第三方运行时依赖。
// GitHub 源码包/zip 直接解压启动时没有 node_modules，不能在模块顶层 require，
// 否则即使没启用邮件功能也会让整个管理台起不来。
let driver;
function mailDriver() {
  if (driver !== undefined) return driver;
  try {
    driver = require('nodemailer');
  } catch {
    driver = null;
    console.error('[mail] 缺少 nodemailer，邮件验证码不可用：请在项目根目录执行 npm ci');
  }
  return driver;
}

const CONFIG_FILE = path.join(__dirname, '..', 'config', 'mail.json');

function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const enabled = parsed?.enabled === true || parsed?.enabled === 'true' || parsed?.enabled === 1;
    if (!parsed || !enabled) return null;
    parsed.smtp.host = String(parsed.smtp?.host || '').trim();
    parsed.smtp.user = String(parsed.smtp?.user || '').trim();
    parsed.smtp.pass = String(parsed.smtp?.pass || '').replace(/\s+/g, '');
    parsed.from = String(parsed.from || '').trim() || `QQ经典餐厅 <${parsed.smtp.user}>`;
    if (!parsed.smtp.host || !parsed.smtp.user || !parsed.smtp.pass) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 邮件功能是否真正可用（配置齐全 + 依赖已安装） */
function isAvailable() {
  return Boolean(loadConfig()) && Boolean(mailDriver());
}

function createTransport() {
  const config = loadConfig();
  const nodemailer = mailDriver();
  if (!config || !nodemailer) return null;
  return nodemailer.createTransport({
    host: config.smtp.host,
    port: Number(config.smtp.port || 465),
    secure: config.smtp.secure !== false,
    auth: {
      user: config.smtp.user,
      pass: config.smtp.pass,
    },
  });
}

async function sendCaptcha(to, code) {
  const config = loadConfig();
  if (!config) return { sent: false, reason: '未配置邮件' };
  const transport = createTransport();
  if (!transport) return { sent: false, reason: '邮件配置无效或缺少 nodemailer 依赖（请先执行 npm ci）' };

  const ttlMinutes = Math.round((config.captchaTtlMs || 5 * 60 * 1000) / 60000);
  const subject = config.subject || 'QQ经典餐厅智能助手 · 登录验证码';
  const text = `你的验证码是：${code}\n\n${ttlMinutes} 分钟内有效，请勿转发给他人。\n如果不是你本人操作，请忽略此邮件。`;
  const html = `
    <div style="font-family: -apple-system, 'Microsoft YaHei', sans-serif; max-width: 520px; margin: 0 auto; color: #1f2933;">
      <div style="border-bottom: 3px solid #d94f3d; padding-bottom: 12px; margin-bottom: 24px;">
        <strong style="font-size: 18px;">QQ经典餐厅智能助手</strong>
      </div>
      <p style="color: #4b5563;">你正在登录管理台，验证码如下：</p>
      <div style="font-size: 32px; letter-spacing: 8px; font-family: Consolas, monospace; font-weight: 700; padding: 18px 24px; border: 1px dashed #9ca3af; background: #fff7e6; margin: 18px 0;">${code}</div>
      <p style="color: #6b7280; font-size: 13px;">${ttlMinutes} 分钟内有效，请勿转发给他人。若非本人操作请忽略。</p>
    </div>
  `;

  try {
    await transport.sendMail({
      from: config.from,
      to,
      subject,
      text,
      html,
    });
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error.message };
  }
}

module.exports = { loadConfig, isAvailable, sendCaptcha };
