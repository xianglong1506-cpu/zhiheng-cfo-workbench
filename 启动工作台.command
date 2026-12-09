#!/bin/zsh
cd "$(dirname "$0")" || exit 1

PORT="${PORT:-3080}"
DEMO_MODE="${DEMO_MODE:-1}"

LAN_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")

echo "============================================================"
echo "  智衡·集团财务总监工作台 v7.0 (Node.js + 双 SQLite WAL)"
echo "  本机访问地址:  http://localhost:${PORT}"
echo "  局域网共享地址: http://${LAN_IP}:${PORT}"
echo "  演示模式(DEMO_MODE): ${DEMO_MODE}"
echo "  按 Ctrl+C 停止服务"
echo "============================================================"

export PORT DEMO_MODE
exec node server.mjs
