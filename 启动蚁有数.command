#!/bin/bash
cd "$(dirname "$0")" || exit 1

echo "======================================"
echo "  蚁有数 v1.0 · 商家采购 Agent"
echo "======================================"

# 选择 Node 运行时：优先内置，其次系统
if [ -x "./runtime/node-macos-arm64" ]; then
  NODE="./runtime/node-macos-arm64"
  echo "使用内置 Node 运行时（无需安装任何环境）"
elif command -v node >/dev/null 2>&1; then
  NODE="node"
  echo "使用系统 Node：$(node -v)"
else
  echo "未找到 Node 运行时。"
  echo "请安装 Node.js（https://nodejs.org/）后重新双击本文件。"
  read -n 1 -s -r -p "按任意键退出..."
  exit 1
fi

# 端口已被占用则直接打开已有服务
if lsof -nP -iTCP:8787 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "检测到服务已在运行，直接打开浏览器..."
  open "http://127.0.0.1:8787/" 2>/dev/null
  read -n 1 -s -r -p "按任意键退出..."
  exit 0
fi

echo "正在启动服务..."
# 首次运行：自动初始化演示数据（含多供应商历史订单）
if [ ! -f "data/db.json" ]; then
  echo "首次运行，正在初始化演示数据…"
  "$NODE" scripts/seed-demo.js >/dev/null 2>&1
fi
"$NODE" server/index.js &
SERVER_PID=$!

# 等待服务就绪（最多 15 秒）
for i in $(seq 1 30); do
  if curl -s -m 1 http://127.0.0.1:8787/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

open "http://127.0.0.1:8787/" 2>/dev/null

echo ""
echo "已启动：http://127.0.0.1:8787/"
echo "手机端：http://127.0.0.1:8787/mobile.html"
echo "演示账号：demo_owner   密码：demo1234"
echo ""
echo "关闭此窗口即停止服务。"
echo ""

wait $SERVER_PID
