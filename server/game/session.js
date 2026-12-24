// 单个游戏账号的会话：用账号自己的令牌登录 → 进游戏 → 心跳保活
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { GameSocket } = require('./ws');
const proto = require('./proto');
const store = require('./store');

const ROOT = path.join(__dirname, '..', '..');
const FRAMES_FILE = path.join(__dirname, 'frames.json');
const FLOWS_FILE = path.join(ROOT, 'app', 'capture', 'flows.jsonl');

// 大胃王物品（名称唯一真源：server/game/gourmet.js，按 itemId 推导）
const { GOURMET_ITEMS, gourmetName } = require('./gourmet');
const gameConfig = require('./config');
const gameVersion = require('./version');
const notify = require('../notify');
const HEARTBEAT_MS = 5000;
const RETRY_MS = 8000;
const APPID = '28960';

/** 从抓包文件里取最近一条指定请求帧（用于补齐模板） */
function pickFromFlows(name) {
  if (!fs.existsSync(FLOWS_FILE)) return null;
  const lines = fs.readFileSync(FLOWS_FILE, 'utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].includes(name)) continue;
    let rec;
    try {
      rec = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (rec.kind !== 'ws' || !rec.from_client || !rec.content_b64) continue;
    return { b64: rec.content_b64, url: rec.url, at: rec.at };
  }
  return null;
}

function loadTemplates() {
  const cached = JSON.parse(fs.readFileSync(FRAMES_FILE, 'utf8'));
  let dirty = false;
  // 商城三类请求模板按需从抓包补齐，避免旧缓存缺字段
  for (const [key, name] of [['shopDef', 'CSShopDef.req'], ['shopList', 'CSShopList.req'], ['shopBuy', 'CSShopBuy.req']]) {
    if (!cached[key]) {
      const found = pickFromFlows(name);
      if (found) {
        cached[key] = { b64: found.b64, at: found.at };
        dirty = true;
      }
    }
  }
  if (dirty) {
    try {
      fs.writeFileSync(FRAMES_FILE, JSON.stringify(cached, null, 2));
    } catch {
      /* 缓存写失败不影响本次运行 */
    }
  }
  if (!cached.login || !cached.enter || !cached.heartbeat) throw new Error('帧模板不完整，请重新抓包');
  const out = {
    login: Buffer.from(cached.login.b64, 'base64'),
    enter: Buffer.from(cached.enter.b64, 'base64'),
    heartbeat: Buffer.from(cached.heartbeat.b64, 'base64'),
  };
  for (const key of ['shopDef', 'shopList', 'shopBuy']) {
    if (cached[key]) out[key] = Buffer.from(cached[key].b64, 'base64');
  }
  // 模板里的版本号可能落后于现网：按「设置」里保存的版本统一覆盖
  return gameVersion.applyToTemplates(out);
}

/** 解析帧头 PkgHead：{ msgId, retCode }（field 1 = MsgID，field 3 = int32 RetCode） */
function parsePkgHead(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return { msgId: '', retCode: 0 };
  const headLen = buf.readUInt32LE(0);
  if (12 + headLen > buf.length) return { msgId: '', retCode: 0 };
  const fields = proto.parse(buf.subarray(12, 12 + headLen));
  const msgField = fields.find((f) => f.field === 1 && f.wire === 2);
  const retField = fields.find((f) => f.field === 3 && f.wire === 0);
  const retCode = retField
    ? Number(BigInt.asIntN(32, retField.big != null ? retField.big : BigInt(retField.value || 0)))
    : 0;
  return {
    msgId: msgField ? msgField.bytes.toString('latin1') : '',
    retCode,
  };
}

/** 从 login 模板里取 clientVersion（field 7），缺省用设置里的当前版本 */
function templateClientVersion(template) {
  const fallback = gameVersion.getConfig().version;
  try {
    const body = proto.parseFrame(template);
    const ver = body.find((f) => f.field === 7 && f.wire === 2);
    const text = ver ? ver.bytes.toString('latin1').trim() : '';
    return text || fallback;
  } catch {
    return fallback;
  }
}

/**
 * 构造 CSGetAccount.req：用小程序一次性 code 换取 uid(hashKey) / openId / qq1. 长期令牌。
 * 协议结构（实证抓包与客户端源码）：
 *   1: platform(2=QQ), 2: openId(""), 3: token(code), 4: sessionKey(""), 6: clientVersion
 */
function buildGetAccountFrame(template, code) {
  const body = proto.serialize([
    { field: 1, wire: 0, value: 2 },
    { field: 2, wire: 2, bytes: Buffer.alloc(0) },
    { field: 3, wire: 2, bytes: Buffer.from(String(code || '').trim(), 'latin1') },
    { field: 4, wire: 2, bytes: Buffer.alloc(0) },
    { field: 6, wire: 2, bytes: Buffer.from(templateClientVersion(template), 'latin1') },
  ]);
  return proto.buildWithBody(proto.withMethod(template, 'CSGetAccount.req'), body);
}

/** CSGetAccount.res → { retCode, hashKey, openId, token } */
function parseGetAccountRes(buf) {
  const head = parsePkgHead(buf);
  const out = { retCode: head.retCode, hashKey: '', openId: '', token: '' };
  let fields;
  try {
    fields = proto.parseFrame(buf);
  } catch {
    return out;
  }
  for (const f of fields) {
    if (f.wire === 0 && f.field === 1) out.hashKey = f.text || String(f.value || '');
    if (f.wire !== 2) continue;
    const text = f.bytes.toString('latin1');
    if (f.field === 2 && /^[0-9A-Fa-f]{32}$/.test(text)) out.openId = text.toUpperCase();
    if (f.field === 3 && text) out.token = text;
  }
  return out;
}

/**
 * 用账号自己的 account_value / token(sessionKey) 重建 CSLogin.req 帧。
 */
function buildLoginFrame(template, accountValue, token) {
  const headLen = template.readUInt32LE(0);
  const header = Buffer.from(template.subarray(0, 12 + headLen));
  const body = proto.parse(template.subarray(12 + headLen));

  const openIdText = String(accountValue || '').trim().toUpperCase();
  const tokenText = String(token || '');

  for (const field of body) {
    if (field.wire !== 2) continue;
    if (field.field === 2) {
      field.bytes = openIdText ? Buffer.from(openIdText, 'latin1') : Buffer.alloc(0);
    }
    if (field.field === 4) {
      field.bytes = Buffer.from(tokenText, 'latin1');
    }
  }

  const newBody = proto.serialize(body);
  const frame = Buffer.concat([header, newBody]);
  frame.writeUInt32LE(newBody.length, 4);
  return frame;
}

/**
 * CSLogin.res → { retCode, hashKey, openId, token, gamedataToken }
 */
function parseLoginRes(buf) {
  const head = parsePkgHead(buf);
  const out = { retCode: head.retCode, hashKey: '', openId: '', token: '', gamedataToken: '' };
  let fields;
  try {
    fields = proto.parseFrame(buf);
  } catch {
    return out;
  }
  for (const f of fields) {
    if (f.wire === 0 && f.field === 2) out.hashKey = f.text || String(f.value || '');
    if (f.wire !== 2) continue;
    const text = f.bytes.toString('latin1');
    if (f.field === 3 && /^[0-9A-Fa-f]{32}$/.test(text)) out.openId = text.toUpperCase();
    if (f.field === 4 && text.startsWith('qq1.')) out.token = text;
    if (f.field === 7 && /^[0-9A-Za-z]{16,64}$/.test(text)) out.gamedataToken = text;
  }
  return out;
}

function buildUrl({ accountValue, wsToken, hashKey, code }) {
  const base = `https://release.moe.qq.com:18815/?account_type=4099&appid=${APPID}`;
  // code 与握手令牌同形态：account_value 留空，凭证放 token=
  const bearer = code || wsToken;
  if (bearer) return `${base}&account_value=&token=${encodeURIComponent(bearer)}`;
  return `${base}&account_value=${accountValue}&token=&hash_key=${hashKey}`;
}

/** 等待网关下发 {"tws_notify_type":"pass"}；若网关直接拒绝则立即抛错 */
function waitGatewayPass(ws, timeoutMs = 3000) {
  const checkNotify = (data) => {
    const text = data.toString('utf8').trim();
    if (!text.startsWith('{') || !text.includes('tws_notify_type')) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  for (const existing of ws.messages || []) {
    const notify = checkNotify(existing);
    if (!notify) continue;
    if (notify.tws_notify_type === 'pass') return Promise.resolve(notify);
    if (notify.tws_notify_type === 'close') {
      return Promise.reject(new Error(notify.detail || '网关拒绝连接'));
    }
  }
  if (ws.closed) return Promise.reject(new Error('连接在网关认证前已断开'));

  return new Promise((resolve, reject) => {
    const onMessage = (msg) => {
      if (msg.type !== 'binary') return;
      const notify = checkNotify(msg.data);
      if (!notify) return;
      if (notify.tws_notify_type === 'pass') {
        cleanup();
        resolve(notify);
      } else if (notify.tws_notify_type === 'close') {
        cleanup();
        reject(new Error(notify.detail || '网关拒绝连接'));
      }
    };
    const onClose = () => {
      cleanup();
      reject(new Error('连接在网关认证前已断开'));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(null);
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      ws.listeners = ws.listeners.filter((cb) => cb !== onMessage);
      ws.closeListeners = ws.closeListeners.filter((cb) => cb !== onClose);
    };
    ws.listeners.push(onMessage);
    ws.closeListeners.push(onClose);
  });
}

/** 从任意下行帧里捞资源键值对（field 9 = {1:类型,1:值}） */
function scanResources(fields, depth = 0, acc = {}) {
  if (depth > 4) return acc;
  for (const f of fields) {
    if (f.field === 9 && f.children) {
      const type = f.children.find((c) => c.field === 1);
      const value = f.children.find((c) => c.field === 2);
      if (type && value && value.wire === 0) acc[type.value] = value.value;
    }
    if (f.children) scanResources(f.children, depth + 1, acc);
  }
  return acc;
}

/** CSEnterGame.res → 玩家名/等级/经验/资源 */
function parsePlayer(buf) {
  const fields = proto.parseFrame(buf);
  const player = fields.find((f) => f.field === 1 && f.children);
  if (!player) return null;

  let name = '';
  let uid = '';
  let level = null;
  let exp = null;
  let decorLevel = null;
  let decorValue = null;
  let mainFamilyId = null;
  let star = null;
  let menu = [];
  let learned = [];
  let staff = [];
  const resources = {};

  const uidField = player.children.find((c) => c.field === 1 && c.wire === 0);
  if (uidField) uid = uidField.text || String(uidField.value || '');

  for (const f of player.children) {
    if (f.field === 8 && f.children) {
      const nameField = f.children.find((c) => c.field === 1 && c.bytes);
      if (nameField) name = nameField.bytes.toString('utf8');
    }
    if (f.field === 11 && f.children) {
      // restaurant: 1 level / 2 exp / 43 decorValue / 62 highestDecorLevel
      const lv = f.children.find((c) => c.field === 1 && c.wire === 0);
      const ex = f.children.find((c) => c.field === 2 && c.wire === 0);
      const dv = f.children.find((c) => c.field === 43 && c.wire === 0);
      const dl = f.children.find((c) => c.field === 62 && c.wire === 0);
      const fam = f.children.find((c) => c.field === 49 && c.wire === 0);
      const st = f.children.find((c) => c.field === 48 && c.wire === 0);
      if (lv) level = lv.value;
      if (ex) exp = ex.value;
      if (dv) decorValue = dv.value;
      if (dl) decorLevel = dl.value;
      if (fam) mainFamilyId = fam.value;
      if (st) star = st.value;
      // 菜单槽：STRestMenuSlot {1:slotId, 2:dishId, 3:count}
      menu = f.children.filter((c) => c.field === 4 && c.children).map((c) => {
        const g = (n) => (c.children.find((x) => x.field === n && x.wire === 0) || {}).value;
        return { slotId: Number(g(1)) || 0, dishId: Number(g(2)) || 0, count: Number(g(3)) || 0 };
      }).filter((x) => x.dishId > 0);
      // 已学菜谱：repeated uint32 打包在 field 3
      const lr = f.children.find((c) => c.field === 3 && c.wire === 2);
      if (lr && lr.bytes) learned = packedVarints(lr.bytes);
      // 员工名册：restaurant.6 = repeated STRestStaff
      staff = parseStaffList(f.children);
    }
    if (f.field === 9 && f.children) {
      const type = f.children.find((c) => c.field === 1);
      const value = f.children.find((c) => c.field === 2);
      if (type && value && value.wire === 0) resources[type.value] = value.value;
    }
  }
  // 经验上限不在登录快照里（43 那格是装修值），按餐厅等级查配置表
  const expMax = level != null ? gameConfig.restaurantExp(level) : null;
  return {
    uid, name, level, exp, expMax, decorLevel, decorValue,
    mainFamilyId, star, menu, learned, staff, resources,
  };
}

/**
 * restaurant.6 → 员工名册（STRestStaff）
 * 1 id / 2 job(1厨师 2服务员) / 3 source(1系统 2系统付费 3好友) / 4 staffId / 5 uid
 * 6 expireMs / 7 hiredMs / 8 startMs / 9 price / 10 star / 11 coinBp / 12 terms[]
 * id 是超过 2^53 的 uint64，一律以字符串保存，回传时用 BigInt 编码。
 */
function parseStaffList(restChildren) {
  const g = (node, n) => node.children.find((x) => x.field === n && x.wire === 0) || null;
  return (restChildren || [])
    .filter((c) => c.field === 6 && c.children)
    .map((c) => {
      const num = (n) => {
        const hit = g(c, n);
        return hit ? hit.value : 0;
      };
      const big = (n) => {
        const hit = g(c, n);
        return hit ? hit.text : '0';
      };
      const terms = c.children
        .filter((t) => t.field === 12 && t.children)
        .map((t) => ({
          startMs: Number((t.children.find((x) => x.field === 1 && x.wire === 0) || {}).value) || 0,
          endMs: Number((t.children.find((x) => x.field === 2 && x.wire === 0) || {}).value) || 0,
          price: Number((t.children.find((x) => x.field === 3 && x.wire === 0) || {}).value) || 0,
          durMs: Number((t.children.find((x) => x.field === 4 && x.wire === 0) || {}).value) || 0,
        }));
      return {
        id: big(1),
        job: num(2),
        source: num(3),
        staffId: num(4),
        uid: big(5),
        expireMs: num(6),
        hiredMs: num(7),
        startMs: num(8),
        price: num(9),
        star: num(10),
        coinBp: num(11),
        terms,
      };
    });
}

/**
 * 员工操作回包里的 ClientDelta：body(2) → TBPlayer(7) → restaurant(11) → staff(6) + 资源(9)
 * 抓包里换岗/解雇的 res 都带完整名册，可以直接用回包覆盖本地，不必再拉一次快照。
 */
function parseStaffDelta(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const body = fields.find((f) => f.field === 2 && f.children);
  const player = body && body.children.find((f) => f.field === 7 && f.children);
  if (!player) return null;
  const rest = player.children.find((f) => f.field === 11 && f.children);
  const staff = rest ? parseStaffList(rest.children) : null;
  const res = player.children.find((f) => f.field === 9 && f.children);
  const gold = res ? Number((res.children.find((x) => x.field === 2 && x.wire === 0) || {}).text) : null;
  if (!staff && gold == null) return null;
  return { staff, gold: Number.isFinite(gold) ? gold : null };
}

/**
 * SCFriendListBatch.ntf / SCFriendDataChanged.ntf → 好友名单
 * STFriendBrief: 1 uid / 3 nickname / 4 avatar / 6 level / 9 sources / 10 star
 * 15 canHire / 16 hireHeat / 17 exp / 18 familyId / 20 hasSignatureDish / 25 startHireTm
 * 好友表里昵称是角色名，等级是好友的餐厅等级，star 决定雇佣后的金币加成（star×1%）。
 */
/** CSTaskDef.res → 任务定义（名称 / 描述 / 目标 / 分组） */
function parseTaskDefs(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const rows = fields.filter((f) => f.field === 1 && f.children);
  if (!rows.length) return null;
  return rows.map((r) => {
    const g = (n) => { const c = r.children.find((x) => x.field === n); return c && c.wire === 0 ? Number(c.text) || 0 : 0; };
    const str = (n) => { const c = r.children.find((x) => x.field === n && x.bytes); return c ? c.bytes.toString('utf8') : ''; };
    return { taskId: g(1), name: str(2), desc: str(3), target: g(4), sort: g(5), group: g(6), period: g(7) };
  });
}

/**
 * CSTaskList.res / SCTaskChanged.ntf → 任务状态
 * STTaskState {1 taskId, 2 progress, 3 state, 4 cycleId, 5 generation, 6 definition, 7 claimOptions}
 * 客户端映射：state 1=进行中 2=completed(可领取) 3=claimed(已领取)
 */
function parseTaskStates(buf, field = 1) {
  if (!Buffer.isBuffer(buf)) return null;
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const rows = fields.filter((f) => f.field === field && f.children);
  if (!rows.length) return null;
  return rows.map((r) => {
    const g = (n) => { const c = r.children.find((x) => x.field === n && x.wire === 0); return c && c.text != null ? Number(c.text) || 0 : 0; };
    return { taskId: g(1), progress: g(2), state: g(3), cycleId: g(4) };
  });
}

/** 合并任务状态（同 taskId 覆盖） */
function mergeTaskStates(oldList, incoming) {
  const map = new Map((Array.isArray(oldList) ? oldList : []).map((x) => [Number(x.taskId), x]));
  for (const x of incoming || []) map.set(Number(x.taskId), x);
  return [...map.values()].sort((a, b) => a.taskId - b.taskId);
}

/**
 * SCDexChanged.ntf → 各菜系图鉴进度
 * body: repeated field 1 = STDexFamilyView
 *   {1 familyId, 2 points(uint64), 3 claimed(bytes 位图), 4 claimableCount}
 */
function parseDexChanged(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const list = fields.filter((f) => f.field === 1 && f.children);
  if (!list.length) return null;
  return list.map((v) => {
    const g = (n) => {
      const hit = v.children.find((c) => c.field === n && c.wire === 0);
      return hit && hit.text != null ? Number(hit.text) : 0;
    };
    const bits = v.children.find((c) => c.field === 3 && c.bytes);
    return {
      familyId: g(1),
      points: g(2),
      claimedHex: bits ? bits.bytes.toString('hex') : '',
      claimableCount: g(4),
    };
  });
}

/** 已领位图：第 stage 档对应第 stage-1 位（与客户端 o[e-1>>3]|=1<<(e-1&7) 一致） */
function dexStageClaimed(hex, stage) {
  const n = Number(stage) || 0;
  if (!hex || n < 1) return false;
  const bytes = Buffer.from(hex, 'hex');
  const idx = (n - 1) >> 3;
  return idx < bytes.length && ((bytes[idx] >> ((n - 1) & 7)) & 1) === 1;
}

/** 把新领取的档位并入位图，返回新 hex */
function dexMarkClaimed(hex, stages) {
  const bytes = Buffer.from(hex || '', 'hex');
  const list = (stages || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const need = list.length ? Math.max(bytes.length, Math.ceil(Math.max(...list) / 8)) : bytes.length;
  const out = Buffer.alloc(need);
  bytes.copy(out);
  for (const n of list) out[(n - 1) >> 3] |= 1 << ((n - 1) & 7);
  return out.toString('hex');
}

/** 合并一次推送到运行时（未出现的家族保留旧值） */
function mergeDexFamilies(oldList, incoming) {
  const map = new Map((Array.isArray(oldList) ? oldList : []).map((f) => [Number(f.familyId), f]));
  for (const f of incoming || []) {
    const prev = map.get(Number(f.familyId)) || {};
    map.set(Number(f.familyId), {
      familyId: f.familyId,
      points: f.points != null ? f.points : (prev.points || 0),
      claimedHex: f.claimedHex != null ? f.claimedHex : (prev.claimedHex || ''),
      claimableCount: f.claimableCount != null ? f.claimableCount : (prev.claimableCount || 0),
    });
  }
  return [...map.values()].sort((a, b) => a.familyId - b.familyId);
}

/** 好友条目字段 → 属性名：增量合并时只覆盖本次推送实际带到的字段 */
const FRIEND_PROP_FIELDS = {
  name: 3, avatar: 4, level: 6, star: 10, remark: 11,
  likedToday: 12, canSteal: 13, canExpose: 14, canHire: 15,
  heat: 16, exp: 17, familyId: 18, levelRank: 19, hasSignatureDish: 20,
  moochOpenMs: 8, startExposeMs: 21, endExposeMs: 22,
  startStealMs: 23, startHireTm: 25, inWhitelist: 26,
};

/** 邮件列表（CSMailList.res）：{1: repeated Mail{1 mailId,2 type,4 title,5 body,8 sentAt,9 expireAt,10 unread,11 attachments{1 type,2 id,3 count}}} */
function parseMails(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return []; }
  const out = [];
  for (const f of fields.filter((x) => x.field === 1 && x.children)) {
    const num = (n) => { const c = f.children.find((x) => x.field === n && x.wire === 0); return c ? Number(c.value) || 0 : 0; };
    const str = (n) => { const c = f.children.find((x) => x.field === n && x.bytes); return c ? c.bytes.toString('utf8') : ''; };
    const mailId = num(1);
    if (!mailId) continue;
    const attachments = f.children.filter((x) => x.field === 11 && x.children).map((a) => {
      const g = (n) => { const c = a.children.find((x) => x.field === n && x.wire === 0); return c ? Number(c.value) || 0 : 0; };
      return { type: g(1), id: g(2), count: g(3) };
    });
    out.push({
      mailId,
      type: num(2),
      title: str(4),
      body: str(5),
      sentAt: num(8) || null,
      expireAt: num(9) || null,
      unread: num(10) === 1,
      attachments,
    });
  }
  return out;
}

/** 系统公告（CSNoticeList.res）：{1: repeated Notice{1 id, 2 title, 3 content(html), 6 publishedAt, 7 expireAt, 8 state}} */
function parseNotices(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return []; }
  const out = [];
  for (const f of fields.filter((x) => x.field === 1 && x.children)) {
    const num = (n) => { const c = f.children.find((x) => x.field === n && x.wire === 0); return c ? Number(c.value) || 0 : 0; };
    const str = (n) => { const c = f.children.find((x) => x.field === n && x.bytes); return c ? c.bytes.toString('utf8') : ''; };
    const noticeId = num(1);
    const title = str(2);
    const content = str(3);
    if (!noticeId && !title) continue;
    out.push({ noticeId, title, content, publishedAt: num(6) || null, expireAt: num(7) || null, state: num(8) });
  }
  return out;
}

/** 单个活动视图（STActivityView，客户端 index7.ts proto 定义） */
function parseActivityView(entry) {
  const c = entry.children || [];
  const num = (n) => {
    const hit = c.find((x) => x.field === n && x.wire === 0);
    return hit ? Number(hit.text != null ? hit.text : hit.value) || 0 : 0;
  };
  const flag = (n) => num(n) === 1;
  const str = (n) => {
    const hit = c.find((x) => x.field === n && x.wire === 2 && x.bytes);
    return hit ? hit.bytes.toString('utf8') : '';
  };
  const stages = c.filter((x) => x.field === 6 && x.children).map((s) => {
    const g = (n) => {
      const hit = s.children.find((x) => x.field === n && x.wire === 0);
      return hit ? Number(hit.text != null ? hit.text : hit.value) || 0 : 0;
    };
    return { stageId: g(1), claimCount: g(2), claimable: g(3) === 1 };
  });
  const redDots = {};
  for (const m of c.filter((x) => x.field === 14 && x.children)) {
    const keyField = m.children.find((x) => x.field === 1 && x.wire === 0);
    const valField = m.children.find((x) => x.field === 2 && x.children);
    if (!keyField) continue;
    const isShow = valField ? valField.children.some((x) => x.field === 1 && x.wire === 0 && Number(x.value) === 1) : false;
    redDots[String(keyField.text != null ? keyField.text : keyField.value)] = { isShow };
  }
  return {
    activityId: num(1),
    progress: num(2),
    maxTarget: num(3),
    seenProgress: num(4),
    unlocked: flag(5),
    stages,
    giftReceived: flag(7),
    inviteeCount: num(8),
    pendingWelcomePopup: flag(9),
    shareSig: str(10),
    firstPieceSource: num(11),
    puzzlePieces: num(12),
    puzzlePieceCount: num(13),
    redDots,
  };
}

/** 活动列表（CSActivityList.res）：{1: repeated STActivityView activities, 2: repeated STActivityView pendingWelcomes} */
function parseActivityList(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return { activities: [], pendingWelcomes: [] }; }
  const pick = (n) => fields.filter((f) => f.field === n && f.children).map(parseActivityView);
  return { activities: pick(1), pendingWelcomes: pick(2) };
}

