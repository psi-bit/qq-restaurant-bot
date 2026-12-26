#!/usr/bin/env bash
# QQ Restaurant Bot Console - Linux 停止脚本
set -euo pipefail

cd "$(dirname "$0")"

PID_FILE="data/server.pid"

echo "============================================"
echo "  QQ Restaurant Bot Console - STOP (Linux)"
echo "============================================"
echo ""

if [ ! -f "$PID_FILE" ]; then
  echo "[停止] 没有运行中的服务（未找到 PID 记录）。"
  exit 0
fi

PID="$(cat "$PID_FILE" 2>/dev/null || true)"
if [ -z "$PID" ] || ! kill -0 "$PID" 2>/dev/null; then
  echo "[停止] PID ${PID:-<空>} 对应的服务已不在运行，已清理残留记录。"
  rm -f "$PID_FILE"
  exit 0
fi

# 先发 SIGTERM 优雅退出，5 秒后仍存活则 SIGKILL 强杀
kill "$PID" 2>/dev/null || true
for _ in 1 2 3 4 5; do
  if ! kill -0 "$PID" 2>/dev/null; then
    break
  fi
  sleep 1
done

if kill -0 "$PID" 2>/dev/null; then
  echo "[停止] 服务未响应 SIGTERM，强制终止 PID=${PID} ..."
  kill -9 "$PID" 2>/dev/null || true
fi

rm -f "$PID_FILE"
echo "[停止] 服务已停止（PID=${PID}）。"
echo "[提示] 需要重新运行请执行 ./start.sh"
