// 从游戏缓存导出宠物图标：picture/pet/icon.png
const fs = require('fs');
const path = require('path');

const DIR = 'C:/Users/17937/AppData/Roaming/QQEX/miniapp/fs/2330940045/1112458959/usr/gamecaches/pet';
const OUT = 'C:/Users/17937/Desktop/qq-restaurant-bot/picture/pet';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decodeUuid(uuid) {
  if (uuid.length !== 22) return uuid;
  let out = uuid[0] + uuid[1];
  for (let i = 2; i < 22; i += 2) {
    const lhs = B64.indexOf(uuid[i]);
    const rhs = B64.indexOf(uuid[i + 1]);
    out += (lhs >> 2).toString(16);
    out += (((lhs & 3) << 2) | (rhs >> 4)).toString(16);
    out += (rhs & 0xf).toString(16);
  }
  return out;
}

const manifests = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
let best = null;
for (const f of manifests) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    const n = Object.keys(j.paths || {}).length;
    if (!best || n > best.n) best = { n, j, f };
  } catch { /* skip */ }
}
if (!best) throw new Error('没有可用的宠物包 manifest');
console.log('使用 manifest', best.f, '资源数', best.n);

const target = '1/icon/icon';
let idx = -1;
for (const [k, v] of Object.entries(best.j.paths)) {
  if (v[0] === target) idx = Number(k);
}
if (idx < 0) throw new Error('未找到图标资源 ' + target);
const uuid = decodeUuid(best.j.uuids[idx] || '');
const sub = path.join(DIR, uuid.slice(0, 2));
const hit = fs.existsSync(sub) ? fs.readdirSync(sub).find((f) => f.startsWith(uuid)) : null;
if (!hit) throw new Error('本地缓存缺图标文件 ' + uuid);

fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(path.join(sub, hit), path.join(OUT, 'icon.png'));
console.log('已导出 picture/pet/icon.png ←', hit, fs.statSync(path.join(OUT, 'icon.png')).size, 'bytes');