/** 活动邀请记录（CSActivityInviteeList.res）：{1: repeated STInvitee{1 nickname, 2 avatar, 3 profileSynced}} */
function parseActivityInvitees(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return []; }
  return fields.filter((f) => f.field === 1 && f.children).map((f) => {
    const num = (n) => {
      const hit = f.children.find((x) => x.field === n && x.wire === 0);
      return hit ? Number(hit.text != null ? hit.text : hit.value) || 0 : 0;
    };
    const str = (n) => {
      const hit = f.children.find((x) => x.field === n && x.wire === 2 && x.bytes);
      return hit ? hit.bytes.toString('utf8') : '';
    };
    return { nickname: str(1), avatar: str(2), profileSynced: num(3) };
  });
}

/** 活动档位奖励（CSActivityClaim.res field 1 → ResTaskReward{1 kind, 2 assetId, 3 count}） */
function parseActivityRewards(fields) {
  return (fields || []).filter((f) => f.field === 1 && f.children).map((f) => {
    const g = (n) => {
      const hit = f.children.find((x) => x.field === n && x.wire === 0);
      return hit ? Number(hit.text != null ? hit.text : hit.value) || 0 : 0;
    };
    return { kind: g(1), assetId: g(2), count: g(3) };
  });
}

function parseFriendBatch(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const fmt = (f) => {
    const present = new Set(f.children.map((c) => c.field));
    const node = (n) => f.children.find((x) => x.field === n && x.wire === 0) || null;
    const num = (n) => {
      const hit = node(n);
      return hit ? Number(hit.text != null ? hit.text : hit.value) || 0 : 0;
    };
    const flag = (n) => num(n) === 1;
    const str = (n) => {
      const hit = f.children.find((x) => x.field === n && x.bytes);
      return hit ? hit.bytes.toString('utf8').trim() : '';
    };
    const out = {
      uid: (node(1) || {}).text || '0',
      name: str(3),
      avatar: str(4),
      level: num(6),
      star: num(10),
      remark: str(11),
      likedToday: flag(12),
      canSteal: flag(13),
      canExpose: flag(14),
      canHire: flag(15),
      heat: num(16),
      exp: num(17),
      familyId: num(18),
      levelRank: num(19),
      hasSignatureDish: flag(20),
      moochOpenMs: num(8),
      startExposeMs: num(21),
      endExposeMs: num(22),
      startStealMs: num(23),
      startHireTm: num(25),
      inWhitelist: flag(26),
    };
    Object.defineProperty(out, '__fields', { value: present, enumerable: false });
    return out;
  };
  // SCFriendListBatch.ntf 的好友在 field 6；SCFriendDataChanged.ntf 在 field 3
  const rowField = fields.some((f) => f.field === 6 && f.children)
    ? 6
    : (fields.some((f) => f.field === 3 && f.children) ? 3 : 0);
  const friends = rowField
    ? fields.filter((f) => f.field === rowField && f.children).map(fmt)
    : [];
  const selfField = fields.find((f) => f.field === 10 && f.children);
  const self = selfField ? fmt(selfField) : null;
  if (!friends.length && !self) return null;
  return { friends, self };
}

/** 增量合并好友条目：按 uid 覆盖，只覆盖本次推送确实出现的字段（避免缺省 0 把雇佣时间等抹掉） */
function mergeFriendBatch(oldList, incoming) {
  const map = new Map((Array.isArray(oldList) ? oldList : []).map((f) => [String(f.uid), f]));
  for (const item of incoming || []) {
    const uid = String((item && item.uid) || '0');
    if (!uid || uid === '0') continue;
    const prev = map.get(uid) || {};
    const next = { ...prev };
    const fields = item.__fields;
    if (!fields) {
      Object.assign(next, item);
    } else {
      for (const [prop, fieldNo] of Object.entries(FRIEND_PROP_FIELDS)) {
        if (fields.has(fieldNo)) next[prop] = item[prop];
      }
    }
    next.uid = uid;
    map.set(uid, next);
  }
  return [...map.values()];
}

/** protobuf packed repeated varint → 数值数组 */
function packedVarints(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    let shift = 0;
    let v = 0;
    while (i < buf.length) {
      const b = buf[i++];
      v += (b & 0x7f) * Math.pow(2, shift);
      shift += 7;
      if (!(b & 0x80)) break;
    }
    out.push(v);
  }
  return out;
}

/**
 * CSRestOperate.res → 结算增量
 * 1 exp / 2 coin / 3 gainedExp / 4 gainedCoin / 6 sales[] {3:coin, 4:exp, 5:readyMs}
 */
function parseOperateRes(buf) {
  const fields = proto.parseFrame(buf);
  const g = (n) => {
    const f = fields.find((x) => x.field === n && x.wire === 0);
    return f ? Number(f.value) : null;
  };
  const sales = [];
  for (const f of fields) {
    if (f.field !== 6 || !f.children) continue;
    const gg = (n) => (f.children.find((x) => x.field === n && x.wire === 0) || {}).value;
    sales.push({ coin: Number(gg(3)) || 0, exp: Number(gg(4)) || 0, readyMs: Number(gg(5)) || 0 });
  }
  return { exp: g(1), coin: g(2), gainedExp: g(3), gainedCoin: g(4), sales };
}

/**
 * CSRestOperate.res 里的出餐台状态（抓包实证，field 11 下）：
 *   菜单槽 f4[]   {1: slotId, 2: dishId, 3: 库存份数}
 *   在售队列 f19[] {1: 实例 id, 2: dishId, 3: 可结算时间 ms}
 * 实例 id 复用自出餐位池（本次抓包 1396~1422 共 27 个），结算后该位空出可再上菜。
 */
function parseRestOperateState(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  let slots = null;
  let menu = null;
  const walk = (arr) => {
    for (const f of arr) {
      if (f.field === 11 && f.children) {
        const read19 = f.children.filter((c) => c.field === 19 && c.children).map((c) => {
          const n = (k) => Number((c.children.find((x) => x.field === k && x.wire === 0) || {}).text ?? 0) || 0;
          return { id: n(1), dishId: n(2), readyAt: n(3) };
        }).filter((s) => s.id > 0);
        const read4 = f.children.filter((c) => c.field === 4 && c.children).map((c) => {
          const n = (k) => Number((c.children.find((x) => x.field === k && x.wire === 0) || {}).text ?? 0) || 0;
          return { slotId: n(1), dishId: n(2), count: n(3) };
        }).filter((s) => s.dishId > 0);
        if (read19.length) slots = read19;
        if (read4.length) menu = read4;
      }
      if (f.children) walk(f.children);
    }
  };
  walk(fields);
  return slots || menu ? { slots, menu } : null;
}

/** 宠物状态（STPetState）：1 petId / 2 foodEndMs / 3 foodRemainMs / 6 guardRate / 7 colorGrade
 * 回包可能带 ClientDelta 包装，字段位置不固定，这里按"含毫秒级时间戳"特征扫描。
 */
function parsePetState(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const hits = [];
  const walk = (arr) => {
    for (const f of arr) {
      if (!f.children) continue;
      const num = (n) => {
        const c = f.children.find((x) => x.field === n && x.wire === 0);
        return c ? Number(c.value) : 0;
      };
      const petId = num(1);
      const foodEnd = num(2);
      const remain = num(3);
      if (petId > 0 || foodEnd > 1e9 || remain > 1e6) {
        hits.push({
          petId,
          foodEndMs: foodEnd,
          foodRemainMs: remain,
          guardRate: num(6),
          colorGrade: num(7),
        });
      }
      walk(f.children);
    }
  };
  walk(fields);
  if (!hits.length) return null;
  // 取字段最全的那条
  return hits.sort((a, b) => (b.petId > 0) + (b.foodEndMs > 0) + (b.foodRemainMs > 0)
    - ((a.petId > 0) + (a.foodEndMs > 0) + (a.foodRemainMs > 0)))[0];
}

/** 守护记录：1 todayRecovered / 2 records[]{1 seq,2 atMs,3 visitorUid,4 success,5 gold,6 petId,7 petName,8 visitorName,9 visitorAvatar,10 visitorLevel} */
function parsePetRecords(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const today = fields.find((f) => f.field === 1 && f.wire === 0);
  const str = (c, n) => {
    const hit = c.children.find((x) => x.field === n && x.bytes);
    if (!hit) return '';
    const s = hit.bytes.toString('utf8');
    return /^[\x20-\x7e\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]*$/.test(s) ? s.trim() : '';
  };
  const records = fields.filter((f) => f.field === 2 && f.children).map((f) => {
    const num = (n) => Number((f.children.find((x) => x.field === n && x.wire === 0) || {}).value) || 0;
    const big = (n) => (f.children.find((x) => x.field === n && x.wire === 0) || {}).text || '0';
    return {
      seq: big(1),
      atMs: num(2),
      visitorUid: big(3),
      success: num(4),
      gold: num(5),
      petId: num(6),
      petName: str(f, 7),
      visitorName: str(f, 8),
      visitorAvatar: str(f, 9),
      visitorLevel: num(10),
    };
  });
  // 回包里没有「今日追回」汇总字段，按记录的时间戳归到本地当天累加
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const todayRecovered = records
    .filter((r) => r.atMs >= todayMs && r.success)
    .reduce((sum, r) => sum + Number(r.gold || 0), 0);
  const todayField = today && Number(today.text) > 0 ? Number(today.text) : todayRecovered;
  return { todayRecovered: todayField, records };
}

