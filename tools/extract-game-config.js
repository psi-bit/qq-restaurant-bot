const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const SRC = 'C:/Users/17937/AppData/Roaming/QQEX/miniapp/temps/miniapp_src/1112458959_3_e60abc12483aedf87cde656643e34873/assets/config';
const KEY = Buffer.from('yxXR5aR9hEuALn52ALx6whh4asr73fDV', 'utf8');

function decryptBin(file) {
  const buf = fs.readFileSync(file);
  const d = crypto.createDecipheriv('aes-256-cbc', KEY, buf.subarray(0, 16));
  let out = Buffer.concat([d.update(buf.subarray(16)), d.final()]);
  try { out = zlib.inflateSync(out); } catch (e) {}
  return out;
}

/** Cocos 会把 32 位 uuid 压成 22 位 base64，这里还原 */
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
  return out.length === 32
    ? `${out.slice(0, 8)}-${out.slice(8, 12)}-${out.slice(12, 16)}-${out.slice(16, 20)}-${out.slice(20)}`
    : out;
}

/** 找某个资源名对应的 native .bin 路径 */
function findNative(manifest, name) {
  let idx = -1;
  for (const [k, v] of Object.entries(manifest.paths)) {
    if (v[0] === name) idx = Number(k);
  }
  if (idx < 0) throw new Error('未找到资源 ' + name);
  const uuid = decodeUuid(manifest.uuids[idx] || '');
  if (!uuid) throw new Error('uuid 缺失 ' + name);
  const dir = path.join(SRC, 'native', uuid.slice(0, 2));
  const hit = fs.readdirSync(dir).find((f) => f.startsWith(uuid));
  if (!hit) throw new Error('文件缺失 ' + uuid);
  return path.join(dir, hit);
}

/** 解析 _desc 描述（JSON） */
function readDesc(manifest, name) {
  return JSON.parse(decryptBin(findNative(manifest, name + '_desc')).toString('utf8'));
}

function u32(buf, off) {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

// 最小 protobuf 读取（够用：varint / len-delimited）
function readVarint(buf, pos) {
  let result = 0;
  let shift = 0;
  let i = pos;
  while (i < buf.length) {
    const b = buf[i];
    result += (b & 0x7f) * 2 ** shift;
    shift += 7;
    i += 1;
    if (!(b & 0x80)) return [result, i];
  }
  return [null, i];
}

function decodeMsg(buf, schema) {
  const out = {};
  let pos = 0;
  while (pos < buf.length) {
    const [tag, p1] = readVarint(buf, pos);
    if (tag == null) break;
    pos = p1;
    const field = tag >>> 3;
    const wire = tag & 7;
    const def = schema[field];
    if (!def) {
      if (wire === 0) { const [, p] = readVarint(buf, pos); pos = p; }
      else if (wire === 2) { const [len, p] = readVarint(buf, pos); pos = p + len; }
      else if (wire === 5) pos += 4;
      else if (wire === 1) pos += 8;
      else break;
      continue;
    }
    const [name, type] = def;
    const repeated = def[2] === 'repeated';
    const push = (v) => {
      if (repeated) { if (!Array.isArray(out[name])) out[name] = []; out[name].push(v); } else out[name] = v;
    };
    if (type === 'message') {
      const [len, p] = readVarint(buf, pos);
      pos = p;
      push(decodeMsg(buf.subarray(p, p + len), def[3]));
      pos += len;
    } else if (wire === 2) {
      const [len, p] = readVarint(buf, pos);
      pos = p;
      const slice = buf.subarray(p, p + len);
      push(type === 'string' ? slice.toString('utf8') : slice);
      pos += len;
    } else if (wire === 0) {
      const [v, p] = readVarint(buf, pos);
      pos = p;
      push(v);
    } else if (wire === 5) {
      push(buf.readFloatLE(pos));
      pos += 4;
    } else if (wire === 1) {
      push(buf.readDoubleLE(pos));
      pos += 8;
    } else break;
  }
  return out;
}

function readTable(manifest, name) {
  const desc = readDesc(manifest, name);
  const raw = decryptBin(findNative(manifest, name));
  const headerLen = u32(raw, 0);
  const header = decodeMsg(raw.subarray(4, 4 + headerLen), {
    1: ['contentHash', 'string'],
    2: ['rowCount', 'uint32'],
    3: ['bodyLength', 'uint32'],
  });
  const body = raw.subarray(4 + headerLen);
  const rows = [];
  let off = 0;
  for (let i = 0; i < header.rowCount; i += 1) {
    const len = u32(body, off);
    off += 4;
    rows.push(decodeMsg(body.subarray(off, off + len), desc.fields));
    off += len;
  }
  return { desc, header, rows };
}

const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'config.b3056.json'), 'utf8'));
const out = {};
for (const name of ['ResLevel', 'ResRestDecorLevel', 'ResDish', 'ResDishFamily', 'ResDishSlot', 'ResDishSlotBonus']) {
  const t = readTable(manifest, name);
  console.log(name, 'rows', t.rows.length, '| fields', JSON.stringify(t.desc.fields).slice(0, 120));
  out[name] = t.rows;
}
fs.mkdirSync('C:/Users/17937/Desktop/qq-restaurant-bot/server/game/data', { recursive: true });
for (const [k, rows] of Object.entries(out)) {
  fs.writeFileSync(`C:/Users/17937/Desktop/qq-restaurant-bot/server/game/data/${k}.json`, JSON.stringify(rows, null, 1));
}
console.log('written');
