@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ======================================
echo   蚁有数 v1.0 - 商家采购 Agent
echo ======================================
where node >nul 2>&1
if %errorlevel% neq 0 (
  echo 未找到 Node.js。
  echo 请先安装 Node.js：https://nodejs.org/  ^(选 LTS 版本，一路下一步^)
  echo 安装完成后重新双击本文件即可。
  pause
  exit /b 1
)
echo 使用系统 Node：
node -v
if not exist "data\db.json" (
  echo 首次运行，正在初始化演示数据...
  node scripts\seed-demo.js >nul 2>&1
)
start "" http://127.0.0.1:8787/
echo.
echo 正在启动服务...
echo 已启动：http://127.0.0.1:8787/
echo 手机端：http://127.0.0.1:8787/mobile.html
echo 演示账号：demo_owner   密码：demo1234
echo.
echo 关闭本窗口即停止服务。
echo.
node server\index.js
pause
