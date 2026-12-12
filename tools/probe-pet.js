const fs = require('fs');
const proto = require('C:/Users/17937/Desktop/qq-restaurant-bot/server/game/proto.js');

const lines = fs.readFileSync('C:/Users/17937/Desktop/qq-restaurant-bot/app/capture/flows.jsonl', 'utf8')
  .split('\n').filter(Boolean);

let enter = null;
for (const l of lines) {
  let o; try { o = JSON.parse(l); } catch { continue; }
  if (o.kind === 'ws' && !o.from_client && (o.content || '').includes('CSEnterGame.res')) enter = o;
}
const frame = proto.parseFrame(Buffer.from(enter.content_b64, 'base64'));
const player = frame.find((f) => f.field === 1 && f.children);
if (!player) { console.log('no player'); process.exit(0); }

function summarize(c) {
  if (!c.children) {
    if (typeof c.value === 'number') return String(c.value);
    return 'b' + ((c.bytes && c.bytes.length) || 0);
  }
  return '{' + c.children.map((x) => x.field + '=' + summarize(x)).join(',') + '}';
}

for (const c of player.children) {
  if ([12, 13, 19, 22, 25, 55, 63].includes(c.field)) {
    console.log('field', c.field, '::', summarize(c).slice(0, 200));
  }
}
