'use strict';

const fs = require('node:fs');
const path = require('node:path');
const nodemailer = require('nodemailer');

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

function createTransport() {
  const config = loadConfig();
  if (!config) return null;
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
  if (!transport) return { sent: false, reason: '邮件配置无效' };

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

module.exports = { loadConfig, sendCaptcha };
