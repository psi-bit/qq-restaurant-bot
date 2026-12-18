'use strict';

// 游戏客户端版本设置：默认 1.169.888.1，可在「设置」页手动修改。
// 游戏更新后服务端会返回 10027（RET_CLIENT_BUILD_REJECTED），改这里即可同步版本串与构建号。
const fs = require('node:fs');
const path = require('node:path');
const { dataDir } = require('../paths');
const proto = require('./proto');

const DEFAULT_VERSION = '1.169.888.1';
// 客户端要求完整四段 A.B.C.D
const VERSION_RE = /^(\d{1,3})\.(\d{1,4})\.(\d{1,4})\.(\d{1,5})$/;

function file() {
  return path.join(dataDir(), 'game-version.json');
}

/**
 * 解析版本串并推导 clientBuild：
 * 客户端包实证 1.128.888.1 → 12800001、1.169.888.1 → 16900001，规则为「第二段 × 100000 + 第四段」。
 */
function parseVersion(raw) {
  const text = String(raw == null ? '' : raw).trim();
  const hit = text.match(VERSION_RE);
  if (!hit) return null;
  const parts = hit.slice(1).map(Number);
  const build = parts[1] * 100000 + parts[3];
  if (!Number.isInteger(build) || build < 1 || build > 4294967295) return null;
  return { version: text, build };
}

function readStored() {
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return parseVersion(parsed && parsed.version);
  } catch {
    return null;
  }
}

/** 当前生效版本：文件缺失或损坏时回落到默认值 */
function getConfig() {
  const current = readStored() || parseVersion(DEFAULT_VERSION);
  return { ...current, defaultVersion: DEFAULT_VERSION };
}

function setVersion(raw) {
  const parsed = parseVersion(raw);
  if (!parsed) throw new Error('版本号格式需为四段数字，例如 1.169.888.1');
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(file(), `${JSON.stringify({ version: parsed.version }, null, 2)}\n`, 'utf8');
  return { ...parsed, defaultVersion: DEFAULT_VERSION };
}

/** 用当前版本改写单个模板帧里的版本字段（wire=0 写数值，wire=2 写字符串） */
function patchFrame(frame, edits) {
  try {
    const body = proto.parseFrame(frame);
    let hit = 0;
    for (const edit of edits) {
      const target = body.find((f) => f.field === edit.field && f.wire === edit.wire);
      if (!target) continue;
      if (edit.wire === 0) {
        target.value = edit.value;
        target.big = BigInt(edit.value);
        target.text = String(edit.value);
      } else {
        target.bytes = Buffer.from(String(edit.bytes), 'latin1');
      }
      hit += 1;
    }
    if (!hit) return frame;
    return proto.buildWithBody(frame, proto.serialize(body));
  } catch {
    return frame;
  }
}

/** 把版本注入模板：login 的 f5=构建号 / f7=版本串，enter 的 f4=版本串（CSGetAccount 复用 login 的 f7） */
function applyToTemplates(templates) {
  if (!templates) return templates;
  const cfg = getConfig();
  const out = { ...templates };
  if (out.login) {
    out.login = patchFrame(out.login, [
      { field: 5, wire: 0, value: cfg.build },
      { field: 7, wire: 2, bytes: cfg.version },
    ]);
  }
  if (out.enter) {
    out.enter = patchFrame(out.enter, [{ field: 4, wire: 2, bytes: cfg.version }]);
  }
  return out;
}

module.exports = { DEFAULT_VERSION, parseVersion, getConfig, setVersion, applyToTemplates };
