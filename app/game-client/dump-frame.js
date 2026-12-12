// 把抓到的某个消息体打印成树，便于定位金币/点券字段
// 用法: node app/game-client/dump-frame.js CSEnterGame.res 29 [maxLines]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const proto = require('./proto');

const name = process.argv[2] || 'CSEnterGame.res';
const offset = Number(process.argv[3] || 29);
const maxLines = Number(process.argv[4] || 400);

const file = path.join(__dirname, '..', 'capture', 'flows.jsonl');
const records = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
  try { return JSON.parse(line); } catch { return null; }
}).filter(Boolean);

const frame = records.find((r) => r.kind === 'ws' && r.content_b64 && String(r.content).includes(name));
if (!frame) {
  console.error('没找到帧:', name);
  process.exit(1);
}

const buf = Buffer.from(frame.content_b64, 'base64');
const body = buf.subarray(offset);
const fields = proto.parse(body);
console.log(`${name} ${frame.from_client ? 'C->S' : 'S->C'} 总长 ${buf.length}，体长 ${body.length}，顶层字段 ${fields.length}`);
const lines = proto.dump(fields);
console.log(lines.slice(0, maxLines).join('\n'));
