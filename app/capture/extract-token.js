// 从抓包记录里提取游戏登录令牌（CSLogin.req 中的 qq1.* access token）
// 用法: node app/capture/extract-token.js [flows.jsonl]
const fs = require('fs');
const path = require('path');

const file = process.argv[2] || path.join(__dirname, 'flows.jsonl');
if (!fs.existsSync(file)) {
  console.error(`找不到抓包记录: ${file}`);
  process.exit(1);
}

const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
let found = null;

for (const line of lines) {
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    continue;
  }
  if (record.kind !== 'ws' || !record.from_client) continue;
  const body = String(record.content || '');
  if (!body.includes('CSLogin.req')) continue;

  const token = (body.match(/qq1\.[A-Za-z0-9_\-.]{40,}/) || [])[0] || '';
  const account = (body.match(/[0-9A-F]{32}/) || [])[0] || '';
  const device = (body.match(/[a-z0-9]{8}-[a-z0-9]{8}/i) || [])[0] || '';
  found = { at: record.at, url: record.url, account, token, device };
}

if (!found) {
  console.error('未找到 CSLogin.req 登录帧。请先重启游戏（或换号登录）再执行一次。');
  process.exit(2);
}

const out = path.join(__dirname, 'token.txt');
fs.writeFileSync(out, `${found.token}\n`, 'utf8');

console.log('登录帧时间:', found.at);
console.log('账号标识  :', found.account);
console.log('设备标识  :', found.device);
console.log('登录令牌  :', found.token);
console.log('已写入    :', out);
