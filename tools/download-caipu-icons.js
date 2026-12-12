// 批量下载菜谱图标到 picture/caipu/<dishId>.png
// 规则：native/<uuid前2位>/<uuid>.<hash>.png，hash 来自 bundle manifest 的 versions.native
const fs = require('fs');
const path = require('path');

const CACHE_DIR = 'C:/Users/17937/AppData/Roaming/QQEX/miniapp/fs/2330940045/1112458959/usr/gamecaches';
const MANIFEST = path.join(CACHE_DIR, 'dish', '179580059722687.json');
const CACHE_LIST = path.join(CACHE_DIR, 'cacheList.json');
const ROOT = 'C:/Users/17937/Desktop/qq-restaurant-bot';
const OUT = path.join(ROOT, 'picture', 'caipu');
const CDN = 'https://ctdown.moe.qq.com/ct-release/bundle/remote/dish/native';

fs.mkdirSync(OUT, { recursive: true });

const BASE64_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64 = (() => {
  const v = new Array(128).fill(-1);
  for (let i = 0; i < 64; i += 1) v[BASE64_KEYS.charCodeAt(i)] = i;
  return v;
})();

function expandUuid(uuid) {
  if (!uuid || uuid.length !== 22) return uuid || '';
  const hex = [uuid[0], uuid[1]];
  for (let i = 2; i < 22; i += 2) {
    const l = B64[uuid.charCodeAt(i)];
    const r = B64[uuid.charCodeAt(i + 1)];
    hex.push((l >> 2).toString(16));
    hex.push((((l & 3) << 2) | (r >> 4)).toString(16));
    hex.push((r & 15).toString(16));
  }
  const h = hex.join('');
  return h.length === 32
    ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    : uuid;
}

// 同一个 bundle 可能存了多份清单，取资源最多的那份（最新版）
function pickManifest(dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  let best = null;
  for (const f of files) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { continue; }
    if (!j || j.name !== 'dish' || !j.paths || !j.uuids) continue;
    const count = Object.keys(j.paths).length;
    if (!best || count > best.count) best = { j, count, file: f };
  }
  return best ? best.j : null;
}

const man = pickManifest(path.dirname(MANIFEST)) || JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
console.log('使用清单资源数', Object.keys(man.paths || {}).length);
const uuids = man.uuids || {};
const paths = man.paths || {};
const nv = man.versions.native || [];
const hashByIndex = new Map();
for (let i = 0; i < nv.length; i += 2) hashByIndex.set(Number(nv[i]), nv[i + 1]);

// 本地已缓存：uuid → 绝对路径
const cacheFiles = JSON.parse(fs.readFileSync(CACHE_LIST, 'utf8')).files || {};
const ACCOUNT_ROOT = path.resolve(CACHE_DIR, '..', '..');
const localByUuid = new Map();
for (const url of Object.keys(cacheFiles)) {
  if (!url.includes('/dish/native/')) continue;
  const m = url.match(/\/native\/[^/]+\/([^/]+?)(?:\.[0-9a-f]+)?\.(?:png|jpg|webp)$/i);
  if (!m) continue;
  const qq = cacheFiles[url].url || '';
  localByUuid.set(m[1].toLowerCase(), path.resolve(ACCOUNT_ROOT, qq.replace(/^qqfile:\/\//, '')));
}

const dishes = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'game', 'data', 'ResDish.json'), 'utf8'));

const tasks = [];
for (const d of dishes) {
  const idx = Object.keys(paths).find((k) => String(paths[k][0]) === d.icon_path);
  if (!idx) continue;
  tasks.push({
    dishId: d.dish_id,
    name: d.display_name,
    uuid: expandUuid(uuids[idx]),
    hash: hashByIndex.get(Number(idx)),
  });
}

async function download(task) {
  const target = path.join(OUT, `${task.dishId}.png`);
  if (fs.existsSync(target) && fs.statSync(target).size > 512) return 'skip';

  const local = localByUuid.get(task.uuid.toLowerCase());
  if (local && fs.existsSync(local)) {
    fs.copyFileSync(local, target);
    return 'copy';
  }
  if (!task.hash) return 'no-hash';

  const url = `${CDN}/${task.uuid.slice(0, 2)}/${task.uuid}.${task.hash}.png`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 512) continue;
      fs.writeFileSync(target, buf);
      return 'download';
    } catch (e) { /* 重试 */ }
  }
  return 'fail';
}

(async () => {
  const stat = { skip: 0, copy: 0, download: 0, fail: 0, 'no-hash': 0 };
  const fails = [];
  const POOL = 8;
  let cursor = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const i = cursor;
      cursor += 1;
      const t = tasks[cursor - 1] || tasks[i];
      const r = await download(t);
      stat[r] = (stat[r] || 0) + 1;
      if (r === 'fail' || r === 'no-hash') fails.push(`${t.dishId} ${t.name} ${r}`);
    }
  }

  await Promise.all(Array.from({ length: POOL }, () => worker()));

  const total = fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).length;
  console.log('菜谱条目', tasks.length, '| 结果', JSON.stringify(stat));
  console.log('目录内 PNG', total);
  if (fails.length) console.log('失败', fails.length, '| 前 5:', fails.slice(0, 5).join(' / '));
})();
