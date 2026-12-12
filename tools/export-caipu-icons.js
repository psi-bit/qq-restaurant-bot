// 把菜谱图标从游戏缓存（或 CDN）导出到 picture/caipu/<dishId>.png
const fs = require('fs');
const path = require('path');

const CACHE_DIR = 'C:/Users/17937/AppData/Roaming/QQEX/miniapp/fs/2330940045/1112458959/usr/gamecaches';
const MANIFEST = path.join(CACHE_DIR, 'dish', '179580059722687.json');
const CACHE_LIST = path.join(CACHE_DIR, 'cacheList.json');
const OUT = 'C:/Users/17937/Desktop/qq-restaurant-bot/picture/caipu';
// cacheList 里的本地路径是相对账号目录的，这里换成绝对路径
const ACCOUNT_ROOT = path.resolve(CACHE_DIR, '..', '..');
const CDN = 'https://ctdown.moe.qq.com/ct-release/bundle/remote/dish/native';

const BASE64_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_VALUES = (() => {
  const v = new Array(128).fill(-1);
  for (let i = 0; i < BASE64_KEYS.length; i += 1) v[BASE64_KEYS.charCodeAt(i)] = i;
  return v;
})();

/** Cocos 的 22 位压缩 uuid → 36 位带连字符形式 */
function expandUuid(uuid) {
  if (!uuid || uuid.length !== 22) return uuid || '';
  const hex = [uuid[0], uuid[1]];
  for (let i = 2; i < 22; i += 2) {
    const lhs = B64_VALUES[uuid.charCodeAt(i)];
    const rhs = B64_VALUES[uuid.charCodeAt(i + 1)];
    hex.push((lhs >> 2).toString(16));
    hex.push((((lhs & 3) << 2) | (rhs >> 4)).toString(16));
    hex.push((rhs & 0xf).toString(16));
  }
  const h = hex.join('');
  if (h.length !== 32) return uuid;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 从 URL 里取 uuid，去掉版本 hash 后缀 */
function uuidFromUrl(url) {
  const m = url.match(/\/native\/[^/]+\/([^/]+?)(?:\.[0-9a-f]+)?\.(?:png|jpg|webp)$/i);
  return m ? m[1].toLowerCase() : '';
}

fs.mkdirSync(OUT, { recursive: true });

// 1) manifest：index → { name, uuid }
const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const uuids = manifest.uuids || {};
const paths = manifest.paths || {};
const byName = new Map();
for (const key of Object.keys(paths)) {
  const entry = paths[key];
  const name = Array.isArray(entry) ? entry[0] : null;
  const uuid = uuids[key];
  if (name && uuid) byName.set(name, uuid);
}
console.log('manifest 资源数', byName.size);

// 2) cacheList：URL → 本地文件
const cache = JSON.parse(fs.readFileSync(CACHE_LIST, 'utf8'));
const files = cache.files || {};
const localByUuid = new Map();
for (const url of Object.keys(files)) {
  if (!/\/dish\/native\//.test(url)) continue;
  const uuid = uuidFromUrl(url);
  if (!uuid) continue;
  const qqfile = files[url].url || '';
  const local = path.resolve(ACCOUNT_ROOT, qqfile.replace(/^qqfile:\/\//, ''));
  localByUuid.set(uuid, local);
}
console.log('缓存中 dish 图标', localByUuid.size);

// 3) 菜谱表：icon_path → dish_id
const dishes = JSON.parse(fs.readFileSync('C:/Users/17937/Desktop/qq-restaurant-bot/server/game/data/ResDish.json', 'utf8'));

let copied = 0;
const missing = [];
for (const d of dishes) {
  const iconName = d.icon_path;
  if (!iconName) continue;
  const rawUuid = byName.get(iconName);
  if (!rawUuid) { missing.push({ dishId: d.dish_id, iconName, reason: 'no-uuid' }); continue; }
  const uuid = expandUuid(rawUuid);

  const local = localByUuid.get(uuid.toLowerCase());
  const target = path.join(OUT, `${d.dish_id}.png`);
  if (local && fs.existsSync(local)) {
    fs.copyFileSync(local, target);
    copied += 1;
  } else {
    missing.push({ dishId: d.dish_id, iconName, uuid, reason: local ? 'file-missing' : 'not-cached' });
  }
}
console.log('已复制', copied, '张');
console.log('缺失', missing.length);
missing.slice(0, 5).forEach((m) => console.log('  ', m.dishId, m.iconName, m.reason));

// 4) 缺失的写成待下载清单，供后续补
fs.writeFileSync(path.join(OUT, '_missing.json'), JSON.stringify(missing.slice(0, 400), null, 1));
console.log('CDN 模板:', `${CDN}/<uuid前2位>/<uuid>.png`);
