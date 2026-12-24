'use strict';

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const api = require('./api');

const PORT = Number(process.env.PORT || 3010);
const HOST = process.env.HOST || '0.0.0.0';
const HTTPS_ENABLED = process.env.HTTPS === '1';
const CERT_DIR = path.join(__dirname, '..', 'certs');
const WEB_ROOT = path.join(__dirname, '..', 'web');
const DIST_DIR = path.join(WEB_ROOT, 'dist');
const PROJECT_ROOT = path.join(__dirname, '..');
const CAIPU_DIR = path.join(PROJECT_ROOT, 'picture', 'caipu');
const PET_DIR = path.join(path.dirname(CAIPU_DIR), 'pet');
const DEX_DIR = path.join(path.dirname(CAIPU_DIR), 'dex');
const ITEM_DIR = path.join(PROJECT_ROOT, 'picture', 'item');
const ACTIVITY_DIR = path.join(PROJECT_ROOT, 'picture', 'activity');
const WEB_DIR = fs.existsSync(DIST_DIR) ? DIST_DIR : WEB_ROOT;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** 图鉴奖励图标：/dex/<file>.png → picture/dex/ */
function serveDex(req, res, pathname) {
  return servePicture(req, res, pathname, '/dex/', DEX_DIR);
}

/** 宠物图标：/pet/<file>.png → picture/pet/ */
function servePet(req, res, pathname) {
  return servePicture(req, res, pathname, '/pet/', PET_DIR);
}

/** 菜谱图标：/caipu/<dishId>.png → picture/caipu/ */
function serveCaipu(req, res, pathname) {
  return servePicture(req, res, pathname, '/caipu/', CAIPU_DIR);
}

/** 道具图标：/item/<itemId>.png → picture/item/ */
function serveItem(req, res, pathname) {
  return servePicture(req, res, pathname, '/item/', ITEM_DIR);
}

/** 活动贴图：/activity/<file>.png → picture/activity/ */
function serveActivity(req, res, pathname) {
  return servePicture(req, res, pathname, '/activity/', ACTIVITY_DIR);
}

function servePicture(req, res, pathname, prefix, dir) {
  const name = decodeURIComponent(pathname.slice(prefix.length));
  if (!/^[A-Za-z0-9_-]+\.(png|webp|jpg|jpeg)$/i.test(name)) {
    return sendJson(res, 400, { ok: false, message: '文件名不合法' });
  }
  const target = path.resolve(dir, name);
  if (!target.startsWith(dir + path.sep)) {
    return sendJson(res, 403, { ok: false, message: '禁止访问' });
  }
  fs.stat(target, (error, stat) => {
    if (error || !stat.isFile()) {
      return sendJson(res, 404, { ok: false, message: '图标不存在' });
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=86400',
    });
    fs.createReadStream(target).pipe(res);
  });
}

