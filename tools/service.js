// 后台服务控制：start.bat / stop.bat 共用的启动与停止逻辑。
// 用 child_process.spawn({ detached: true }) 脱离控制台，关闭 bat 窗口不影响服务。
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const PID_FILE = path.join(DATA_DIR, 'server.pid');
const OUT_LOG = path.join(DATA_DIR, 'server.out.log');
const ERR_LOG = path.join(DATA_DIR, 'server.err.log');
const ENTRY = path.join(ROOT, 'server', 'index.js');

function readPid() {
  try {
    const raw = fs.readFileSync(PID_FILE, 'utf8').trim();
    return /^\d+$/.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
}

/** 校验 PID 确实是 node.exe，避免 PID 复用误杀别的进程 */
function isOurServer(pid) {
  if (!pid) return false;
  try {
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    return /node\.exe/i.test(out);
  } catch {
    return false;
  }
}

function clearPid() {
  try { fs.unlinkSync(PID_FILE); } catch { /* 已清理 */ }
}

function start() {
  const pid = readPid();
  if (isOurServer(pid)) {
    console.log(`[启动] 服务已在后台运行，PID=${pid}，无需重复启动。`);
    console.log('[提示] 需要停止请双击 stop.bat。');
    return 0;
  }
  if (pid) {
    console.log(`[启动] 清理失效的 PID 记录 ${pid}`);
    clearPid();
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const out = fs.openSync(OUT_LOG, 'a');
  const err = fs.openSync(ERR_LOG, 'a');
  let child;
  try {
    child = spawn(process.execPath, [ENTRY], {
      cwd: ROOT,
      env: { ...process.env, HTTPS: '1' },
      detached: true,
      stdio: ['ignore', out, err],
      windowsHide: true,
    });
  } finally {
    fs.closeSync(out);
    fs.closeSync(err);
  }
  child.unref();
  fs.writeFileSync(PID_FILE, String(child.pid), 'utf8');
  console.log(`[启动] 服务已在后台运行，PID=${child.pid}`);
  console.log('[启动] 关闭本窗口不会停止服务，只有 stop.bat 能停止。');
  console.log('[日志] data/server.out.log / data/server.err.log');
  return 0;
}

function stop() {
  const pid = readPid();
  if (!isOurServer(pid)) {
    if (pid) console.log(`[停止] PID ${pid} 对应的服务已不在运行，已清理残留记录。`);
    else console.log('[停止] 没有运行中的服务。');
    clearPid();
    return 0;
  }
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    });
  } catch (error) {
    console.error(`[错误] 停止 PID ${pid} 失败：${error.message}`);
    return 1;
  }
  clearPid();
  console.log(`[停止] 服务已停止（PID=${pid}）。`);
  console.log('[提示] 需要重新运行请双击 start.bat。');
  return 0;
}

function status() {
  const pid = readPid();
  if (isOurServer(pid)) {
    console.log(`[状态] 运行中，PID=${pid}`);
    return 0;
  }
  clearPid();
  console.log('[状态] 未运行');
  return 1;
}

const command = process.argv[2] || 'status';
const handlers = { start, stop, status };
if (!handlers[command]) {
  console.error(`未知命令：${command}（可用 start / stop / status）`);
  process.exit(2);
}
process.exit(handlers[command]());
