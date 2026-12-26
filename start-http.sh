#!/usr/bin/env bash
# QQ Restaurant Bot Console - Linux 启动脚本（HTTP 模式，明文）
# 仅建议内网/调试环境使用，密码会明文传输。
# 用法：./start-http.sh
# 可选环境变量：
#   PORT  监听端口（默认 3010）
#   HOST  监听地址（默认 0.0.0.0）
set -euo pipefail

cd "$(dirname "$0")"

PORT="${PORT:-3010}"
HOST="${HOST:-0.0.0.0}"
PID_FILE="data/server.pid"
OUT_LOG="data/server.out.log"
ERR_LOG="data/server.err.log"

echo "============================================"
echo "  QQ Restaurant Bot Console (Linux)"
echo "  模式: HTTP  /  端口: ${PORT}  /  监听: ${HOST}"
echo "  警告: 明文传输，密码不安全！"
echo "============================================"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未找到 node，请先安装 Node.js 20 或更高版本。" >&2
  exit 1
fi

if [ ! -f "node_modules/nodemailer/package.json" ]; then
  echo "[部署] 缺少运行时依赖，正在执行 npm ci ..."
  npm ci --no-audit --no-fund
fi

if [ ! -f "web/dist/index.html" ]; then
  echo "[部署] 缺少前端构建产物，正在执行 npm run build ..."
  npm run build
fi

if [ ! -f "server/game/frames.json" ] && [ -f "server/game/frames.example.json" ]; then
  echo "[部署] 从脱敏模板生成 server/game/frames.json"
  cp "server/game/frames.example.json" "server/game/frames.json"
fi

mkdir -p data

if [ -f "$PID_FILE" ]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo "[启动] 服务已在后台运行，PID=${OLD_PID}，无需重复启动。"
    echo "[提示] 需要停止请执行 ./stop.sh"
    exit 0
  fi
  echo "[启动] 清理失效的 PID 记录 ${OLD_PID:-<空>}"
  rm -f "$PID_FILE"
fi

if command -v ss >/dev/null 2>&1; then
  if ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${PORT}\$"; then
    echo "[错误] 端口 ${PORT} 已被占用，请先停止占用该端口的服务（./stop.sh），或通过 PORT 环境变量换端口。" >&2
    exit 1
  fi
fi

echo "[启动] 正在后台启动服务（HTTP，端口 ${PORT}）..."
nohup env HTTPS="0" PORT="$PORT" HOST="$HOST" \
  node server/index.js \
  >>"$OUT_LOG" 2>>"$ERR_LOG" &
NEW_PID=$!
echo "$NEW_PID" > "$PID_FILE"

echo "[启动] 服务已在后台运行，PID=${NEW_PID}"
echo "[启动] 关闭终端不会停止服务，只有 ./stop.sh 能停止。"
echo "[日志] data/server.out.log / data/server.err.log"
echo ""

sleep 2
if kill -0 "$NEW_PID" 2>/dev/null; then
  echo "[成功] 服务运行中，访问 http://localhost:${PORT}/"
else
  echo "[错误] 服务启动后立即退出，请查看日志："
  echo "  tail -n 50 $ERR_LOG"
  exit 1
fi
