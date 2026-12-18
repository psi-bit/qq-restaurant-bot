// 导出道具图标到 picture/item/<itemId>.png
// 规则与 tools/download-caipu-icons.js 一致：ui bundle 的 manifest 里按 icon 路径找 uuid 与 hash，
// 本地缓存没有就从 CDN 下载 native/<uuid前2位>/<uuid>.<hash>.png
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CACHE_DIR = 'C:/Users/17937/AppData/Roaming/QQEX/miniapp/fs/2330940045/1112458959/usr/gamecaches';
const UI_DIR = path.join(CACHE_DIR, 'ui');
const CACHE_LIST = path.join(CACHE_DIR, 'cacheList.json');
const OUT = path.join(ROOT, 'picture', 'item');
const CDN = 'https://ctdown.moe.qq.com/ct-release/bundle/remote/ui/native';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function expandUuid(uuid) {
  if (!uuid || uuid.length !== 22) return uuid || '';
  const hex = [uuid[0], uuid[1]];
  for (let i = 2; i < 22; i += 2) {
    const l = B64.indexOf(uuid[i]);
    const r = B64.indexOf(uuid[i + 1]);
    hex.push((l >> 2).toString(16), (((l & 3) << 2) | (r >> 4)).toString(16), (r & 0xf).toString(16));
  }
  const h = hex.join('');
  return h.length === 32
    ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    : uuid;
}

function pickManifest(dir) {
  if (!fs.existsSync(dir)) return null;
  let best = null;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); } catch { continue; }
    if (!j || !j.paths || !j.uuids) continue;
    const count = Object.keys(j.paths).length;
    if (!best || count > best.count) best = { j, count, file };
  }
  return best ? best.j : null;
}

function localFiles() {
  const map = new Map();
  if (!fs.existsSync(CACHE_LIST)) return map;
  let list;
  try { list = JSON.parse(fs.readFileSync(CACHE_LIST, 'utf8')); } catch { return map; }
  const accountRoot = path.resolve(CACHE_DIR, '..', '..');
  for (const url of Object.keys(list.files || {})) {
    if (!url.includes('/ui/native/')) continue;
    const m = url.match(/\/native\/[^/]+\/([^/]+?)(?:\.[0-9a-f]+)?\.(?:png|jpg|webp)$/i);
    if (!m) continue;
    const qq = (list.files[url] || {}).url || '';
    map.set(m[1].toLowerCase(), path.resolve(accountRoot, qq.replace(/^qqfile:\/\//, '')));
  }
  return map;
}

(async () => {
  const manifest = pickManifest(UI_DIR);
  if (!manifest) throw new Error(`找不到 ui 资源清单：${UI_DIR}`);
  const paths = manifest.paths || {};
  const uuids = manifest.uuids || {};
  const native = (manifest.versions && manifest.versions.native) || [];
  const hashByIndex = new Map();
  for (let i = 0; i < native.length; i += 2) hashByIndex.set(Number(native[i]), native[i + 1]);
  const local = localFiles();
  fs.mkdirSync(OUT, { recursive: true });

  const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'game', 'data', 'ResItem.json'), 'utf8'));
  const wanted = items.filter((it) => String(it.icon || '').includes('ct-item-foodie'));
  if (!wanted.length) throw new Error('ResItem.json 里没有大胃王图标配置');

  for (const item of wanted) {
    const target = path.join(OUT, `${item.item_id}.png`);
    const idx = Object.keys(paths).find((k) => String(paths[k][0]) === item.icon);
    if (idx == null) {
      console.log('跳过（清单里没有该路径）', item.item_id, item.icon);
      continue;
    }
    const uuid = expandUuid(uuids[idx]);
    const hash = hashByIndex.get(Number(idx));
    const cached = local.get(uuid.toLowerCase());
    if (cached && fs.existsSync(cached)) {
      fs.copyFileSync(cached, target);
      console.log('已复制', item.item_id, item.name, '← 本地缓存');
      continue;
    }
    if (!hash) {
      console.log('跳过（缺版本 hash）', item.item_id, item.name);
      continue;
    }
    const url = `${CDN}/${uuid.slice(0, 2)}/${uuid}.${hash}.png`;
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt += 1) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 512) continue;
        fs.writeFileSync(target, buf);
        ok = true;
      } catch { /* 重试 */ }
    }
    console.log(ok ? `已下载 ${item.item_id} ${item.name}` : `失败 ${item.item_id} ${item.name} ${url}`);
  }
})();
