// 极简 protobuf 工具：解析 / 打印 / 编码，用来还原 moe.qq.com 的帧结构
'use strict';

function readVarint(buf, pos) {
  let result = 0;
  let shift = 0;
  let index = pos;
  while (index < buf.length) {
    const byte = buf[index];
    result += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    index += 1;
    if (!(byte & 0x80)) return [result, index];
  }
  return null;
}

function writeVarint(value) {
  const bytes = [];
  let v = value;
  while (v > 0x7f) {
    bytes.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

/** 解析一层 protobuf，返回 [{field, wire, value}]；子消息递归解析失败则保留原始字节 */
function parse(buf, depth = 0) {
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    if (!tag) break;
    const [tagValue, afterTag] = tag;
    pos = afterTag;
    const field = tagValue >> 3;
    const wire = tagValue & 7;
    if (field === 0) break;

    if (wire === 0) {
      const v = readVarint(buf, pos);
      if (!v) break;
      fields.push({ field, wire, value: v[0], text: String(v[0]) });
      pos = v[1];
    } else if (wire === 2) {
      const l = readVarint(buf, pos);
      if (!l) break;
      const [len, start] = l;
      const slice = buf.subarray(start, start + len);
      const entry = { field, wire, length: len, bytes: slice };
      if (depth < 6) {
        const child = parse(slice, depth + 1);
        if (child && child.length > 0) entry.children = child;
      }
      if (isPrintable(slice)) entry.text = slice.toString('utf8');
      else if (slice.length === 32 && /^[0-9A-Fa-f]{32}$/.test(slice.toString('utf8'))) entry.text = slice.toString('utf8');
      fields.push(entry);
      pos = start + len;
    } else if (wire === 5) {
      if (pos + 4 > buf.length) break;
      fields.push({ field, wire, value: buf.readUInt32LE(pos) });
      pos += 4;
    } else if (wire === 1) {
      if (pos + 8 > buf.length) break;
      fields.push({ field, wire, value: Number(buf.readBigUInt64LE(pos)) });
      pos += 8;
    } else {
      break;
    }
  }
  return fields;
}

function isPrintable(buf) {
  if (buf.length === 0 || buf.length > 300) return false;
  for (const byte of buf) {
    if (byte === 0) return false;
    if (byte < 0x20 && byte !== 0x0a && byte !== 0x09) return false;
    if (byte > 0x7e) return false;
  }
  return true;
}

function dump(fields, indent = 0, out = []) {
  const pad = '  '.repeat(indent);
  for (const f of fields) {
    if (f.wire === 2) {
      if (f.children) {
        out.push(`${pad}#${f.field} (msg, ${f.length}B)`);
        dump(f.children, indent + 1, out);
      } else if (f.text !== undefined) {
        out.push(`${pad}#${f.field} = ${JSON.stringify(f.text)}`);
      } else {
        out.push(`${pad}#${f.field} (${f.length}B) ${f.bytes.subarray(0, 24).toString('hex')}`);
      }
    } else {
      out.push(`${pad}#${f.field} = ${f.value}`);
    }
  }
  return out;
}

module.exports = { readVarint, writeVarint, parse, dump };