/** 访问记录：1 entries[]{1 record(STSocialRecord), 2 level} */
function parseSocialRecords(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const str = (c, n) => {
    const hit = c.children.find((x) => x.field === n && x.bytes);
    if (!hit) return '';
    const s = hit.bytes.toString('utf8');
    return /^[\x20-\x7e\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef@.:/#_\-]*$/.test(s) ? s.trim() : '';
  };
  return fields.filter((f) => f.field === 1 && f.children).map((entry) => {
    const rec = entry.children.find((c) => c.field === 1 && c.children);
    const levelField = entry.children.find((c) => c.field === 2 && c.wire === 0);
    if (!rec) return null;
    const num = (n) => Number((rec.children.find((x) => x.field === n && x.wire === 0) || {}).value) || 0;
    const big = (n) => (rec.children.find((x) => x.field === n && x.wire === 0) || {}).text || '0';
    return {
      record: {
        type: num(1),
        uid: big(2),
        nickname: str(rec, 3),
        avatar: str(rec, 4),
        timeMs: num(5),
        dishId: num(7),
        targetUid: big(8),
        targetNickname: str(rec, 9),
        staySec: num(10),
        beforeBp: num(11),
        afterBp: num(12),
        coin: num(13),
        petName: str(rec, 18),
      },
      level: levelField ? Number(levelField.value) : 0,
    };
  }).filter(Boolean);
}

/** 偷取台：1 desk{1 stays[],2 evicted[]} / 2 teachableDishes(packed) / 3 hostUid */
function parseStealDesk(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return null; }
  const dishField = fields.find((f) => f.field === 2);
  let dishes = [];
  if (dishField && dishField.bytes) dishes = packedVarints(dishField.bytes);
  const desk = fields.find((f) => f.field === 1 && f.children);
  const stays = desk
    ? desk.children.filter((c) => c.field === 1 && c.children).map((c) => {
      const num = (n) => Number((c.children.find((x) => x.field === n && x.wire === 0) || {}).value) || 0;
      const big = (n) => (c.children.find((x) => x.field === n && x.wire === 0) || {}).text || '0';
      return { stayId: big(1), hostUid: big(2), thiefUid: big(3), thiefNickname: '', startMs: num(8) };
    })
    : [];
  return { dishes, stays };
}

/**
 * 餐厅操作回包（CSRestClearMenu / CSRestBuyDishStock / CSRestDiscardDishStock）
 * → 权威菜单 + 金币余额。
 * 实测结构（抓包 app/capture/flows.jsonl 2026-12-12 01:38 那批）：
 *   res.body(2) → restaurant(7) → menu(11) → repeated slot(4){1:slotId,2:dishId,3:count}
 *   res.body(2) → restaurant(7) → currency(9){1:币种,2:余额}
 * menu 为 null 表示回包里没有菜单字段（≠ 空菜单）。
 */
function parseMenuReply(buf) {
  let fields;
  try { fields = proto.parseFrame(buf); } catch { return { menu: null, gold: null }; }

  const findChain = (msg) => {
    for (const f of msg) {
      if (f.field === 7 && f.children) {
        const menuNode = f.children.find((c) => c.field === 11 && c.wire === 2);
        if (menuNode) {
          const slotNodes = (menuNode.children || []).filter((c) => c.field === 4 && c.children);
          const cur = f.children.find((c) => c.field === 9 && c.children);
          const goldNode = cur && cur.children.find((c) => c.field === 2 && c.wire === 0);
          const gold = goldNode ? Number(goldNode.value) : null;
          // 只有 f4 槽位才是菜单；f11 里是别的子字段（如 CSRestLearnDish.res 的 f11{3:{...}}）≠ 空菜单，不能清掉本地
          if (!slotNodes.length && menuNode.children && menuNode.children.length) {
            return { menu: null, gold };
          }
          const slots = slotNodes
            .map((c) => {
              const g = (n) => Number((c.children.find((x) => x.field === n && x.wire === 0) || {}).value) || 0;
              return { slotId: g(1), dishId: g(2), count: g(3) };
            })
            .filter((s) => s.dishId > 0 && s.slotId > 0);
          return { menu: slots, gold };
        }
      }
      if (f.children) {
        const hit = findChain(f.children);
        if (hit) return hit;
      }
    }
    return null;
  };

  const body = fields.find((f) => f.field === 2 && f.children);
  const hit = body ? findChain(body.children) : null;
  return hit || { menu: null, gold: null };
}

/** CSEnterGame.res → 背包物品 {itemId: count} */
function parseInventory(buf) {
  const player = proto.parseFrame(buf).find((f) => f.field === 1 && f.children);
  if (!player) return {};
  const items = {};
  for (const entry of player.children) {
    if (entry.field !== 10 || !entry.children) continue;
    const idField = entry.children.find((c) => c.field === 1 && c.wire === 0);
    const countWrap = entry.children.find((c) => c.field === 2 && c.children);
    const countField = countWrap && countWrap.children.find((c) => c.field === 1 && c.wire === 0);
    if (idField && countField) items[idField.value] = countField.value;
  }
  return items;
}

/** 大胃王统计：总数 + 分类型 */
function gourmetFromItems(items) {
  const byType = {};
  let total = 0;
  for (const [id, name] of Object.entries(GOURMET_ITEMS)) {
    const count = items[id] || 0;
    byType[name] = count;
    total += count;
  }
  return { total, byType };
}

/** 货币枚举（与客户端 CurrencyType 及 dex.js 一致：1=金币 2=钻石 3=点券） */
const CURRENCY_NAME = { 1: '金币', 2: '钻石', 3: '点券' };

/** ShopBuyReject 枚举（客户端协议） */
const SHOP_BUY_REJECT = {
  0: '', 1: '商品不存在', 2: '商品已下架', 3: '商品暂不出售', 4: '已达限购',
  5: '余额不足', 6: '资产校验未通过', 7: '平台拒绝', 8: '订单处理中',
  9: '商品已锁定', 10: '购买数量不合法',
};

/** CSShopDef.res → 商品定义列表（STShopDef：1 id / 2 name / 3 shelf / 4 currency / 5 price / 7 limitNum / 8 payload） */
function parseShopDefs(buf) {
  const fields = proto.parseFrame(buf);
  const list = [];
  for (const entry of fields) {
    if (entry.field !== 1 || !entry.children) continue;
    const get = (n) => entry.children.find((c) => c.field === n);
    const id = get(1);
    const nameField = get(2);
    const priceField = get(5);
    const currencyField = get(4);
    const pack = get(8);
    if (!id) continue;

    let itemId = null;
    let itemCount = 1;
    if (pack && pack.children) {
      const pid = pack.children.find((c) => c.field === 2 && c.wire === 0);
      const pcount = pack.children.find((c) => c.field === 3 && c.wire === 0);
      if (pid) itemId = pid.value;
      if (pcount) itemCount = pcount.value;
    }
    const price = priceField && priceField.wire === 0 ? priceField.value : 0;
    const currency = currencyField && currencyField.wire === 0 ? currencyField.value : 3;
    const limitField = get(7);
    const periodField = get(6);
    const originalField = get(11);
    list.push({
      shopId: id.value,
      name: nameField && nameField.bytes ? nameField.bytes.toString('utf8') : `商品 ${id.value}`,
      price,
      currency,
      currencyName: CURRENCY_NAME[currency] || `货币${currency}`,
      itemId,
      itemCount,
      gourmetName: itemId ? gourmetName(itemId, '') : '',
      // 免费档就是 0 价的那档（每日福利），与「是否限购」无关
      free: price === 0,
      limitNum: limitField && limitField.wire === 0 ? limitField.value : 0,
      limitPeriod: periodField && periodField.wire === 0 ? periodField.value : 0,
      originalPrice: originalField && originalField.wire === 0 ? originalField.value : null,
      dailyLimit: 1,
    });
  }
  return list;
}

/**
 * CSShopList.res → { shopId, bought, left }[]
 * 结构：1 items[] { 1 shopItemId, 2 bought, 3 left }，顶层 2 = diamond（点券余额）
 */
function parseShopStates(buf) {
  const fields = proto.parseFrame(buf);
  const out = [];
  for (const entry of fields) {
    if (entry.field !== 1 || !entry.children) continue;
    const get = (n) => entry.children.find((c) => c.field === n && c.wire === 0);
    const id = get(1);
    if (!id) continue;
    // 不限购的档位 left 是 uint64 的 -1（1.8e19），归一成 null 表示不限
    const rawLeft = get(3) ? get(3).value : null;
    const left = rawLeft != null && Number.isSafeInteger(rawLeft) && rawLeft >= 0 ? rawLeft : null;
    const rawBought = get(2) ? get(2).value : 0;
    out.push({
      shopId: id.value,
      bought: Number.isSafeInteger(rawBought) ? rawBought : 0,
      left,
    });
  }
  return out;
}

/**
 * CSShopBuy.res → { reject, pending, shopId, bought, left, currency, balance }
 * 客户端协议：1 reject(int32) / 2 state{1 shopItemId, 2 bought, 3 left} / 3 diamond(点券余额 uint64) / 4 pending
 * 商城大胃王用 CURRENCY_VOUCHER(3)，游戏里展示为「点券」，余额就是顶层 field 3 的 diamond。
 */