function serveStatic(req, res, pathname) {
  let relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  relative = relative.replace(/^\/+/, '');
  const target = path.resolve(WEB_DIR, relative);
  if (!target.startsWith(WEB_DIR + path.sep) && target !== WEB_DIR) {
    return sendJson(res, 403, { ok: false, message: '禁止访问' });
  }
  fs.stat(target, (error, stat) => {
    if (error || !stat.isFile()) {
      return sendJson(res, 404, { ok: false, message: '页面不存在' });
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(target).pipe(res);
  });
}

const routes = [
  ['GET', '/api/auth/captcha', api.captcha],
  ['POST', '/api/auth/register', api.register],
  ['POST', '/api/auth/login', api.login],
  ['GET', '/api/auth/me', api.me],
  ['POST', '/api/auth/logout', api.logout],
  ['GET', '/api/account/security', api.accountSecurity],
  ['POST', '/api/account/password', api.accountPassword],
  ['POST', '/api/account/verify-mode', api.accountVerifyMode],
  ['POST', '/api/account/redeem', api.accountRedeem],
  ['GET', '/api/app/session', api.appSession],
  ['POST', '/api/app/session/rotate', api.appSessionRotate],
  ['GET', '/api/app/token', api.appGameToken],
  ['POST', '/api/app/push', api.appPush],
  ['POST', '/api/card-keys/verify', api.verifyCardKey],
  ['POST', '/api/card-keys/redeem', api.redeemCardKey],
  ['POST', '/api/license/renew', api.renew],
  ['GET', '/api/admin/card-keys', api.adminListCardKeys],
  ['POST', '/api/admin/card-keys/generate', api.adminGenerateCardKeys],
  ['POST', '/api/admin/card-keys/delete', api.adminDeleteCardKeys],
  ['GET', '/api/accounts', api.listAccounts],
  ['GET', '/api/admin/accounts', api.listAccounts],
  ['GET', '/api/game/resources', api.gameResources],
  ['POST', '/api/game/active', api.gameActive],
  ['GET', '/api/game/shop', api.gameShop],
  ['POST', '/api/game/shop/refresh', api.gameShopRefresh],
  ['POST', '/api/game/shop/buy', api.gameShopBuy],
  ['POST', '/api/game/bigeater/use', api.gameBigEaterUse],
  ['GET', '/api/game/dish/menu', api.gameDishMenu],
  ['POST', '/api/game/dish/clear', api.gameDishClear],
  ['POST', '/api/game/dish/remove', api.gameDishRemove],
  ['POST', '/api/game/dish/stock', api.gameDishStock],
  ['POST', '/api/game/dish/auto', api.gameDishAuto],
  ['GET', '/api/game/staff', api.gameStaff],
  ['POST', '/api/game/staff/hire', api.gameStaffHire],
  ['POST', '/api/game/staff/job', api.gameStaffJob],
  ['POST', '/api/game/staff/dismiss', api.gameStaffDismiss],
  ['POST', '/api/game/staff/renew', api.gameStaffRenew],
  ['GET', '/api/game/pet', api.gamePet],
  ['POST', '/api/game/pet/open', api.gamePetOpen],
  ['POST', '/api/game/pet/feed', api.gamePetFeed],
  ['POST', '/api/game/pet/deploy', api.gamePetDeploy],
  ['POST', '/api/game/pet/recall', api.gamePetRecall],
  ['POST', '/api/game/pet/records', api.gamePetRecords],
  ['GET', '/api/game/dex', api.gameDex],
  ['POST', '/api/game/dex/claim', api.gameDexClaim],
  ['GET', '/api/game/profile', api.gameProfile],
  ['POST', '/api/game/profile/upgrade-level', (req, body) => api.gameProfileAction(req, body, 'upgrade-level')],
  ['POST', '/api/game/profile/upgrade-star', (req, body) => api.gameProfileAction(req, body, 'upgrade-star')],
  ['POST', '/api/game/profile/task-claim', (req, body) => api.gameProfileAction(req, body, 'task-claim')],
  ['POST', '/api/game/profile/share-claim', (req, body) => api.gameProfileAction(req, body, 'share-claim')],
  ['GET', '/api/game/friends', api.gameFriends],
  ['POST', '/api/game/friends/refresh', api.gameFriendRefresh],
  ['GET', '/api/game/friend/card', api.gameFriendCard],
  ['GET', '/api/game/mail', api.gameMail],
  ['POST', '/api/game/mail/refresh', api.gameMailRefresh],
  ['POST', '/api/game/mail/draw', (req, body) => api.gameMailDraw(req, body)],
  ['POST', '/api/game/mail/delete', (req, body) => api.gameMailDelete(req, body)],
  ['GET', '/api/game/notice', api.gameNotice],
  ['POST', '/api/game/notice/refresh', api.gameNoticeRefresh],
  ['GET', '/api/game/activity', api.gameActivity],
  ['POST', '/api/game/activity/refresh', api.gameActivityRefresh],
  ['POST', '/api/game/activity/invitees', (req, body) => api.gameActivityInvitees(req, body)],
  ['POST', '/api/game/activity/claim', (req, body) => api.gameActivityClaim(req, body)],
  ['POST', '/api/game/activity/invitecat/claim', (req, body) => api.gameInviteCatClaim(req, body)],
  ['POST', '/api/game/activity/invitecat/refresh', (req, body) => api.gameInviteCatRefresh(req, body)],
  ['POST', '/api/game/tasks/refresh', api.gameTasksRefresh],
  ['POST', '/api/game/friends/records', api.gameFriendRecords],
  ['POST', '/api/game/friend/steal', api.gameFriendSteal],
  ['POST', '/api/game/friend/expose', api.gameFriendExpose],
  ['POST', '/api/game/friend/mooch', api.gameFriendMooch],
  ['GET', '/api/game/accounts', api.gameList],
  ['POST', '/api/game/accounts', api.gameCreate],
  ['POST', '/api/game/accounts/update', api.gameUpdate],
  ['POST', '/api/game/accounts/delete', api.gameDelete],
  ['POST', '/api/game/accounts/start', api.gameStart],
  ['POST', '/api/game/accounts/stop', api.gameStop],
  ['GET', '/api/game/provider', api.gameProviderGet],
  ['POST', '/api/game/provider', api.gameProviderSave],
  ['POST', '/api/game/provider/test', api.gameProviderTest],
  ['POST', '/api/game/accounts/refresh-code', api.gameRefreshCode],
  ['GET', '/api/game/settings', api.gameSettings],
  ['POST', '/api/game/settings', api.gameSettingsUpdate],
  ['POST', '/api/game/strategy', api.gameStrategyUpdate],
  ['GET', '/api/game/version', api.gameVersionInfo],
  ['POST', '/api/game/version', api.gameVersionUpdate],
  ['GET', '/api/notify', api.notifyInfo],
  ['POST', '/api/notify', api.notifyUpdate],
  ['POST', '/api/notify/test', api.notifyTest],
  ['POST', '/api/admin/accounts/reset-password', api.adminResetPassword],
  ['POST', '/api/admin/accounts/ban', api.adminBanAccount],
  ['POST', '/api/admin/accounts/role', api.adminSetRole],
  ['POST', '/api/admin/accounts/delete', api.adminDeleteAccounts],
];

async function handleRequest(req, res) {
  const url = new URL(req.url, `${HTTPS_ENABLED ? 'https' : 'http'}://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  const route = routes.find(([method, routePath]) => method === req.method && routePath === pathname);
  if (route) {
    try {
      const body = req.method === 'POST' ? await readBody(req) : {};
      const result = await route[2](req, body, url.searchParams);
      return sendJson(res, result.status, result.body);
    } catch (error) {
      console.error('[api]', pathname, error);
      return sendJson(res, 400, { ok: false, message: error.message || '请求处理失败' });
    }
  }

  if (pathname.startsWith('/api/')) {
    return sendJson(res, 404, { ok: false, message: '接口不存在' });
  }

  if (pathname.startsWith('/caipu/')) return serveCaipu(req, res, pathname);
  if (pathname.startsWith('/pet/')) return servePet(req, res, pathname);
  if (pathname.startsWith('/dex/')) return serveDex(req, res, pathname);
  if (pathname.startsWith('/item/')) return serveItem(req, res, pathname);
  if (pathname.startsWith('/activity/')) return serveActivity(req, res, pathname);

  return serveStatic(req, res, pathname);
}

if (HTTPS_ENABLED) {
  const keyPath = path.join(CERT_DIR, 'key.pem');
  const certPath = path.join(CERT_DIR, 'cert.pem');
  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    console.error('HTTPS 证书缺失：请将 key.pem 与 cert.pem 放入 certs/ 目录');
    process.exit(1);
  }
}

const activeServer = HTTPS_ENABLED
  ? https.createServer({ key: fs.readFileSync(path.join(CERT_DIR, 'key.pem')), cert: fs.readFileSync(path.join(CERT_DIR, 'cert.pem')) }, handleRequest)
  : http.createServer(handleRequest);

activeServer.listen(PORT, HOST, () => {
  const scheme = HTTPS_ENABLED ? 'https' : 'http';
  console.log(`QQ经典餐厅管理台已启动：${scheme}://localhost:${PORT}`);
  console.log(`监听地址：${HOST}:${PORT}（局域网可用本机 IP 访问）`);
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === 'IPv4' && !address.internal) {
        console.log(`局域网访问地址：${scheme}://${address.address}:${PORT}  [${name}]`);
      }
    }
  }
  console.log(`账号存储文件：${path.join(require('./paths').dataDir(), 'accounts.json')}`);

  // 把上次处于运行中的游戏账号重新拉起来
  require('./game/manager').bootAutoStart().catch((err) => {
    console.log(`游戏账号恢复失败：${err.message}`);
  });
  // 自动化设置调度（每 15 秒检查一次到点的功能）
  require('./game/automation').start();
});

activeServer.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被其他进程占用，服务启动失败。请先停止占用该端口的服务（如 stop.bat），或通过 PORT 环境变量换一个端口。`);
  } else {
    console.error(`服务启动失败：${err && err.message ? err.message : err}`);
  }
  process.exit(1);
});
