// protobuf 最小实现（服务端用）：解析帧体，足够读出玩家信息与资源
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

/** uint64 安全读取：员工 id / 时间戳会超过 2^53，必须用 BigInt，否则回传会打错目标 */
function readVarintBig(buf, pos) {
  let result = 0n;
  let shift = 0n;
  let index = pos;
  while (index < buf.length) {
    const byte = buf[index];
    result |= BigInt(byte & 0x7f) << shift;
    shift += 7n;
    index += 1;
    if (!(byte & 0x80)) return [result, index];
  }
  return null;
}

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
      const v = readVarintBig(buf, pos);
      if (!v) break;
      const big = v[0];
      fields.push({
        field,
        wire,
        value: Number(big),
        big,
        text: String(big),
      });
      pos = v[1];
    } else if (wire === 2) {
      const l = readVarint(buf, pos);
      if (!l) break;
      const [len, start] = l;
      if (start + len > buf.length) break;
      const slice = buf.subarray(start, start + len);
      const entry = { field, wire, length: len, bytes: slice };
      if (depth < 6) {
        const child = parse(slice, depth + 1);
        if (child && child.length > 0) entry.children = child;
      }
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

function bodyOffset(buf) {
  if (buf.length < 12) return -1;
  const headLen = buf.readUInt32LE(0);
  const offset = 12 + headLen;
  return offset <= buf.length ? offset : -1;
}

function parseFrame(buf) {
  const offset = bodyOffset(buf);
  if (offset < 0) return [];
  return parse(buf.subarray(offset));
}

/** 修改帧里的 CltReqID 数字（保持字节长度不变，避免改到长度字段） */
function patchReqId(buf, id) {
  const marker = Buffer.from('CltReqID', 'latin1');
  const at = buf.indexOf(marker);
  if (at < 0) return buf;
  let i = at + marker.length;
  while (i < buf.length && !(buf[i] >= 0x30 && buf[i] <= 0x39)) i += 1;
  let end = i;
  while (end < buf.length && buf[end] >= 0x30 && buf[end] <= 0x39) end += 1;
  if (end === i) return buf;

  const width = end - i;
  const next = Buffer.from(buf);
  next.write(String(id % 10 ** width).padStart(width, '0'), i, 'latin1');
  return next;
}

/** varint 编码：支持 number / bigint / 数字字符串（int64 员工 id 必须走 BigInt） */
function writeVarint(value) {
  let v;
  if (typeof value === 'bigint') v = value;
  else if (typeof value === 'string') v = BigInt(value);
  else v = BigInt(Math.trunc(Number(value) || 0));
  if (v < 0n) v = BigInt.asUintN(64, v);
  const bytes = [];
  while (v > 0x7fn) {
    bytes.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  bytes.push(Number(v));
  return Buffer.from(bytes);
}

function encodeTag(field, wire) {
  return writeVarint((field << 3) | wire);
}

/** 把 parse() 的结果重新序列化；wire=2 用 bytes，其余用 value */
function serialize(fields) {
  const parts = [];
  for (const f of fields) {
    parts.push(encodeTag(f.field, f.wire));
    if (f.wire === 2) {
      const bytes = f.bytes || Buffer.alloc(0);
      parts.push(writeVarint(bytes.length), bytes);
    } else if (f.wire === 0) {
      parts.push(writeVarint(f.big != null ? f.big : f.value));
    } else if (f.wire === 5) {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(f.value >>> 0, 0);
      parts.push(b);
    } else if (f.wire === 1) {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(BigInt(f.value), 0);
      parts.push(b);
    }
  }
  return Buffer.concat(parts);
}

/** 用新的 body 重建帧：head 不变，重写 bodyLen */
function buildWithBody(template, body) {
  const headLen = template.readUInt32LE(0);
  const header = Buffer.from(template.subarray(0, 12 + headLen));
  const frame = Buffer.concat([header, body]);
  frame.writeUInt32LE(body.length, 4);
  return frame;
}

/** 把帧里的协议名换成另一个（head 是 protobuf：#1 = 协议名，重序列化后重算 headLen） */
function withMethod(template, method) {
  const headLen = template.readUInt32LE(0);
  const headBuf = template.subarray(12, 12 + headLen);
  const fields = parse(headBuf);
  let found = false;
  for (const f of fields) {
    if (f.field === 1 && f.wire === 2) {
      f.bytes = Buffer.from(method, 'latin1');
      found = true;
      break;
    }
  }
  if (!found) throw new Error('帧头里找不到协议名字段');
  const newHead = serialize(fields);
  const out = Buffer.concat([template.subarray(0, 12), newHead, template.subarray(12 + headLen)]);
  out.writeUInt32LE(newHead.length, 0);
  return out;
}

module.exports = { readVarint, parse, parseFrame, patchReqId, bodyOffset, serialize, writeVarint, encodeTag, buildWithBody, withMethod };