function parseShopBuy(buf) {
  const fields = proto.parseFrame(buf);
  const result = { reject: 0, pending: false, shopId: null, bought: null, left: null, currency: 3, balance: null };

  const rejectField = fields.find((f) => f.field === 1 && f.wire === 0);
  if (rejectField) result.reject = Number(rejectField.value ?? rejectField.text ?? 0);

  const state = fields.find((f) => f.field === 2 && f.children);
  if (state) {
    const num = (n) => {
      const hit = state.children.find((c) => c.field === n && c.wire === 0);
      if (!hit) return null;
      if (hit.text != null && /^-?\d+$/.test(String(hit.text))) {
        const big = BigInt(hit.text);
        if (big >= 0n && big <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(big);
        return null;
      }
      return Number.isSafeInteger(hit.value) && hit.value >= 0 ? hit.value : null;
    };
    result.shopId = num(1);
    result.bought = num(2);
    result.left = num(3);
  }

  const diamondField = fields.find((f) => f.field === 3 && f.wire === 0);
  if (diamondField) {
    const text = diamondField.text != null ? String(diamondField.text) : String(diamondField.value ?? '');
    if (/^\d+$/.test(text)) {
      const big = BigInt(text);
      if (big <= BigInt(Number.MAX_SAFE_INTEGER)) result.balance = Number(big);
    }
  }

  const pendingField = fields.find((f) => f.field === 4 && f.wire === 0);
  if (pendingField) result.pending = Boolean(pendingField.value);
  return result;
}

/** FoodieUseResult 子消息：1 totalPortions / 2 coin / 3 exp / 4 restLevel / 5 decorLevel / 8 portions[] */
function parseFoodie(node) {
  const out = { totalPortions: 0, coin: 0, exp: 0, restLevel: 0, decorLevel: 0, portions: [] };
  if (!node || !node.children) return out;
  for (const f of node.children) {
    if (f.wire === 0) {
      if (f.field === 1) out.totalPortions = f.value;
      else if (f.field === 2) out.coin = f.value;
      else if (f.field === 3) out.exp = f.value;
      else if (f.field === 4) out.restLevel = f.value;
      else if (f.field === 5) out.decorLevel = f.value;
    } else if (f.wire === 2 && f.children) {
      const row = {};
      for (const c of f.children) if (c.wire === 0) row[c.field] = c.value;
      out.portions.push({
        dishId: row[1] || 0, slotId: row[2] || 0, count: row[3] || 0,
        unitPrice: row[4] || 0, unitExp: row[5] || 0, coin: row[6] || 0, exp: row[7] || 0,
      });
    }
  }
  return out;
}

/**
 * CSItemUse.res → 使用结果
 * 单次：1 itemId / 2 count / 3 result / 4 foodie / 5 requiredPortions
 * 批量：6 results[]（每项 1 itemId / 2 num / 3 result / 4 foodie / 5 requiredPortions）
 */
function parseItemUse(buf) {
  const fields = proto.parseFrame(buf);
  const scalars = {};
  let single = null;
  const results = [];

  for (const f of fields) {
    if (f.wire === 0) scalars[f.field] = f.value;
    else if (f.wire === 2 && f.field === 4 && f.children) single = parseFoodie(f);
    else if (f.wire === 2 && f.field === 6 && f.children) {
      // field 6 每条就是一条结果（repeated，多条时会出现多个 field 6）
      const row = { itemId: 0, num: 0, result: 0, requiredPortions: 0, foodie: parseFoodie(null) };
      for (const c of f.children) {
        if (c.wire === 0) {
          if (c.field === 1) row.itemId = c.value;
          else if (c.field === 2) row.num = c.value;
          else if (c.field === 3) row.result = c.value;
          else if (c.field === 5) row.requiredPortions = c.value;
        } else if (c.wire === 2 && c.field === 4) row.foodie = parseFoodie(c);
      }
      results.push(row);
    }
  }

  const rows = results.length
    ? results
    : [{
      itemId: scalars[1] ?? null,
      num: scalars[2] ?? null,
      result: scalars[3] ?? null,
      requiredPortions: scalars[5] ?? null,
      foodie: single || parseFoodie(null),
    }];

  return { scalars, results: rows, batch: results.length > 0 };
}

/**
 * 汇总一次使用的结果：数量 / 金币 / 经验 / 份数
 * 金币与经验一律取自回包 foodie（2:coin、3:exp），不做任何估算或常量兜底。
 */
function summarizeItemUse(parsed, requested) {
  let used = 0;
  let coin = 0;
  let exp = 0;
  let portions = 0;
  let restLevel = null;
  let decorLevel = null;
  let failed = null;

  for (const row of parsed.results) {
    if (row.result != null && row.result !== 0) {
      failed = failed || row;
      continue;
    }
    used += Number(row.num != null ? row.num : requested) || 0;
    coin += Number(row.foodie.coin) || 0;
    exp += Number(row.foodie.exp) || 0;
    portions += Number(row.foodie.totalPortions) || 0;
    // 等级是当前餐厅状态，同一次使用内一致，取第一个有效值
    if (restLevel == null && row.foodie.restLevel != null) restLevel = row.foodie.restLevel;
    if (decorLevel == null && row.foodie.decorLevel != null) decorLevel = row.foodie.decorLevel;
  }

  if (!used && !failed) used = requested;
  return { used, coin, exp, portions, restLevel, decorLevel, failed };
}

/**
 * 使用日志正文：名称/数量来自请求（与回包 itemId 对齐），份数与收益来自回包 foodie，
 * 餐厅/装修等级也取自回包，缺字段时显示 -
 */
/** 时间戳 → 2026-12-12 11:03 */
function fmtDateTime(ms) {
  const n = Number(ms) || 0;
  if (!n) return '-';
  const d = new Date(n);
  const p = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 剩余毫秒 → 23小时59分 */
function fmtRemain(ms) {
  const n = Math.max(0, Number(ms) || 0);
  const totalMin = Math.floor(n / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m}分`;
  return m > 0 ? `${h}小时${m}分` : `${h}小时`;
}

/** 菜单填充日志：按 1/2/3 号槽输出「数量个菜名」，回包没有的槽算 0 个 */
function menuFillLog(menu) {
  const dishLib = require('./dish');
  const map = new Map((menu || []).map((m) => [Number(m.slotId), m]));
  const parts = [1, 2, 3].map((slotId) => {
    const hit = map.get(slotId);
    const dish = hit ? dishLib.dishById(hit.dishId) : null;
    return `${Number((hit && hit.count) || 0)}个${dish ? dish.display_name : '空'}`;
  });
  return `[菜单填充]填充了${parts.join('，')}`;
}

/** 按 uid 找好友名（日志里补一句人话，取不到就退回 uid 尾号） */
function formatUseLog({ name, used, portions, coin, exp, restLevel, decorLevel }) {
  const rest = restLevel == null ? '-' : restLevel;
  const decor = decorLevel == null ? '-' : decorLevel;
  return `[道具使用]您成功使用了${used}个${name}，本次售卖了${portions}道菜，获得了${coin}金币，${exp}经验，当前餐厅等级${rest}级，当前装修等级${decor}级。`;
}

class GameAccountSession {
  constructor(record) {
    this.id = record.id;
    this.record = record;
    this.ws = null;
    this.reqId = 1600 + Math.floor(Math.random() * 300);
    this.heartbeatTimer = null;
    this.retryTimer = null;
    this.stopped = false;
    // 销售样本（最近 window 条），用于推算加成与出餐速率
    this.salesAcc = { samples: [], lastPatchAt: 0 };
    // 运行日志与统计回调，由 manager 挂载
    this.onEvent = null;
    this.onStats = null;
    // 菜单回包刷新：单飞 Promise + 连续失败计数（避免每次操作都白等超时）
    this._menuRefresh = null;
    this._menuRefreshFails = 0;
    // 场景锁队列：_sceneTail 是队尾 Promise，_sceneKey 是当前锁住的场景
    this._sceneTail = null;
    this._sceneKey = null;
    // 当前所在场景的 uid（自己餐厅 = 自己的 uid；null = 还没建立场景）
    this.sceneUid = null;
    this._avatarBeat = 0;
  }

  emit(level, message) {
    if (typeof this.onEvent === 'function') this.onEvent(level, message);
  }

  stats(patch) {
    if (typeof this.onStats === 'function') this.onStats(patch);
  }

  snapshot() {
    const record = store.find(this.id) || this.record;
    return store.publicView(record);
  }

  nextId() {
    this.reqId = this.reqId >= 9980 ? 1600 : this.reqId + 1;
    return this.reqId;
  }

  /**
   * 场景锁：进入场景 → 执行对应操作 → 解锁。
   * 服务端把「当前所在场景」当会话级状态，锁住期间不能切到下一个场景，
   * 因此所有依赖场景的操作必须串行排队，绝不能并发发场景进入帧。
   */
  async withSceneLock(key, fn, leaveFn) {
    const prev = this._sceneTail || Promise.resolve();
    let release;
    const tail = new Promise((resolve) => { release = resolve; });
    this._sceneTail = tail;
    await prev;
    this._sceneKey = key;
    try {
      return await fn();
    } finally {
      // 操作执行完才解除锁：先按客户端实证发离场帧，再放开本地队列
      if (typeof leaveFn === 'function') {
        try { await leaveFn(); } catch { /* 离场失败不阻断解锁 */ }
      }
      this._sceneKey = null;
      if (this._sceneTail === tail) this._sceneTail = null;
      release();
    }
  }


  async start() {
    if (this.ws && !this.ws.closed) return this.snapshot();
    this.stopped = false;
    const record = store.find(this.id);
    if (!record) throw new Error('账号不存在');
    const cred = store.credentials(record);
    if (!cred.code && !cred.token) {
      throw new Error('该账号没有登录凭证，请填入 token / account_value / hash_key');
    }

    let templates;
    try {
      templates = loadTemplates();
    } catch (err) {
      store.patchRuntime(this.id, { status: 'error', lastError: err.message, running: false });
      throw err;
    }
    this.templates = templates;
    store.patchRuntime(this.id, { status: 'connecting', lastError: '', running: true });

    try {
      await this.connectOnce(cred);
    } catch (err) {
      this.clearTimers();
      if (this.ws) {
        try { this.ws.close(); } catch { /* ignore */ }
        this.ws = null;
      }
      store.patchRuntime(this.id, { status: 'error', lastError: err.message, running: false });
      throw err;
    }
    return this.snapshot();
  }

  /**
   * 第一段握手：用一次性登录 Code 连网关，发送 CSGetAccount.req 换出 openId / hashKey(uid) / qq1. 长期令牌。
   * 换取完成后关闭临时连接，随后由第二段连接使用换出的凭证走 CSLogin.req。
   */
  async exchangeCode(code) {
    const ws = new GameSocket(buildUrl({ code }));
    await ws.connect();
    try {
      await waitGatewayPass(ws);
      const wait = ws.waitFor('CSGetAccount.res', 12000);
      ws.send(proto.patchReqId(buildGetAccountFrame(this.templates.login, code), this.nextId()));
      const res = await wait;
      const acc = parseGetAccountRes(res);
      if (acc.retCode !== 0) {
        store.update(this.id, { clearCode: true });
        throw new Error(`token 无效或已过期（错误码 ${acc.retCode}），请重新抓取 token / account_value / hash_key`);
      }
      if (!acc.openId || !acc.token || !acc.hashKey) {
        store.update(this.id, { clearCode: true });
        throw new Error('token 校验失败：服务端未返回账号凭证，请重新抓取三值');
      }
      // 一次性 code 换出长期凭证后立刻落盘并清掉 code
      store.update(this.id, {
        accountValue: acc.openId,
        hashKey: acc.hashKey,
        token: acc.token,
        clearCode: true,
      });
      this.emit('normal', '已用 token 换出长期凭证，后续重连不再需要 token');
      return { accountValue: acc.openId, hashKey: acc.hashKey, token: acc.token, code: '' };
    } finally {
      ws.close();
    }
  }

  async connectOnce(cred) {
    // 每次连接/重连都按「设置」里的当前版本刷新模板，保存新版本后无需重启账号
    this.templates = gameVersion.applyToTemplates(this.templates);
    let activeCred = { ...cred };
    if (activeCred.code) {
      const bootstrapped = await this.exchangeCode(activeCred.code);
      activeCred = { ...activeCred, ...bootstrapped };
    }
    if (!activeCred.token || !activeCred.accountValue) {
      throw new Error('缺少游戏登录凭证，请重新填入 token / account_value / hash_key');
    }

    const url = buildUrl(activeCred);
    const ws = new GameSocket(url);
    await ws.connect();
    this.ws = ws;

    let sessionActive = false;
    ws.onClose(() => {
      this.clearTimers();
      if (!sessionActive || this.stopped) return;
      store.patchRuntime(this.id, { status: 'offline', lastError: '连接已断开，正在重连' });
      this.emit('warn', '游戏连接已断开，正在自动重连');
      // 掉线通知（QMsg）：已绑定 API Key 时推送一次
      notify.notifyOffline().catch(() => {});
      this.scheduleRetry();
    });

    ws.onMessage((msg) => {
      if (msg.type !== 'binary') return;
      const text = msg.data.toString('latin1');
      if (text.includes('CSEnterGame.res')) {
        const player = parsePlayer(msg.data);
        if (player) {
          store.patchRuntime(this.id, {
            playerName: player.name,
            uid: player.uid || '',
            level: player.level,
            exp: player.exp,
            expMax: player.expMax,
            decorLevel: player.decorLevel,
            decorValue: player.decorValue,
            mainFamilyId: player.mainFamilyId,
            star: player.star,
            menu: player.menu,
            staff: player.staff || [],
            learnedDishes: player.learned,
            gold: player.resources[1] ?? null,
            coupon: player.resources[3] ?? null,
            status: 'online',
            lastError: '',
            startedAt: new Date().toISOString(),
          });
          this.stats({ gold: player.resources[1] ?? null });
        }
        return;
      }
      if (text.includes('CSRestOperate.res')) {
        this.accumulateSales(msg.data);
        const restState = parseRestOperateState(msg.data);
        if (restState) {
          const old = store.find(this.id) || {};
          const patch = { restStateAt: new Date().toISOString() };
          if (restState.slots) patch.restSlots = restState.slots;
          if (restState.menu) patch.restMenu = restState.menu;
          // 出餐位 id 池只增不减：池子本身随账号变化，只能从真实回包里学习
          const pool = new Set((old.restSlotPool || []).map((x) => Number(x) || 0).filter(Boolean));
          for (const s of (restState.slots || [])) if (s.id) pool.add(Number(s.id));
          if (pool.size) patch.restSlotPool = [...pool].sort((a, b) => a - b);
          store.patchRuntime(this.id, patch);
        }
      }

      // 好友名单：进游戏后请求 CSFriendList 才会推送 SCFriendListBatch.ntf；之后变更走 SCFriendDataChanged.ntf
      if (text.includes('SCFriendListBatch.ntf')) {
        const batch = parseFriendBatch(msg.data);
        if (batch) {
          store.patchRuntime(this.id, { friends: batch.friends, friendsAt: new Date().toISOString() });
        }
      } else if (text.includes('SCFriendDataChanged.ntf')) {
        const batch = parseFriendBatch(msg.data);
        if (batch) {
          const rec = store.find(this.id) || {};
          store.patchRuntime(this.id, {
            friends: mergeFriendBatch(rec.friends, batch.friends),
            friendsAt: new Date().toISOString(),
          });
        }
      }

      // 任务定义 / 任务状态：个人页任务总览的数据源
      if (text.includes('CSTaskDef.res')) {
        const defs = parseTaskDefs(msg.data);
        if (defs) store.patchRuntime(this.id, { taskDefs: defs, taskDefsAt: new Date().toISOString() });
      }
      if (text.includes('CSTaskList.res')) {
        const states = parseTaskStates(msg.data, 1);
        if (states) {
          const rec = store.find(this.id) || {};
          store.patchRuntime(this.id, { taskStates: mergeTaskStates(rec.taskStates, states), taskStatesAt: new Date().toISOString() });
        }
      }
      if (text.includes('SCTaskChanged.ntf')) {
        const states = parseTaskStates(msg.data, 2);
        if (states) {
          const rec = store.find(this.id) || {};
          store.patchRuntime(this.id, { taskStates: mergeTaskStates(rec.taskStates, states), taskStatesAt: new Date().toISOString() });
        }
      }

      // 图鉴进度推送：图鉴分、已领位图、可领取数量
      if (text.includes('SCDexChanged.ntf')) {
        const families = parseDexChanged(msg.data);
        if (families) {
          const rec = store.find(this.id) || {};
          store.patchRuntime(this.id, {
            dexFamilies: mergeDexFamilies(rec.dexFamilies, families),
            dexAt: new Date().toISOString(),
          });
        }
      }

      const patch = scanResources(proto.parseFrame(msg.data));
      if (Object.keys(patch).length) {
        const next = {};
        if (patch[1] != null) next.gold = patch[1];
        if (patch[3] != null) next.coupon = patch[3];
        if (Object.keys(next).length) {
          store.patchRuntime(this.id, next);
          if (next.gold != null) this.stats({ gold: next.gold });
        }
      }
    });

    await waitGatewayPass(ws);
    const loginWait = ws.waitFor('CSLogin.res', 12000);
    ws.send(proto.patchReqId(buildLoginFrame(this.templates.login, activeCred.accountValue, activeCred.token), this.nextId()));
    const loginRes = await loginWait;
    const bootstrapped = parseLoginRes(loginRes);
    if (bootstrapped.retCode !== 0) {
      throw new Error(`游戏登录失败（错误码 ${bootstrapped.retCode}），凭证可能已失效，请重新抓取三值`);
    }
    this.emit('normal', '登录令牌校验通过');

    const patch = {};
    if (bootstrapped.openId && bootstrapped.openId !== activeCred.accountValue) patch.accountValue = bootstrapped.openId;
    if (bootstrapped.hashKey && bootstrapped.hashKey !== activeCred.hashKey) patch.hashKey = bootstrapped.hashKey;
    if (bootstrapped.token && bootstrapped.token !== activeCred.token) patch.token = bootstrapped.token;
    if (Object.keys(patch).length) {
      store.update(this.id, patch);
    }

    const enterWait = ws.waitFor('CSEnterGame.res', 15000);
    ws.send(proto.patchReqId(this.templates.enter, this.nextId()));
    const enterRes = await enterWait;
    const enterHead = parsePkgHead(enterRes);
    if (enterHead.retCode !== 0) {
      throw new Error(`进入餐厅失败（错误码 ${enterHead.retCode}），请重新抓取三值后重试`);
    }
    const player = parsePlayer(enterRes);
    if (!player) {
      throw new Error('登录成功但没有返回玩家数据：凭证可能已过期，请重新填入 token / account_value / hash_key');
    }
    sessionActive = true;
    store.patchRuntime(this.id, {
      playerName: player.name,
      level: player.level,
      exp: player.exp,
      expMax: player.expMax,
      gold: player.resources[1] ?? null,
      coupon: player.resources[3] ?? null,
      status: 'online',
      lastError: '',
      startedAt: new Date().toISOString(),
    });
    const items = parseInventory(enterRes);
    if (Object.keys(items).length) store.patchRuntime(this.id, { items, gourmet: gourmetFromItems(items) });
    this.stats({ gold: player.resources[1] ?? null });
    this.emit('normal', `进入餐厅：${player.name || '未知角色'} Lv.${player.level ?? '?'}，金币 ${player.resources[1] ?? '?'}`);

    // 客户端进游戏后固定先进入自己餐厅场景；没有「当前所在场景」后续偷师/揭发会被拒
    this.sceneUid = null;
    this.enterOwnScene()
      .catch((err) => this.emit('warn', `[场景]进入自己餐厅失败：${err.message}`));

    // 进游戏后先请求好友名单：服务端收到 CSFriendList.req 才会推送 SCFriendListBatch.ntf
    this.requestFriendList(10000)
      .then((r) => {
        if (r.pushed) this.emit('normal', `[好友]好友名单已同步（${r.friends.length} 位）`);
        else this.emit('warn', '[好友]等待好友名单推送超时');
      })
      .catch((err) => this.emit('warn', `[好友]同步失败：${err.message}`));

    // 客户端进游戏后固定会拉一次任务定义与任务状态，缺了任务名/分组只能靠配置表兜底
    this.syncTasks(10000)
      .then((r) => this.emit('normal', `[任务]已同步任务定义 ${r.defs} 条、任务状态 ${r.states} 条`))
      .catch((err) => this.emit('warn', `[任务]同步失败：${err.message}`));

    // 拉一次商城定义，供商城页面使用（失败不影响游戏会话）
    this.refreshShop().catch((err) => this.emit('warn', `商城数据获取失败：${err.message}`));

    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.closed) return;
      try {
        this.ws.send(proto.patchReqId(this.templates.heartbeat, this.nextId()));
        // 客户端在自己餐厅时每 20 秒发一次形象心跳；身处好友场景时不发
        this._avatarBeat += 1;
        if (this._avatarBeat % 4 === 0) {
          const rec = store.find(this.id) || {};
          const selfUid = String(rec.uid || '');
          if (selfUid && (!this.sceneUid || this.sceneUid === selfUid)) {
            const frame = proto.buildWithBody(
              proto.withMethod(this.templates.shopBuy, 'CSRestAvatarHeartbeat.req'),
              proto.serialize([{ field: 1, wire: 0, value: selfUid }]),
            );
            this.ws.send(proto.patchReqId(frame, this.nextId()));
          }
        }
      } catch {
        /* ignore */
      }
    }, HEARTBEAT_MS);
  }

  /**
   * 拉取好友名单：CSFriendList.req {2: 0} → CSFriendList.res，随后服务端推送 SCFriendListBatch.ntf。
   * 名单解析在 ws.onMessage 里统一写入运行时，这里等到推送帧到达即可（或超时返回）。
   */
  async requestFriendList(timeout = 8000) {
    if (!this.ws || this.ws.closed) throw new Error('账号未连接游戏');
    const base = this.templates.shopBuy;
    if (!base) throw new Error('缺少请求模板，请重新抓包');
    const ntfWait = this.ws.waitFor('SCFriendListBatch.ntf', timeout).catch(() => null);
    const body = proto.serialize([{ field: 2, wire: 0, value: 0 }]);
    const frame = proto.buildWithBody(proto.withMethod(base, 'CSFriendList.req'), body);
    this.ws.send(proto.patchReqId(frame, this.nextId()));
    const pushed = await ntfWait;
    const rec = store.find(this.id) || {};
    return { pushed: Boolean(pushed), friends: Array.isArray(rec.friends) ? rec.friends : [] };
  }

  /**
   * 拉取任务定义与任务状态：客户端进游戏后固定会发 CSTaskDef.req / CSTaskList.req（空体）。
   * 不主动请求就拿不到任务名与分组，成长任务会退化成配置表兜底。
   */
  async syncTasks(timeout = 8000) {
    if (!this.ws || this.ws.closed) throw new Error('账号未连接游戏');
    const out = { defs: 0, states: 0 };
    try {
      const defRes = await this.restCall('CSTaskDef.req', Buffer.alloc(0), 'CSTaskDef.res', timeout);
      const defs = parseTaskDefs(defRes);
      if (defs) {
        store.patchRuntime(this.id, { taskDefs: defs, taskDefsAt: new Date().toISOString() });
        out.defs = defs.length;
      }
    } catch (err) {
      this.emit('warn', `[任务]任务定义同步失败：${err.message}`);
    }
    try {
      const listRes = await this.restCall('CSTaskList.req', Buffer.alloc(0), 'CSTaskList.res', timeout);
      const states = parseTaskStates(listRes, 1);
      if (states) {
        const rec = store.find(this.id) || {};
        store.patchRuntime(this.id, {
          taskStates: mergeTaskStates(rec.taskStates, states),
          taskStatesAt: new Date().toISOString(),
        });
        out.states = states.length;
      }
    } catch (err) {
      this.emit('warn', `[任务]任务状态同步失败：${err.message}`);
    }
    return out;
  }

  /** 邮件列表：CSMailList.req 空体 → CSMailList.res（2026-12-25 01:46:54 抓包） */
  async mailList() {
    const res = await this.restCall('CSMailList.req', Buffer.alloc(0), 'CSMailList.res', 8000);
    const mails = parseMails(res);
    store.patchRuntime(this.id, { mails, mailsAt: new Date().toISOString() });
    return mails;
  }

  /**
   * 领取邮件附件：CSDrawAttach.req {1: bytes( varint(mailId) )}（抓包实证 body 0a 01 03 = 邮件 3）。
   * 回包先给奖励 {1 type, 2 id, 3 count} 再跟 ClientDelta；领取后重拉一次列表刷新未读/状态。
   */
  async drawMailAttach(mailId) {
    const id = Number(mailId) || 0;
    if (!id) throw new Error('缺少邮件 ID');
    const body = proto.serialize([{ field: 1, wire: 2, bytes: proto.writeVarint(id) }]);
    const res = await this.restCall('CSDrawAttach.req', body, 'CSDrawAttach.res', 10000);
    let reward = null;
    try {
      const r = proto.parseFrame(res).find((x) => x.field === 2 && x.children);
      if (r) {
        const g = (n) => { const c = r.children.find((x) => x.field === n && x.wire === 0); return c ? Number(c.value) || 0 : 0; };
        reward = { type: g(1), id: g(2), count: g(3) };
      }
    } catch { /* 回包奖励解析失败不影响已领取事实 */ }
    this.emit('normal', `[邮件]已领取邮件 ${id} 的附件奖励`);
    const fresh = await this.mailList().catch(() => null);
    const base = Array.isArray(fresh) ? fresh : ((store.find(this.id) || {}).mails || []);
    // 领取即视为已读：即便服务端仍回传 unread=1，本地也标 false，自动任务不会反复领同一封
    const mails = base.map((m) => (Number(m.mailId) === id ? { ...m, unread: false } : m));
    store.patchRuntime(this.id, { mails });
    return { ok: true, mailId: id, reward, mails };
  }

  /** 删除邮件：CSDelMail.req {1: bytes(varint mailId), 2: 0}（抓包实证 body 0a 01 03 10 00） */
  async delMail(mailId) {
    const id = Number(mailId) || 0;
    if (!id) throw new Error('缺少邮件 ID');
    const body = proto.serialize([
      { field: 1, wire: 2, bytes: proto.writeVarint(id) },
      { field: 2, wire: 0, value: 0 },
    ]);
    await this.restCall('CSDelMail.req', body, 'CSDelMail.res', 10000);
    const mails = await this.mailList().catch(() => null);
    if (!mails) {
      const rec = store.find(this.id) || {};
      const left = (rec.mails || []).filter((m) => Number(m.mailId) !== id);
      store.patchRuntime(this.id, { mails: left });
    }
    this.emit('normal', `[邮件]已删除邮件 ${id}`);
    return { ok: true, mailId: id, mails: mails || (store.find(this.id) || {}).mails || [] };
  }

  /** 系统公告：CSNoticeList.req 空体 → CSNoticeList.res（进游戏时客户端自动拉一次） */
  async noticeList() {
    const res = await this.restCall('CSNoticeList.req', Buffer.alloc(0), 'CSNoticeList.res', 8000);
    const notices = parseNotices(res);
    store.patchRuntime(this.id, { notices, noticesAt: new Date().toISOString() });
    return notices;
  }

  /** 活动列表：CSActivityList.req 空体 → CSActivityList.res（集拼图等活动，客户端进游戏/打开活动页时拉取） */
  async activityList() {
    const res = await this.restCall('CSActivityList.req', Buffer.alloc(0), 'CSActivityList.res', 8000);
    const parsed = parseActivityList(res);
    store.patchRuntime(this.id, {
      activities: parsed.activities,
      pendingWelcomes: parsed.pendingWelcomes,
      activitiesAt: new Date().toISOString(),
    });
    return parsed;
  }

  /** 活动邀请记录：CSActivityInviteeList.req {1: activityId} → {1: repeated STInvitee} */
  async activityInvitees(activityId) {
    const id = Number(activityId) || 0;
    if (!id) throw new Error('缺少活动 ID');
    const body = proto.serialize([{ field: 1, wire: 0, value: id }]);
    const res = await this.restCall('CSActivityInviteeList.req', body, 'CSActivityInviteeList.res', 8000);
    const invitees = parseActivityInvitees(res);
    const rec = store.find(this.id) || {};
    const at = new Date().toISOString();
    store.patchRuntime(this.id, {
      activityInvitees: { ...(rec.activityInvitees || {}), [id]: { activityId: id, invitees, at } },
    });
    return { activityId: id, invitees, at };
  }

  /** 领取活动档位奖励：CSActivityClaim.req {1: activityId, 2: stageId} → res {1: rewards, 2: activity} */
  async claimActivityStage(activityId, stageId) {
    const aid = Number(activityId) || 0;
    const sid = Number(stageId) || 0;
    if (!aid || !sid) throw new Error('缺少活动或档位 ID');
    const body = proto.serialize([
      { field: 1, wire: 0, value: aid },
      { field: 2, wire: 0, value: sid },
    ]);
    const res = await this.restCall('CSActivityClaim.req', body, 'CSActivityClaim.res', 10000);
    const fields = proto.parseFrame(res);
    const rewards = parseActivityRewards(fields);
    const actField = fields.find((f) => f.field === 2 && f.children);
    const updated = actField ? parseActivityView(actField) : null;
    let activities = null;
    try {
      const fresh = await this.activityList();
      activities = fresh.activities;
    } catch { /* 重拉失败时用回包活动覆盖本地缓存 */ }
    if (!activities && updated) {
      const rec = store.find(this.id) || {};
      activities = (rec.activities || []).map((a) => (Number(a.activityId) === aid ? updated : a));
      store.patchRuntime(this.id, { activities });
    }
    this.emit('normal', `[活动]已领取活动 ${aid} 第 ${sid} 档奖励`);
    return { ok: true, activityId: aid, stageId: sid, rewards, activity: updated, activities: activities || [] };
  }

  /**
   * 只读好友名片：CSFriendCard.req {1: uid}。不进场景、不产生任何互动。
   * 抓包实证回包：1 { 1 uid, 2 昵称, 4 餐厅等级, 5 星级, 6 经验, 9 装修档 }
   */
  async friendCard(uid, timeout = 8000) {
    if (!this.ws || this.ws.closed) throw new Error('账号未连接游戏');
    const target = String(uid || '');
    if (!/^\d+$/.test(target)) throw new Error('缺少好友 uid');
    const body = proto.serialize([{ field: 1, wire: 0, value: target }]);
    const res = await this.restCall('CSFriendCard.req', body, 'CSFriendCard.res', timeout);
    const fields = proto.parseFrame(res);
    const card = fields.find((x) => x.field === 1 && x.children);
    if (!card) throw new Error('好友名片回包为空');
    const text = (n) => {
      const c = card.children.find((x) => x.field === n && x.wire === 0);
      return c && c.text != null ? String(c.text) : null;
    };
    const num = (n) => {
      const v = text(n);
      return v == null ? null : Number(v);
    };
    const nameField = card.children.find((x) => x.field === 2 && x.bytes);
    const top = (n) => {
      const c = fields.find((x) => x.field === n && x.wire === 0);
      return c && c.text != null ? Number(c.text) : null;
    };
    return {
      uid: text(1) || target,
      name: nameField ? nameField.bytes.toString('utf8').trim() : '',
      level: num(4),
      star: num(5),
      exp: num(6),
      decorLevel: num(9),
      flags: { f2: top(2), f5: top(5), f7: top(7), f8: top(8) },
    };
  }

  /** 拉取商城商品定义与限购信息 */
  async refreshShop() {
    if (!this.ws || this.ws.closed) throw new Error('未连接游戏');
    if (!this.templates.shopDef) throw new Error('缺少商城请求模板');

    const defWait = this.ws.waitFor('CSShopDef.res', 8000);
    this.ws.send(proto.patchReqId(this.templates.shopDef, this.nextId()));
    const defRes = await defWait;
    const shop = parseShopDefs(defRes);
    store.patchRuntime(this.id, { shop, shopUpdatedAt: new Date().toISOString() });

    if (this.templates.shopList) {
      try {
        await this.syncShopStates();
      } catch {
        /* 限购信息缺失不影响商品列表 */
      }
    }
    this.emit('normal', `[商城] 已刷新商品 ${shop.length} 件，限购状态同步完成`);
    return shop;
  }

  /** 购买商品：重放 CSShopBuy.req，body = {1: shopId, 2: count} */
  /**
   * 拉一次 CSShopList，把每档的「已购 / 剩余」合并进商品定义。
   * 服务端在领完后会省略 left 字段，所以剩余量一律用 limitNum - bought 计算：
   * limitNum=0 表示不限购 → left=null。
   */
  async syncShopStates() {
    if (!this.ws || this.ws.closed) return false;
    if (!this.templates.shopList) return false;

    const wait = this.ws.waitFor('CSShopList.res', 6000);
    this.ws.send(proto.patchReqId(this.templates.shopList, this.nextId()));
    const res = await wait;
    const states = new Map(parseShopStates(res).map((x) => [x.shopId, x]));

    const record = store.find(this.id) || {};
    const shop = (record.shop || []).map((g) => {
      const st = states.get(g.shopId);
      if (!st) return g;
      const limit = Number(g.limitNum) || 0;
      return {
        ...g,
        bought: st.bought,
        left: limit > 0 ? Math.max(0, limit - st.bought) : null,
      };
    });
    const patch = { shop };
    // 顶层 field 2 = diamond，即当前点券余额
    const diamondField = proto.parseFrame(res).find((f) => f.field === 2 && f.wire === 0);
    if (diamondField) {
      const balance = Number(diamondField.text != null ? diamondField.text : diamondField.value);
      if (Number.isFinite(balance) && balance >= 0) patch.coupon = balance;
    }
    store.patchRuntime(this.id, patch);
    return true;
  }

  async buy(shopId, count = 1) {
    if (!this.ws || this.ws.closed) throw new Error('账号未连接游戏，无法购买');
    if (!this.templates.shopBuy) throw new Error('缺少购买请求模板，请重新抓包');
    const n = Math.max(1, Math.min(999, Math.floor(Number(count) || 1)));

    const body = proto.serialize([
      { field: 1, wire: 0, value: Number(shopId) },
      { field: 2, wire: 0, value: n },
    ]);
    const frame = proto.buildWithBody(this.templates.shopBuy, body);
    const wait = this.ws.waitFor('CSShopBuy.res', 12000);
    this.ws.send(proto.patchReqId(frame, this.nextId()));
    const res = await wait;
    const result = parseShopBuy(res);
    const success = result.reject === 0 && !result.pending;

    const record = store.find(this.id) || {};
    const shop = record.shop || [];
    const goods = shop.find((g) => Number(g.shopId) === Number(shopId));
    const itemName = (goods && goods.gourmetName)
      || (() => {
        const list = require('./data/ResItem.json');
        const hit = list.find((x) => Number(x.item_id) === Number(goods && goods.itemId));
        return hit ? hit.name : `物品 ${goods && goods.itemId}`;
      })();
    const unit = Number(goods && goods.price) || 0;
    const currency = Number((goods && goods.currency) || result.currency || 3);
    const currencyName = (goods && goods.currencyName) || CURRENCY_NAME[currency] || '点券';

    if (success) {
      const items = { ...(record.items || {}) };
      // 购买回包只带余额与限购状态，道具到账按商品定义累加（重进游戏后以服务端背包为准）
      if (goods && goods.itemId) {
        items[goods.itemId] = (Number(items[goods.itemId]) || 0) + (Number(goods.itemCount) || 1) * n;
      }
      const patch = { items, gourmet: gourmetFromItems(items) };
      if (result.balance != null) {
        if (currency === 3) patch.coupon = result.balance;
        else if (currency === 1) patch.gold = result.balance;
      }
      // 同步该档的限购状态，避免免费档领完后还显示「领取」
      patch.shop = shop.map((g) => {
        if (Number(g.shopId) !== Number(shopId)) return g;
        const next = { ...g };
        if (result.bought != null) next.bought = result.bought;
        const limit = Number(g.limitNum) || 0;
        if (result.left != null) next.left = result.left;
        else if (limit > 0 && result.bought != null) next.left = Math.max(0, limit - result.bought);
        return next;
      });

      store.patchRuntime(this.id, patch);

      // 领完/买满后立刻同步一次限购状态（失败不影响成交）
      this.syncShopStates().catch(() => {});

      if (goods && goods.free) {
        this.emit('normal', `[商城领取]成功领取了${n}个${itemName}。`);
      } else {
        const tail = result.balance != null ? `，余额${result.balance}${currencyName}` : '';
        this.emit('normal', `[商城购买]购买了${n}个${itemName}，单个${unit}${currencyName}，合计${unit * n}${currencyName}${tail}`);
      }
    } else {
      const rejectText = SHOP_BUY_REJECT[result.reject] || `错误码${result.reject}`;
      this.emit('warn', `购买商品 ${shopId} 失败：${rejectText}${result.pending ? '（处理中）' : ''}`);
    }

    return { ok: success, shopId: Number(shopId), count: n, ...result };
  }

  /**
   * 累积销售样本：用于推算菜品加成与出餐速率。
   * readyMs 是服务端的完成时间戳，同一批里 (最后-最先)/份数 即真实出餐间隔。
   */
  accumulateSales(buf) {
    let parsed;
    try { parsed = parseOperateRes(buf); } catch { return; }
    if (!parsed || !parsed.sales.length) return;

    const acc = this.salesAcc;
    for (const sale of parsed.sales) {
      acc.samples.push({ coin: sale.coin, exp: sale.exp, readyMs: sale.readyMs });
    }
    if (acc.samples.length > 200) acc.samples = acc.samples.slice(-200);

    const now = Date.now();
    if (now - acc.lastPatchAt < 4000) return;
    acc.lastPatchAt = now;

    const patch = { salesSamples: acc.samples.slice(-80) };
    const withMs = acc.samples.filter((x) => x.readyMs > 0);
    if (withMs.length >= 8) {
      const ms = withMs.map((x) => x.readyMs).sort((a, b) => a - b);
      const spanMs = ms[ms.length - 1] - ms[0];
      if (spanMs > 0) patch.salesRate = { portions: ms.length, spanMs };
    }
    store.patchRuntime(this.id, patch);
  }

  /** 发一帧餐厅操作类请求并等回包 */
  async restCall(method, body, resMethod, timeout = 10000) {
    if (!this.ws || this.ws.closed) throw new Error('账号未连接游戏');
    const base = this.templates.shopBuy;
    if (!base) throw new Error('缺少请求模板，请重新抓包');
    const frame = proto.buildWithBody(proto.withMethod(base, method), body);
    const wait = this.ws.waitFor(resMethod, timeout);
    this.ws.send(proto.patchReqId(frame, this.nextId()));
    return wait;
  }

  /** 餐厅升级：CSRestUpgradeLevel.req 空体 → res {1 level, 2 exp, 3 coin} */
  async upgradeLevel() {
    const res = await this.restCall('CSRestUpgradeLevel.req', Buffer.alloc(0), 'CSRestUpgradeLevel.res', 12000);
    const f = proto.parseFrame(res);
    const g = (n) => { const c = f.find((x) => x.field === n && x.wire === 0); return c && c.text != null ? Number(c.text) || 0 : null; };
    const level = g(1); const exp = g(2); const coin = g(3);
    const patch = {};
    if (level != null) patch.level = level;
    if (exp != null) patch.exp = exp;
    if (coin != null) patch.gold = coin;
    if (Object.keys(patch).length) store.patchRuntime(this.id, patch);
    this.emit('normal', level != null
      ? `[餐厅升级]成功升级到${level}级，当前经验${exp != null ? exp : '—'}，剩余金币${coin != null ? coin : '—'}。`
      : '[餐厅升级]已提交升级请求，服务端未返回新等级');
    return { ok: true, level, exp, coin };
  }

  /** 餐厅升星：CSRestUpgradeStar.req 空体 → res {1 star, 2 coin} */
  async upgradeStar() {
    const res = await this.restCall('CSRestUpgradeStar.req', Buffer.alloc(0), 'CSRestUpgradeStar.res', 12000);
    const f = proto.parseFrame(res);
    const g = (n) => { const c = f.find((x) => x.field === n && x.wire === 0); return c && c.text != null ? Number(c.text) || 0 : null; };
    const star = g(1); const coin = g(2);
    const patch = {};
    if (star != null) patch.star = star;
    if (coin != null) patch.gold = coin;
    if (Object.keys(patch).length) store.patchRuntime(this.id, patch);
    this.emit('normal', star != null
      ? `[餐厅升星]成功升到${star}星，剩余金币${coin != null ? coin : '—'}。`
      : '[餐厅升星]已提交升星请求，服务端未返回新星级');
    return { ok: true, star, coin };
  }

  /**
   * 领取任务奖励：CSTaskClaim.req {1: taskId}（claimMode 0=普通，客户端只在分享任务发 1）
   * res {1 changed[], 2 claimMode, 3 rewards[], 4 claimQuotas[], 5 multiplier}
   */
  async claimTask(taskId) {
    const id = Number(taskId) || 0;
    if (!id) throw new Error('缺少任务 ID');
    // 抓包实证：客户端发 {1: taskId, 4: 0}（TASK_CLAIM_NORMAL）
    const body = proto.serialize([
      { field: 1, wire: 0, value: id },
      { field: 4, wire: 0, value: 0 },
    ]);
    const res = await this.restCall('CSTaskClaim.req', body, 'CSTaskClaim.res', 12000);
    const changed = parseTaskStates(res, 1);
    if (changed) {
      const rec = store.find(this.id) || {};
      store.patchRuntime(this.id, { taskStates: mergeTaskStates(rec.taskStates, changed), taskStatesAt: new Date().toISOString() });
    }
    // 领完立刻拉一次全量任务状态：下一个成长任务是服务端这时才下发的，
    // 只合并 claim 回包里的 changed 会让个人页停留在旧任务上。
    try {
      const listRes = await this.restCall('CSTaskList.req', Buffer.alloc(0), 'CSTaskList.res', 8000);
      const all = parseTaskStates(listRes, 1);
      if (all) {
        const rec = store.find(this.id) || {};
        store.patchRuntime(this.id, { taskStates: mergeTaskStates(rec.taskStates, all), taskStatesAt: new Date().toISOString() });
      }
    } catch { /* 全量同步失败不影响领取结果，SCTaskChanged.ntf 仍会补 */ }
    const f = proto.parseFrame(res);
    const rewards = f.filter((x) => x.field === 3 && x.children).map((r) => {
      const g = (n) => { const c = r.children.find((y) => y.field === n && y.wire === 0); return c && c.text != null ? Number(c.text) || 0 : 0; };
      return { kind: g(1), assetId: g(2), count: g(3) };
    });
    const defs = (store.find(this.id) || {}).taskDefs || [];
    const def = defs.find((d) => Number(d.taskId) === id);
    this.emit('normal', `[任务领取]成功领取了${def ? def.name : id}任务奖励。`);
    return { ok: true, taskId: id, changed: changed || [], rewards };
  }

  /**
   * 分享奖励：不需要真的分享给好友，客户端只上报两次分享动作再领任务。
   * 抓包实证（04:02:06 / 04:02:09 / 04:02:10）：
   *   CSTaskShareReport.req {3:1 分享场景, 4:1 分享类型, 5:2 渠道, 7:9000 窗口ID, 8:opType}
   *   opType=1（发起）→ opType=2（完成）→ CSTaskClaim.req {1: taskId, 4: 0}
   */
  async claimShareReward(taskId) {
    const id = Number(taskId) || 21;
    const defs = (store.find(this.id) || {}).taskDefs || [];
    const shareTask = defs.find((d) => Number(d.group) === 4);
    const target = shareTask ? Number(shareTask.taskId) : id;
    for (const opType of [1, 2]) {
      const body = proto.serialize([
        { field: 3, wire: 0, value: 1 },
        { field: 4, wire: 0, value: 1 },
        { field: 5, wire: 0, value: 2 },
        { field: 7, wire: 0, value: 9000 },
        { field: 8, wire: 0, value: opType },
      ]);
      await this.restCall('CSTaskShareReport.req', body, 'CSTaskShareReport.res', 10000);
    }
    const result = await this.claimTask(target);
    const def = defs.find((d) => Number(d.taskId) === target);
    this.emit('normal', `[分享奖励]已完成${def ? def.name : '分享有礼'}分享并领取奖励。`);
    return { ok: true, taskId: target, ...result };
  }

  /**
   * 领取图鉴档位奖励：CSDexClaim.req {1: stage, 2: familyId}
   * res {1: stages[], 2: familyId} —— stages 是本次真正领到的档位，客户端据此更新已领位图。
   * stage=0 在客户端 model 里是合法的「一键领取」写法，但没有抓包实证，
   * 所以一键领取走「逐个可领档位提交」这条已验证路径。
   */
  async dexClaim(stage, familyId) {
    const st = Number(stage) || 0;
    const fam = Number(familyId) || 0;
    if (!fam) throw new Error('缺少菜系 ID');
    if (st < 0 || st > 256) throw new Error('档位编号不合法');
    const body = proto.serialize([
      { field: 1, wire: 0, value: st },
      { field: 2, wire: 0, value: fam },
    ]);
    const res = await this.restCall('CSDexClaim.req', body, 'CSDexClaim.res', 12000);
    const fields = proto.parseFrame(res);
    const resFam = fields.find((f) => f.field === 2 && f.wire === 0);
    if (resFam && Number(resFam.text) !== fam) {
      throw new Error('领取回包菜系不匹配');
    }
    const packed = fields.find((f) => f.field === 1 && f.bytes);
    const stages = [
      ...(packed ? packedVarints(packed.bytes) : []),
      ...fields.filter((f) => f.field === 1 && f.wire === 0).map((f) => Number(f.text)),
    ].filter((n) => Number.isInteger(n) && n > 0);

    const rec = store.find(this.id) || {};
    const list = mergeDexFamilies(rec.dexFamilies, []);
    const entry = list.find((f) => Number(f.familyId) === fam)
      || { familyId: fam, points: 0, claimedHex: '', claimableCount: 0 };
    entry.claimedHex = dexMarkClaimed(entry.claimedHex, stages);
    entry.claimableCount = Math.max(0, Number(entry.claimableCount || 0) - stages.length);
    store.patchRuntime(this.id, { dexFamilies: list, dexAt: new Date().toISOString() });

    this.emit('normal', stages.length
      ? `[图鉴领取]已领取${fam}系第${stages.join('、')}档奖励。`
      : `[图鉴领取]第${st || 0}档没有可领取的奖励`);
    return { ok: true, familyId: fam, stage: st, stages };
  }

  /**
   * 重新向服务端要一次餐厅快照（CSEnterGame.req → CSEnterGame.res field 11）。
   * 份数 / 等级 / 装修 / 菜系必须来自回包，不能用本地加减代替。
   * 失败不抛错（返回 null），调用方退回本地估算并标记 menuSource='local'。
   */
  async refreshMenu(timeout = 6000) {
    if (!this.ws || this.ws.closed || !this.templates.enter) return null;
    if (this._menuRefreshFails >= 3) return null;
    if (this._menuRefresh) return this._menuRefresh;

    this._menuRefresh = (async () => {
      try {
        const wait = this.ws.waitFor('CSEnterGame.res', timeout);
        this.ws.send(proto.patchReqId(this.templates.enter, this.nextId()));
        const res = await wait;
        const player = parsePlayer(res);
        if (!player) throw new Error('回包里没有玩家/餐厅数据');

        const patch = { menuSource: 'reply', menuAt: new Date().toISOString() };
        if (player.menu && player.menu.length) patch.menu = player.menu;
        if (player.level != null) patch.level = player.level;
        if (player.uid) patch.uid = player.uid;
        if (player.exp != null) patch.exp = player.exp;
        if (player.expMax != null) patch.expMax = player.expMax;
        if (player.decorLevel != null) patch.decorLevel = player.decorLevel;
        if (player.decorValue != null) patch.decorValue = player.decorValue;
        if (player.mainFamilyId != null) patch.mainFamilyId = player.mainFamilyId;
        if (player.star != null) patch.star = player.star;
        if (player.staff) patch.staff = player.staff;
        if (player.learned && player.learned.length) patch.learnedDishes = player.learned;
        if (player.resources[1] != null) patch.gold = player.resources[1];
        if (player.resources[3] != null) patch.coupon = player.resources[3];
        store.patchRuntime(this.id, patch);

        this._menuRefreshFails = 0;
        return player;
      } catch (err) {
        this._menuRefreshFails += 1;
        this.emit('warn', `菜单回包刷新失败：${err.message}${this._menuRefreshFails >= 3 ? '（已停止自动刷新，重启账号可恢复）' : ''}`);
        return null;
      } finally {
        this._menuRefresh = null;
      }
    })();

    return this._menuRefresh;
  }

  /**
   * 用操作回包覆盖本地菜单（份数只认回包）。
   * 回包缺菜单字段时才补一次全量快照；仍失败才退回本地估算，并标记 menuSource='local'。
   */
  async settleMenu(res, fallback) {
    const reply = parseMenuReply(res);
    if (reply.menu) {
      const patch = { menu: reply.menu, menuSource: 'reply', menuAt: new Date().toISOString() };
      if (reply.gold != null) patch.gold = reply.gold;
      store.patchRuntime(this.id, patch);
      return { menu: reply.menu, menuSource: 'reply', gold: reply.gold };
    }
    const player = await this.refreshMenu();
    const after = store.find(this.id) || {};
    if (player) {
      return { menu: after.menu || fallback, menuSource: 'reply', gold: after.gold ?? null };
    }
    store.patchRuntime(this.id, { menu: fallback, menuSource: 'local' });
    return { menu: fallback, menuSource: 'local', gold: null };
  }

  /** 清空菜单：CSRestClearMenu.req（空体），回包 field 11 为空即全部清空 */
  async clearMenu() {
    const res = await this.restCall('CSRestClearMenu.req', Buffer.alloc(0), 'CSRestClearMenu.res');
    const record = store.find(this.id) || {};
    // 本地兜底：菜品保留、份数归零（正常路径会被回包覆盖）
    const fallback = (record.menu || []).map((m) => ({ ...m, count: 0 }));
    const settled = await this.settleMenu(res, fallback);
    this.emit('normal', menuFillLog(settled.menu));
    return {
      ok: true,
      menu: settled.menu,
      menuSource: settled.menuSource,
      gold: settled.gold,
      raw: res.length,
    };
  }

  /**
   * 学习新菜：CSRestLearnDish.req {1: dishId}（抓包 2026-12-25 01:40:18 实证 body 08f0ac06 = 104048）。
   * 客户端「学习并替换」顺序：CSRestLearnDish → CSRestDiscardDishStock → CSRestBuyDishStock；
   * 不先学新菜，未解锁的高级菜在 BuyDishStock 会被拒。回包 f11 无槽位，不能当菜单覆盖。
   */
  async learnDish(dishId) {
    const id = Number(dishId) || 0;
    if (!id) throw new Error('缺少菜品 ID');
    const body = proto.serialize([{ field: 1, wire: 0, value: id }]);
    const res = await this.restCall('CSRestLearnDish.req', body, 'CSRestLearnDish.res', 12000);
    const record = store.find(this.id) || {};
    const list = Array.isArray(record.learnedDishes) ? record.learnedDishes.map(Number) : [];
    if (!list.includes(id)) list.push(id);
    store.patchRuntime(this.id, { learnedDishes: list });
    const d = require('./dish').dishById(id);
    const name = (d && d.name) || String(id);
    this.emit('normal', `[学习菜品]已学会新菜：${name}`);
    return { ok: true, dishId: id, name, bytes: res.length };
  }

  /** 移除单个槽位的菜品：CSRestDiscardDishStock.req {1: dishId, 2: slotId} */
  async removeSlotDish(dishId, slotId) {
    const body = proto.serialize([
      { field: 1, wire: 0, value: Number(dishId) },
      { field: 2, wire: 0, value: Number(slotId) },
    ]);
    const res = await this.restCall('CSRestDiscardDishStock.req', body, 'CSRestDiscardDishStock.res');
    const record = store.find(this.id) || {};
    const fallback = (record.menu || []).filter((m) => Number(m.slotId) !== Number(slotId));
    const settled = await this.settleMenu(res, fallback);
    this.emit('normal', menuFillLog(settled.menu));
    return { ok: true, menu: settled.menu, menuSource: settled.menuSource, gold: settled.gold };
  }

  /**
   * 补充食材：CSRestBuyDishStock.req
   * 单个槽：{1: dishId, 2: count}；多个槽：{3: [{1: dishId, 2: count}]}
   */
  async buyDishStock(items) {
    const list = (Array.isArray(items) ? items : [items])
      .map((x) => ({ dishId: Number(x.dishId), count: Math.max(1, Math.floor(Number(x.count) || 0)) }))
      .filter((x) => x.dishId > 0 && x.count > 0);
    if (!list.length) throw new Error('没有可补充的菜品');

    let body;
    if (list.length === 1) {
      body = proto.serialize([
        { field: 1, wire: 0, value: list[0].dishId },
        { field: 2, wire: 0, value: list[0].count },
      ]);
    } else {
      body = proto.serialize(list.map((x) => ({
        field: 3,
        wire: 2,
        bytes: proto.serialize([
          { field: 1, wire: 0, value: x.dishId },
          { field: 2, wire: 0, value: x.count },
        ]),
      })));
    }

    const res = await this.restCall('CSRestBuyDishStock.req', body, 'CSRestBuyDishStock.res', 12000);
    const delta = (() => { try { return parseOperateRes(res); } catch { return null; } })();

    const record = store.find(this.id) || {};
    const max = require('./dish').shelfMax(record.level);
    // 本地兜底估算（回包到手会整份覆盖，绝不把估算当真相）
    const guess = (record.menu || []).map((m) => {
      const hit = list.find((x) => x.dishId === Number(m.dishId));
      if (!hit) return m;
      return { ...m, count: Math.min(max, Number(m.count || 0) + hit.count) };
    });

    const settled = await this.settleMenu(res, guess);
    const after = store.find(this.id) || {};
    this.emit('normal', menuFillLog(settled.menu));

    return {
      ok: true,
      menu: settled.menu,
      menuSource: settled.menuSource,
      items: list,
      gold: settled.gold ?? after.gold ?? (delta && delta.coin) ?? null,
    };
  }

  /**
   * 自动添加：给当前菜单的每个槽补满（等价客户端「今日菜单-自动添加」）。
   * 若菜单为空，则按已学菜谱里本菜系的顺序取前 N 道补齐。
   */
  async autoAddDishes() {
    const record = store.find(this.id) || {};
    const dishLib = require('./dish');
    const max = dishLib.shelfMax(record.level);
    const slotTotal = dishLib.slotCount(record.level);

    let menu = (record.menu || []).slice().sort((a, b) => Number(a.slotId) - Number(b.slotId));
    if (menu.length < slotTotal) {
      const learned = new Set((Array.isArray(record.learnedDishes) ? record.learnedDishes : []).map(Number));
      // 一键添加按「当前等级、等级-1、等级-2」取最高级的几道菜；
      // 配置表按 sort_id 升序（低级在前），不排序就会补出最低级的三道菜。
      const pool = dishLib.dishesOfFamily(record.mainFamilyId, record.level)
        .filter((d) => d.unlocked && learned.has(d.dishId))
        .sort((a, b) => b.level - a.level);
      const used = new Set(menu.map((m) => Number(m.dishId)));
      for (let slotId = 1; slotId <= slotTotal && menu.length < slotTotal; slotId += 1) {
        if (menu.some((m) => Number(m.slotId) === slotId)) continue;
        const pick = pool.find((d) => !used.has(d.dishId));
        if (!pick) break;
        used.add(pick.dishId);
        menu.push({ slotId, dishId: pick.dishId, count: 0 });
      }
    }
    menu.sort((a, b) => Number(a.slotId) - Number(b.slotId));

    // 只补「缺口」（库存 = 5500）× 每份 stock_cost，满库存时绝不重复购买
    const items = menu
      .map((m) => ({ dishId: Number(m.dishId), count: max - Number(m.count || 0) }))
      .filter((x) => x.dishId > 0 && x.count > 0);
    if (!items.length) {
      return { ok: true, autoAdded: true, slots: 0, perSlot: 0, added: 0, menu: record.menu || [] };
    }

    const result = await this.buyDishStock(items);
    const added = items.reduce((a, x) => a + x.count, 0);
    return { ...result, autoAdded: true, slots: items.length, perSlot: max, added, items };
  }

  /* ------------------------------ 员工 ------------------------------ */

  /** 操作后落库：优先用回包里的完整名册覆盖，回包没带名册才补拉一次快照 */
  async settleStaff(res, fallback) {
    const delta = parseStaffDelta(res);
    if (delta && delta.staff) {
      const patch = { staff: delta.staff, staffAt: new Date().toISOString() };
      if (delta.gold != null) patch.gold = delta.gold;
      store.patchRuntime(this.id, patch);
      return { staff: delta.staff, source: 'reply', gold: delta.gold };
    }
    if (fallback) {
      const record = store.find(this.id) || {};
      const staff = fallback(record.staff || []);
      store.patchRuntime(this.id, { staff, staffAt: new Date().toISOString() });
      return { staff, source: 'local', gold: null };
    }
    const player = await this.refreshMenu();
    return { staff: (store.find(this.id) || {}).staff || [], source: player ? 'reply' : 'local', gold: null };
  }

  /** 员工显示名：好友用昵称，系统员工用配置模板名 */
  staffName(entry) {
    if (!entry) return '员工';
    const record = store.find(this.id) || {};
    if (entry.uid && String(entry.uid) !== '0') {
      const friend = (record.friends || []).find((f) => String(f.uid) === String(entry.uid));
      if (friend && friend.name) return friend.name;
    }
    const tpl = require('./staff').templateName(entry.staffId);
    if (tpl) return tpl;
    if (entry.uid && String(entry.uid) !== '0') return `好友 ${String(entry.uid).slice(-4)}`;
    return `员工 ${String(entry.staffId || entry.id || '').slice(-4)}`;
  }

  /** 雇佣好友：CSRestHireStaff.req {2: uid, 3: job}；staffId 留空表示好友雇佣 */
  async hireStaff(uid, job) {
    const body = proto.serialize([
      { field: 2, wire: 0, value: String(uid) },
      { field: 3, wire: 0, value: Number(job) },
    ]);
    const ntfWait = this.ws && !this.ws.closed
      ? this.ws.waitFor('SCRestStaffHireResult.ntf', 12000).catch(() => null)
      : Promise.resolve(null);
    const res = await this.restCall('CSRestHireStaff.req', body, 'CSRestHireStaff.res', 12000);
    const accepted = (() => {
      try {
        const f = proto.parseFrame(res).find((x) => x.field === 2 && x.wire === 0);
        return f ? Number(f.text) === 1 : false;
      } catch { return false; }
    })();

    let hired = await (async () => {
      const ntf = await ntfWait;
      if (!ntf) return null;
      try {
        const fields = proto.parseFrame(ntf);
        const entry = fields.find((x) => x.field === 4 && x.children);
        if (!entry) return null;
        return parseStaffList([{ field: 6, children: entry.children }])[0] || null;
      } catch { return null; }
    })();

    const settled = await this.settleStaff(res, hired
      ? (list) => list.concat([hired])
      : null);

    // 通知可能丢，但进场快照（CSEnterGame.res）里的雇员室是权威数据：
    // 只要这位好友已经在名册里，就说明雇佣确实成了，别再报「未返回员工信息」。
    if (!hired) {
      hired = (settled.staff || []).find((s) => String(s.uid) === String(uid)) || null;
    }

    // 服务端没确认（岗位已满 / 好友不可雇佣 / 通知没到）时不能当成功返回，
    // 否则页面会提示「已雇佣」而雇员室里根本没多出人。
    if (!hired && !accepted) throw new Error('雇佣请求被服务端拒绝（岗位已满或好友当前不可雇佣）');

    const jobText = require('./staff').jobName(job);
    const who = hired ? String(hired.uid || uid) : String(uid);
    if (hired) {
      this.emit('normal', `[好友雇佣]成功雇佣了${who}当${jobText}，他的金币加成是+${Math.round((Number(hired.coinBp) || 0) / 100)}%，花费了${hired.price}金币，到期时间为${fmtDateTime(hired.expireMs)}。`);
    } else {
      this.emit('normal', `[好友雇佣]已提交雇佣${who}为${jobText}，服务端还没返回员工信息`);
    }
    return {
      ok: true,
      uid: String(uid),
      job: Number(job),
      pending: accepted,
      confirmed: Boolean(hired),
      hired,
      staffSource: settled.source,
      refreshed: settled.source === 'reply',
    };
  }

  /** 预设岗位：CSRestStaffChangeJob.req {1: ids[], 2: job} */
  async changeStaffJob(ids, job) {
    const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x)).filter((x) => /^\d+$/.test(x));
    if (!list.length) throw new Error('缺少员工 id');
    const before = (store.find(this.id) || {}).staff || [];
    const packed = Buffer.concat(list.map((id) => proto.writeVarint(id)));
    const body = proto.serialize([
      { field: 1, wire: 2, bytes: packed },
      { field: 2, wire: 0, value: Number(job) },
    ]);
    const res = await this.restCall('CSRestStaffChangeJob.req', body, 'CSRestStaffChangeJob.res', 12000);
    const settled = await this.settleStaff(res, (old) => old.map((s) => (
      list.includes(String(s.id)) ? { ...s, job: Number(job) } : s
    )));

    const jobText = require('./staff').jobName(job);
    for (const id of list) {
      const entry = settled.staff.find((s) => String(s.id) === id) || before.find((s) => String(s.id) === id) || { id };
      const uid = entry.uid && String(entry.uid) !== '0' ? String(entry.uid) : String(id);
      this.emit('normal', `[好友换岗]成功将${uid}换成${jobText}，花费了${Number(entry.price) || 0}。`);
    }
    return { ok: true, ids: list, job: Number(job), staffSource: settled.source, refreshed: settled.source === 'reply' };
  }

  /** 解雇：CSRestDismissStaff.req {1: id} */
  async dismissStaff(id) {
    const before = (store.find(this.id) || {}).staff || [];
    const target = before.find((s) => String(s.id) === String(id)) || { id };
    const body = proto.serialize([{ field: 1, wire: 0, value: String(id) }]);
    const res = await this.restCall('CSRestDismissStaff.req', body, 'CSRestDismissStaff.res', 12000);
    const settled = await this.settleStaff(res, (old) => old.filter((s) => String(s.id) !== String(id)));

    const uid = target.uid && String(target.uid) !== '0' ? String(target.uid) : String(id);
    this.emit('normal', `[好友解雇]成功将${uid}解雇。`);
    return { ok: true, id: String(id), staffSource: settled.source, refreshed: settled.source === 'reply' };
  }

  /** 续约 / 一键续约：CSRestRenewStaff.req {1: ids[]}（一键就是把全部 id 一次提交） */
  async renewStaff(ids) {
    const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x)).filter((x) => /^\d+$/.test(x));
    if (!list.length) throw new Error('缺少员工 id');
    const before = (store.find(this.id) || {}).staff || [];
    const packed = Buffer.concat(list.map((id) => proto.writeVarint(id)));
    const body = proto.serialize([{ field: 1, wire: 2, bytes: packed }]);
    const ntfWait = this.ws && !this.ws.closed
      ? this.ws.waitFor('SCRestStaffRenewResult.ntf', 15000).catch(() => null)
      : Promise.resolve(null);
    const res = await this.restCall('CSRestRenewStaff.req', body, 'CSRestRenewStaff.res', 15000);

    // CSRestRenewStaff.res {1: repeated STRestStaffRenewResult results, 2: bool pending}
    // 未 pending 时结果直接随 res 返回（不会有 ntf）；pending 时只会给 failed 标记，结果随后由
    // SCRestStaffRenewResult.ntf {1: failed, 2: repeated STRestStaffRenewResult} 补齐。
    // STRestStaffRenewResult {1 员工 id, 2 结果码(0成功), 3 员工快照, 4 本次花费}
    const parseItems = (fields, fieldNo) => (fields || [])
      .filter((x) => x.field === fieldNo && x.children)
      .map((item) => {
        const idField = item.children.find((x) => x.field === 1 && x.wire === 0);
        const codeField = item.children.find((x) => x.field === 2 && x.wire === 0);
        const price = item.children.find((x) => x.field === 4 && x.wire === 0);
        return {
          id: idField ? String(idField.text) : '',
          code: codeField ? Number(codeField.value) || 0 : 0,
          cost: price ? Number(price.text) || 0 : 0,
        };
      })
      .filter((x) => x.id);

    const resFields = proto.parseFrame(res);
    const pendingField = resFields.find((x) => x.field === 2 && x.wire === 0);
    const pending = Boolean(pendingField && Number(pendingField.value));

    let items = parseItems(resFields, 1);
    if (pending) {
      // pending 时只有 res 为空结果或需要补全，才等 ntf；超时不代表失败
      const ntf = await ntfWait;
      if (ntf) {
        try {
          const ntfItems = parseItems(proto.parseFrame(ntf), 2);
          if (ntfItems.length) items = items.length ? items.concat(ntfItems) : ntfItems;
        } catch { /* ignore */ }
      }
    }

    let cost = 0;
    let renewed = 0;
    const renewCost = new Map();
    const failedItems = [];
    for (const item of items) {
      if (item.code !== 0) { failedItems.push(item); continue; }
      renewCost.set(item.id, item.cost);
      cost += item.cost;
      renewed += 1;
    }

    const settled = await this.settleStaff(res, null);
    if (renewed) {
      for (const id of list) {
        if (failedItems.some((f) => f.id === id) || !renewCost.has(id)) continue;
        const entry = settled.staff.find((s) => String(s.id) === id) || before.find((s) => String(s.id) === id) || { id };
        const uid = entry.uid && String(entry.uid) !== '0' ? String(entry.uid) : String(id);
        this.emit('normal', `[好友续约]成功给${uid}续约雇佣合同，花费了${renewCost.get(id)}金币。`);
      }
    }
    for (const item of failedItems) {
      this.emit('warn', `[好友续约]给员工 ${item.id} 续约失败，结果码 ${item.code}`);
    }
    if (!renewed && !failedItems.length) {
      this.emit('warn', `[好友续约]已提交 ${list.length} 人续约，服务端未返回续约结果${pending ? '（等待通知超时）' : ''}`);
    }
    return {
      ok: true,
      ids: list,
      renewed,
      failed: failedItems.map((x) => ({ id: x.id, code: x.code })),
      cost,
      pending,
      staffSource: settled.source,
      refreshed: settled.source === 'reply',
    };
  }

  /* ------------------------------ 宠物 ------------------------------ */

  async petOpen() {
    const res = await this.restCall('CSPetOpen.req', Buffer.alloc(0), 'CSPetOpen.res', 10000);
    const state = parsePetState(res);
    if (state) {
      store.patchRuntime(this.id, {
        pet: { ...state, stateAt: Date.now() },
        petAt: new Date().toISOString(),
      });
    }
    const pet = state ? require('./pet').petDetail(state.petId, state.guardRate) : null;
    this.emit('normal', pet
      ? `[宠物] 已同步${pet.name}状态：猫粮剩余 ${Math.max(0, Math.round((Number(state.foodRemainMs) || 0) / 60000))} 分钟`
      : '[宠物] 已同步宠物状态：当前没有守护中的宠物');
    return { ok: true, state };
  }

  async petFeed() {
    const res = await this.restCall('CSPetFeed.req', Buffer.alloc(0), 'CSPetFeed.res', 12000);
    const state = parsePetState(res);
    const costField = proto.parseFrame(res).find((f) => f.field === 3 && f.wire === 0);
    const delta = parseStaffDelta(res);
    if (state) {
      store.patchRuntime(this.id, {
        pet: { ...state, stateAt: Date.now() },
        petAt: new Date().toISOString(),
      });
    }
    if (delta && delta.gold != null) store.patchRuntime(this.id, { gold: delta.gold });
    const cost = costField ? Number(costField.text) : 0;
    const petState = state && Number(state.petId) > 0 ? '守护中' : '未启用';
    this.emit('normal', `[宠物喂食]成功喂食了宠物，花费了${cost}，当前处于${petState}`);
    return { ok: true, state, cost };
  }

  async petDeploy(petId) {
    const body = proto.serialize([{ field: 1, wire: 0, value: Number(petId) || 0 }]);
    const res = await this.restCall('CSPetDeploy.req', body, 'CSPetDeploy.res', 12000);
    const state = parsePetState(res);
    if (state) {
      store.patchRuntime(this.id, {
        pet: { ...state, stateAt: Date.now() },
        petAt: new Date().toISOString(),
      });
    }
    this.emit('normal', state
      ? `[宠物启用]成功启用了宠物，猫粮剩余${fmtRemain(state.foodRemainMs)}，预计到期时间为${fmtDateTime(state.foodEndMs)}。`
      : '[宠物启用]已提交启用请求，服务端还没返回宠物状态');
    return { ok: true, state };
  }

  async petRecall() {
    const res = await this.restCall('CSPetRecall.req', Buffer.alloc(0), 'CSPetRecall.res', 12000);
    const previous = (store.find(this.id) || {}).pet || {};
    const state = parsePetState(res) || { petId: 0, foodEndMs: 0, foodRemainMs: 0 };
    store.patchRuntime(this.id, {
      pet: { ...state, petId: 0, stateAt: Date.now() },
      petAt: new Date().toISOString(),
    });
    this.emit('normal', '[宠物收回]成功收回了宠物，当前没有宠物守护餐厅');
    return { ok: true, state };
  }

  async petRecords() {
    const res = await this.restCall('CSPetRecordList.req', Buffer.alloc(0), 'CSPetRecordList.res', 12000);
    const parsed = parsePetRecords(res);
    if (parsed) {
      store.patchRuntime(this.id, {
        petRecords: parsed.records.slice(0, 60),
        petTodayRecovered: parsed.todayRecovered,
        petRecordsAt: new Date().toISOString(),
      });
    }
    return { ok: true, ...(parsed || { todayRecovered: 0, records: [] }) };
  }

  /* --------------------------- 好友 / 社交 --------------------------- */

  /** 好友昵称：没有好友名单时退回 uid 后四位 */
  friendName(uid) {
    const record = store.find(this.id) || {};
    const hit = (record.friends || []).find((f) => String(f.uid) === String(uid));
    if (hit && hit.name) return hit.name;
    const inRoom = (record.staff || []).find((s) => String(s.uid) === String(uid));
    if (inRoom) return this.staffName(inRoom);
    return `好友 ${String(uid).slice(-4)}`;
  }

  async socialRecords() {
    const res = await this.restCall('CSSocialRecordList.req', Buffer.alloc(0), 'CSSocialRecordList.res', 12000);
    const entries = parseSocialRecords(res);
    if (entries) {
      store.patchRuntime(this.id, {
        socialRecords: entries.slice(0, 120),
        socialRecordsAt: new Date().toISOString(),
      });
    }
    return { ok: true, entries: entries || [] };
  }

  /** 偷取台：拿到该好友当前可偷师的菜品与在桌记录 */
  async stealDesk(uid) {
    const body = proto.serialize([{ field: 1, wire: 0, value: String(uid) }]);
    const res = await this.restCall('CSStealDesk.req', body, 'CSStealDesk.res', 12000);
    return { ok: true, ...(parseStealDesk(res) || { dishes: [], stays: [] }) };
  }

  /**
   * 进入自己餐厅场景：CSRestAvatarEnter {1: 自己 uid, 2: 当前所在 uid（刚进游戏为 0）}。
   * 客户端登录后固定先发这一帧；没有「当前所在场景」，后面进好友家偷师/揭发会被服务端拒绝。
   */
  async enterOwnScene() {
    const record = store.find(this.id) || {};
    const selfUid = String(record.uid || '');
    if (!selfUid) return false;
    const from = this.sceneUid || '0';
    await this.restCall('CSRestAvatarEnter.req', proto.serialize([
      { field: 1, wire: 0, value: selfUid },
      { field: 2, wire: 0, value: from },
    ]), 'CSRestAvatarEnter.res', 6000);
    this.sceneUid = selfUid;
    return true;
  }

  /**
   * 进入目标好友的餐厅场景（抓包实证 2026-12-19 07:26:52 完整进入 / 07:27:03 场景切换）：
   *  - 从自己餐厅进好友家：CSPlayerPublicGet(9 个 type) → CSRestOfflineSceneEnter{1:2}
   *    → CSRestAvatarEnter{1:目标,2:当前所在} → CSRestPatView → CSFriendCard → 红点/大胃王提醒
   *  - 已经在某个好友场景里换到另一个好友：CSPlayerPublicGet(9 个 type)
   *    → CSRestAvatarEnter{1:目标,2:当前所在} → CSRestPatView → CSFriendCard（不再发 OfflineSceneEnter）
   *  - CSRestAvatarEnter 的 field 2 必须是「当前所在场景的 uid」：写 0 或写错，
   *    服务端不会把场景切过去，后续偷师/揭发一律被拒
   * 关键帧失败直接抛错（旧实现把错误吞掉继续发偷师/揭发，等于在错误场景里操作）
   */
  async enterFriendScene(uid) {
    const record = store.find(this.id) || {};
    const target = String(uid);
    const selfUid = String(record.uid || '');
    const from = this.sceneUid || selfUid || '0';
    const hop = Boolean(this.sceneUid && selfUid && this.sceneUid !== selfUid);
    const diag = [];
    const call = async (method, body, resMethod, timeout = 6000, required = false) => {
      try {
        const res = await this.restCall(method, body, resMethod, timeout);
        const nums = proto.parseFrame(res).filter((x) => x.wire === 0)
          .map((x) => `${x.field}:${x.text}`).join(',');
        diag.push({ m: method, ok: true, fields: nums });
        return true;
      } catch (err) {
        diag.push({ m: method, ok: false, err: err.message });
        if (required) throw new Error(`进入好友场景失败（${method}）：${err.message}`);
        return false;
      }
    };

    // 客户端进好友餐厅前必先拉一次该好友的公开数据（9 个 type）
    const publicParams = proto.serialize([
      { field: 1, wire: 0, value: target },
      ...[1, 2, 3, 4, 5, 6, 7, 9, 10].map((t) => ({
        field: 2, wire: 2, bytes: proto.serialize([
          { field: 1, wire: 0, value: t },
          { field: 2, wire: 0, value: 0 },
        ]),
      })),
      { field: 3, wire: 0, value: 0 },
    ]);
    const publicBody = proto.serialize([
      { field: 1, wire: 2, bytes: publicParams },
      { field: 2, wire: 2, bytes: Buffer.alloc(0) },
    ]);
    await call('CSPlayerPublicGet.req', publicBody, 'CSPlayerPublicGet.res');

    if (!hop) {
      await call(
        'CSRestOfflineSceneEnter.req',
        proto.serialize([{ field: 1, wire: 0, value: 2 }]),
        'CSRestOfflineSceneEnter.res',
        6000,
        true,
      );
    }

    await call('CSRestAvatarEnter.req', proto.serialize([
      { field: 1, wire: 0, value: target },
      { field: 2, wire: 0, value: from },
    ]), 'CSRestAvatarEnter.res', 6000, true);

    await call('CSRestPatView.req', proto.serialize([{ field: 1, wire: 0, value: target }]), 'CSRestPatView.res');
    await call('CSFriendCard.req', proto.serialize([{ field: 1, wire: 0, value: target }]), 'CSFriendCard.res');

    if (!hop) {
      // 客户端进场景后固定拉的红点与大胃王提醒（失败不影响后续操作）
      for (const type of [13, 6, 29]) {
        await call('CSGetRedDotNew.req', proto.serialize([{ field: 1, wire: 0, value: type }]), 'CSGetRedDotNew.res', 4000);
      }
      await call('CSGetFoodieReminders.req', Buffer.alloc(0), 'CSGetFoodieReminders.res', 4000);
    }

    this.sceneUid = target;
    // 进入好友餐厅页面的曝光埋点（抓包实证 PlayerClickFlow|1|0|<uid>）
    diag.push({ m: 'CSReportFlow.req(0)', ok: await this.reportClick(uid, 0) });
    return diag;
  }

  /** 客户端点按钮前必发的点击流埋点（抓包实证 PlayerClickFlow|1|1018|<uid>） */
  async reportClick(uid, windowId = 1018) {
    const text = `PlayerClickFlow|1|${windowId}|${uid}`;
    try {
      await this.restCall('CSReportFlow.req', proto.serialize([
        { field: 1, wire: 2, bytes: Buffer.from(text, 'latin1') },
      ]), 'CSReportFlow.res', 4000);
      return true;
    } catch { return false; }
  }

  /**
   * 纯拜访：进场景 → 埋点 → 离场。
   * 只走客户端进好友餐厅的固定序列，不发任何偷师/揭发/蹭饭帧。
   * D 组抓包确认：拍一拍是独立协议 CSRestPat（CSRestPatView 只是参观视图），
   * 在好友场景内发送。opts.pat === false 时不拍（策略开关关闭）。
   */
  async visitFriend(uid, opts = {}) {
    return this.withSceneLock(`visit:${uid}`, async () => {
      const scene = await this.enterFriendScene(uid);
      await this.reportClick(uid);
      let pat = null;
      if (opts.pat !== false) {
        try { pat = await this.patFriend(uid); } catch (err) { pat = { ok: false, error: err.message }; }
      }
      return { ok: true, uid: String(uid), scene, pat };
    }, () => this.leaveFriendScene());
  }

  /** 拍一拍：CSRestPat.req {1: uid, 2: 1} → res {1: 1, 2: 1}（须在好友场景内） */
  async patFriend(uid) {
    const body = proto.serialize([
      { field: 1, wire: 0, value: String(uid) },
      { field: 2, wire: 0, value: 1 },
    ]);
    const res = await this.restCall('CSRestPat.req', body, 'CSRestPat.res', 8000);
    const fields = proto.parseFrame(res);
    const f1 = fields.find((x) => x.field === 1 && x.wire === 0);
    const f2 = fields.find((x) => x.field === 2 && x.wire === 0);
    return { ok: Number(f1 && f1.value) === 1, type: Number(f2 && f2.value) || 0 };
  }

  /**
   * 经营结算：CSRestOperate.req {3: 实例 id(varint bytes), 5: 秒级时间戳}
   * 回包带 gainedCoin / gainedExp（f4 / f3），同时刷新出餐台状态
   */
  async restCollect(instanceId) {
    const body = proto.serialize([
      { field: 3, wire: 2, bytes: proto.writeVarint(Number(instanceId)) },
      { field: 5, wire: 0, value: Math.floor(Date.now() / 1000) },
    ]);
    const res = await this.restCall('CSRestOperate.req', body, 'CSRestOperate.res', 12000);
    let parsed = null;
    try { parsed = parseOperateRes(res); } catch { /* 收益字段缺失不阻断 */ }
    return {
      ok: true,
      id: Number(instanceId),
      gainedCoin: parsed ? parsed.gainedCoin : null,
      gainedExp: parsed ? parsed.gainedExp : null,
    };
  }

  /**
   * 上菜：CSRestOperate.req {2: {1: 出餐位 id, 2: dishId}, 5: 秒级时间戳}
   * 出餐位 id 只能从回包 f19 学到的池子里取（见 parseRestOperateState）
   */
  async restServe(slotId, dishId) {
    const body = proto.serialize([
      { field: 2, wire: 2, bytes: proto.serialize([
        { field: 1, wire: 0, value: Number(slotId) },
        { field: 2, wire: 0, value: Number(dishId) },
      ]) },
      { field: 5, wire: 0, value: Math.floor(Date.now() / 1000) },
    ]);
    await this.restCall('CSRestOperate.req', body, 'CSRestOperate.res', 12000);
    return { ok: true, slotId: Number(slotId), dishId: Number(dishId) };
  }

  /**
   * 离开好友场景（抓包实证 07:27:17）：CSRestOfflineSceneLeave 空体
   * → CSRestAvatarEnter {1: 自己 uid, 2: 离开前所在的 uid}。field 2 必须是刚才那个好友，
   * 写 0 服务端不会把场景切回自己餐厅。
   */
  async leaveFriendScene() {
    const record = store.find(this.id) || {};
    const selfUid = String(record.uid || '');
    const from = this.sceneUid || '0';
    try {
      await this.restCall('CSRestOfflineSceneLeave.req', Buffer.alloc(0), 'CSRestOfflineSceneLeave.res', 6000);
    } catch (err) {
      this.emit('warn', `[场景]离开好友场景失败：${err.message}`);
    }
    if (!selfUid) return;
    try {
      await this.restCall('CSRestAvatarEnter.req', proto.serialize([
        { field: 1, wire: 0, value: selfUid },
        { field: 2, wire: 0, value: from },
      ]), 'CSRestAvatarEnter.res', 6000);
      this.sceneUid = selfUid;
    } catch (err) {
      this.emit('warn', `[场景]回到自己餐厅失败：${err.message}`);
    }
  }

  /** 正在潜伏 / 刚发起过偷师的菜品：同一道菜重复发起会被服务端拒绝 */
  pendingStealSet(record) {
    const now = Date.now();
    const set = new Set();
    for (const item of (Array.isArray(record.stealPending) ? record.stealPending : [])) {
      const dishId = Number(item && item.dishId) || 0;
      const until = Number(item && item.untilMs) || 0;
      if (dishId && until > now) set.add(dishId);
    }
    return set;
  }

  markPendingSteal(dishIds, hours = 6) {
    const record = store.find(this.id) || {};
    const now = Date.now();
    const map = new Map();
    for (const item of (Array.isArray(record.stealPending) ? record.stealPending : [])) {
      const dishId = Number(item && item.dishId) || 0;
      if (dishId && Number(item.untilMs) > now) map.set(dishId, { dishId, untilMs: Number(item.untilMs) });
    }
    for (const id of dishIds || []) {
      const dishId = Number(id) || 0;
      if (dishId) map.set(dishId, { dishId, untilMs: now + hours * 3600000 });
    }
    store.patchRuntime(this.id, { stealPending: [...map.values()] });
  }

  /**
   * 偷师（抓包实证 2026-12-19 07:26:54）：
   *  1. 必须先进入该好友场景（enterFriendScene）
   *  2. CSStealDesk.req {1: hostUid} → 可偷菜品列表（field 2 packed）
   *  3. 只挑「自己还没学会」的菜：客户端实发 101021 正是列表里第一道未学会的菜；
   *     旧实现固定取 dishes[0]（通常早就学会了），服务端直接拒绝 —— 这就是偷师一直失败的原因
   *  4. CSStealStart.req {1: hostUid, 2: dishId} → res {1:1} + SCStealStartResult.ntf {3:1, 4:潜伏记录}
   *  5. 被拒时换下一道候选菜重试（最多 3 次）
   */
  async stealStart(uid) {
    return this.withSceneLock(`friend:${uid}`, async () => {
      const scene = await this.enterFriendScene(uid);
      await this.reportClick(uid);
      const desk = await this.stealDesk(uid);
      const record = store.find(this.id) || {};
      const learned = new Set((record.learnedDishes || []).map(Number));
      const pending = this.pendingStealSet(record);
      const candidates = (desk.dishes || [])
        .map(Number)
        .filter((d) => d && !learned.has(d) && !pending.has(d));

      if (!candidates.length) {
        this.emit('warn', `[偷师好友]${uid}没有可偷的菜品（可偷 ${desk.dishes.length} 道，全部已学会或正在潜伏）`);
        return {
          ok: false, failed: true, dishId: 0, dishes: desk.dishes.length,
          reason: 'no-candidate', scene,
        };
      }

      let last = null;
      for (const dishId of candidates.slice(0, 3)) {
        const ntfWait = this.ws.waitFor('SCStealStartResult.ntf', 8000).catch(() => null);
        const body = proto.serialize([
          { field: 1, wire: 0, value: String(uid) },
          { field: 2, wire: 0, value: dishId },
        ]);
        const res = await this.restCall('CSStealStart.req', body, 'CSStealStart.res', 12000);
        const resOk = (() => {
          try {
            const hit = proto.parseFrame(res).find((x) => x.field === 1 && x.wire === 0);
            return hit ? Number(hit.text) === 1 : true;
          } catch { return true; }
        })();
        const ntf = await ntfWait;
        let reason = null;
        let ntfOk = true;
        let lurkDishes = [];
        if (ntf) {
          const fields = proto.parseFrame(ntf);
          const errField = fields.find((x) => x.field === 2 && x.wire === 0);
          const okField = fields.find((x) => x.field === 3 && x.wire === 0);
          if (errField) {
            ntfOk = false;
            reason = Number(errField.text);
          } else if (okField) {
            ntfOk = Number(okField.text) === 1;
            if (!ntfOk) reason = Number(okField.text);
          }
          const lurk = fields.find((x) => x.field === 4 && x.children);
          if (lurk) {
            lurkDishes = lurk.children
              .filter((c) => c.field === 12 && c.children)
              .map((c) => Number((c.children.find((k) => k.field === 1 && k.wire === 0) || {}).text) || 0)
              .filter(Boolean);
          }
        }
        const failed = !resOk || !ntfOk;
        last = {
          ok: !failed, dishId, failed, reason, dishes: desk.dishes.length,
          learned: lurkDishes.length, lurkDishes, scene,
        };
        if (!failed) {
          this.markPendingSteal(lurkDishes.length ? lurkDishes : [dishId]);
          this.emit('normal', `[偷师好友]成功潜伏在${uid}家中，本次可偷 ${lurkDishes.length || 1} 道菜。`);
          // 潜伏记录刚建立，客户端会停留在好友场景里；立刻离场有被服务端取消的风险
          await new Promise((resolve) => setTimeout(resolve, 2000));
          return last;
        }
        this.emit('warn', `[偷师好友]偷 ${dishId} 被拒绝${reason != null ? `（原因码 ${reason}）` : ''}，换下一道菜重试`);
      }
      return last || { ok: false, failed: true, dishId: 0, dishes: desk.dishes.length, scene };
    }, () => this.leaveFriendScene());
  }

  /**
   * 蹭饭（客户端 11:11:58 成功实证）：CSMooch.req {1:hostUid, 2:2}
   * → CSMooch.res {2:1} + SCMoochResult.ntf {2:hostUid,4:1,5:菜品,6:金币,...}
   * 与 CSStealStart（偷师学菜谱）是两个不同动作，按钮埋点 1016 / 1018。
   */
  async mooch(uid) {
    return this.withSceneLock(`friend:${uid}`, async () => {
      const scene = await this.enterFriendScene(uid);
      await this.reportClick(uid, 1016);
      const body = proto.serialize([
        { field: 1, wire: 0, value: String(uid) },
        { field: 2, wire: 0, value: 2 },
      ]);
      const ntfWait = this.ws.waitFor('SCMoochResult.ntf', 8000).catch(() => null);
      const res = await this.restCall('CSMooch.req', body, 'CSMooch.res', 12000);
      const f = proto.parseFrame(res).find((x) => x.field === 2 && x.wire === 0);
      const accepted = f ? Number(f.text) === 1 : false;
      const ntf = await ntfWait;
      let coin = 0;
      let reason = null;
      let dishes = 0;
      if (ntf) {
        const fields = proto.parseFrame(ntf);
        const c = fields.find((x) => x.field === 6 && x.wire === 0);
        const r = fields.find((x) => x.field === 4 && x.wire === 0);
        coin = c ? Number(c.text) : 0;
        reason = r ? Number(r.text) : null;
        dishes = fields.filter((x) => x.field === 5 && x.children).length;
      }
      return {
        ok: accepted && (reason == null || reason === 1),
        accepted, ntf: Boolean(ntf), reason, coin, dishes, scene,
      };
    }, () => this.leaveFriendScene());
  }

  /**
   * 揭发（抓包实证 2026-12-19 07:26:55 / 07:27:04~07:27:09）：
   *  - 必须身处目标好友场景；已经在好友场景里时只切场景（见 enterFriendScene）
   *  - 客户端不查偷取台，直接发 CSStealExpose.req {1: hostUid, 2: 0}（整桌揭发）
   *  - 成功判定：res {2:1} 且 SCStealExposeResult.ntf {4:1, 5:hits[], 6:coin}
   */
  async exposeInScene(uid) {
    const scene = await this.enterFriendScene(uid);
    await this.reportClick(uid);
    const ntfWait = this.ws.waitFor('SCStealExposeResult.ntf', 8000).catch(() => null);
    const body = proto.serialize([
      { field: 1, wire: 0, value: String(uid) },
      { field: 2, wire: 0, value: 0 },
    ]);
    const res = await this.restCall('CSStealExpose.req', body, 'CSStealExpose.res', 12000);
    const ntf = await ntfWait;
    const resCode = (() => {
      try {
        const hit = proto.parseFrame(res).find((x) => x.field === 2 && x.wire === 0);
        return hit ? Number(hit.text) : null;
      } catch { return null; }
    })();
    let coin = 0;
    let hits = 0;
    let reason = null;
    const caught = [];
    if (ntf) {
      const fields = proto.parseFrame(ntf);
      const c = fields.find((x) => x.field === 6 && x.wire === 0);
      coin = c ? Number(c.text) : 0;
      const hitNodes = fields.filter((x) => x.field === 5 && x.children);
      hits = hitNodes.length;
      const r = fields.find((x) => x.field === 4 && x.wire === 0);
      reason = r ? Number(r.text) : null;
      for (const node of hitNodes) {
        const thief = node.children.find((x) => x.field === 1 && x.wire === 0);
        if (thief) caught.push(String(thief.text));
      }
    }
    const accepted = resCode === 1;
    const ok = accepted && Boolean(ntf) && reason === 1;
    if (ok && hits) {
      for (const target of caught) {
        this.emit('normal', `[揭发好友]成功揭发了${target}`);
      }
    } else if (ok) {
      this.emit('warn', `[揭发好友]${uid}餐厅里没有正在偷菜的好友`);
    } else {
      this.emit('warn', `[揭发好友]揭发${uid}未成功（受理码 ${resCode}，原因码 ${reason}）`);
    }
    return {
      ok, accepted, resCode, ntf: Boolean(ntf), reason, coin, hits, caught, scene,
    };
  }

  /** 单个好友揭发：进场景 → 揭发 → 离场 */
  async stealExpose(uid) {
    return this.withSceneLock(`friend:${uid}`, async () => this.exposeInScene(uid), () => this.leaveFriendScene());
  }

  /** 批量揭发：和客户端一样在好友场景之间直接切换，不逐个离场 */
  async exposeMany(uids) {
    const list = (uids || []).map(String).filter(Boolean);
    return this.withSceneLock('friend:batch', async () => {
      const results = [];
      for (const uid of list) {
        try {
          results.push({ uid, ...(await this.exposeInScene(uid)) });
        } catch (err) {
          results.push({ uid, ok: false, error: err.message });
        }
      }
      return results;
    }, () => this.leaveFriendScene());
  }

  /** 使用道具（大胃王走 CSItemUse.req：{1: itemId, 2: count}） */
  async useItem(itemId, count = 1) {
    if (!this.ws || this.ws.closed) throw new Error('账号未连接游戏，无法使用道具');
    const base = this.templates.shopBuy;
    if (!base) throw new Error('缺少请求模板，请重新抓包');
    const n = Math.max(1, Math.min(99, Number(count) || 1));

    // 单个走 {1:itemId, 2:count}；多个走 {3:[{1:itemId, 2:num}]}（与客户端 useBatch 一致）
    const body = n > 1
      ? proto.serialize([{
        field: 3,
        wire: 2,
        bytes: proto.serialize([
          { field: 1, wire: 0, value: Number(itemId) },
          { field: 2, wire: 0, value: n },
        ]),
      }])
      : proto.serialize([
        { field: 1, wire: 0, value: Number(itemId) },
        { field: 2, wire: 0, value: n },
      ]);

    const frame = proto.buildWithBody(proto.withMethod(base, 'CSItemUse.req'), body);
    const wait = this.ws.waitFor('CSItemUse.res', 15000);
    this.ws.send(proto.patchReqId(frame, this.nextId()));
    const res = await wait;
    const parsed = parseItemUse(res);

    // 审计：把原始回包与解析结果一起落盘，日志里的金币/经验必须能在这里对上
    try {
      const dump = {
        at: new Date().toISOString(),
        mode: n > 1 ? 'batch' : 'single',
        request: { itemId: Number(itemId), count: n },
        rawHex: res.toString('hex'),
        parsed,
      };
      fs.writeFileSync(path.join(ROOT, 'data', 'last-itemuse.json'), JSON.stringify(dump, null, 1));
    } catch (e) { /* 审计失败不影响主流程 */ }

    // 汇总本次实际消耗与收益（批量回包是 results[]，单次是扁平的 foodie）
    const { used, coin, exp, portions, restLevel, decorLevel, failed } = summarizeItemUse(parsed, n);

    // 名称按 itemId 推导；若回包带了 itemId，以回包为准
    const echoed = parsed.results[0] && Number(parsed.results[0].itemId);
    const name = gourmetName(echoed && echoed > 0 ? echoed : itemId);

    if (failed) {
      this.emit('fatal', `[道具使用]${name}*${n} 使用失败，result=${failed.result}`);
      return { ok: false, name, itemId: Number(itemId), count: 0, coin: 0, exp: 0, portions: 0, result: failed.result, scalars: parsed.scalars, results: parsed.results };
    }

    const record = store.find(this.id) || {};
    const items = { ...(record.items || {}) };
    items[itemId] = Math.max(0, (items[itemId] || 0) - used);
    store.patchRuntime(this.id, { items, gourmet: gourmetFromItems(items) });

    this.emit('normal', formatUseLog({ name, used, portions, coin, exp, restLevel, decorLevel }));

    return {
      ok: true,
      name,
      itemId: Number(itemId),
      count: used,
      coin,
      exp,
      portions,
      result: parsed.results[0] ? parsed.results[0].result : null,
      batch: parsed.batch,
      scalars: parsed.scalars,
      results: parsed.results,
    };
  }

  scheduleRetry() {
    this.clearTimers();
    if (this.stopped) return;
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.stopped) return;
      const record = store.find(this.id);
      if (!record || !record.running) return;
      this.connectOnce(store.credentials(record)).catch((err) => {
        store.patchRuntime(this.id, { status: 'error', lastError: err.message });
        this.scheduleRetry();
      });
    }, RETRY_MS);
  }

  clearTimers() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  stop(reason = '已停止运行') {
    this.stopped = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
    }
    this.ws = null;
    store.patchRuntime(this.id, { status: 'stopped', running: false, lastError: reason });
    return this.snapshot();
  }
}

module.exports = { GameAccountSession, loadTemplates, buildGetAccountFrame, parseGetAccountRes, parsePkgHead, buildLoginFrame, parseLoginRes, buildUrl, waitGatewayPass, parsePlayer, parseItemUse, summarizeItemUse, formatUseLog, parseShopDefs, parseShopStates, parseShopBuy,
  packedVarints, parseOperateRes, parseRestOperateState, parseMenuReply, parseStaffList, parseStaffDelta, parseFriendBatch, mergeFriendBatch, parseMails, parseNotices,
  parseActivityView, parseActivityList, parseActivityInvitees, parseActivityRewards,
  parsePetState, parsePetRecords, parseSocialRecords, parseStealDesk,
  menuFillLog, fmtDateTime, fmtRemain,
  parseDexChanged, dexStageClaimed, dexMarkClaimed, mergeDexFamilies,
  parseTaskDefs, parseTaskStates, mergeTaskStates };
