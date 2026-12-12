// 从抓包快照里打印指定协议的最后一帧结构（看回包字段用）
'use strict';
const fs = require('fs');
const proto = require('../server/game/proto.js');

const FILE = `${__dirname}/../app/capture/flows.jsonl`;
const lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean);

function frames(name, dir) {
  const out = [];
  for (const line of lines) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.kind !== 'ws') continue;
    if (!(o.content || '').includes(name)) continue;
    if (dir != null && Boolean(o.from_client) !== dir) continue;
    out.push(o);
  }
  return out;
}

function tree(arr, depth = 0, out = []) {
  for (const f of arr) {
    if (f.children && f.children.length) {
      out.push(`${'  '.repeat(depth)}${f.field}: {`);
      tree(f.children, depth + 1, out);
      out.push(`${'  '.repeat(depth)}}`);
    } else if (f.bytes && f.bytes.length) {
      const text = f.bytes.toString('utf8');
      const printable = /^[\x20-\x7e\u4e00-\u9fa5]+$/.test(text);
      out.push(`${'  '.repeat(depth)}${f.field}: ${printable ? JSON.stringify(text) : `bytes[${f.bytes.length}] ${f.bytes.toString('hex').slice(0, 32)}`}`);
    } else {
      out.push(`${'  '.repeat(depth)}${f.field}: ${f.value}`);
    }
  }
  return out;
}

const names = process.argv.slice(2);
for (const name of names) {
  const list = frames(name);
  if (!list.length) { console.log(`\n### ${name} → 未抓到`); continue; }
  for (const f of list.slice(-1)) {
    const buf = Buffer.from(f.content_b64, 'base64');
    console.log(`\n### ${name} ${f.from_client ? 'C→S' : 'S→C'} @ ${f.at} (${buf.length}B)`);
    try {
      console.log(tree(proto.parseFrame(buf)).slice(0, 70).join('\n'));
    } catch (err) {
      console.log('解析失败', err.message);
    }
  }
}
