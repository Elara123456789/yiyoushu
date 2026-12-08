@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ==============================================
echo   蚁有数 - 推送到 GitHub
echo   仓库: https://github.com/Elara123456789/yiyoushu
echo ==============================================
echo.
echo [1/2] 安全检查...
git ls-files | findstr /R /C:"^\.env$" /C:"keys-in/" /C:"data/keys/" /C:"\.pem$" >nul
if %errorlevel%==0 (
  echo [!] 检测到敏感文件，已中止。
  pause
  exit /b 1
)
echo     通过，无密钥 / 无 .env / 无运行数据
echo.
echo [2/2] 开始推送...（浏览器会弹出登录，点 Authorize 即可）
echo.
git push -u origin main
echo.
if %errorlevel%==0 (
  echo ==============================================
  echo   推送成功！
  echo   https://github.com/Elara123456789/yiyoushu
  echo ==============================================
) else (
  echo ==============================================
  echo   推送失败：多半是浏览器里没点授权，或登录了别的账号
  echo   重新双击本文件再试一次即可
  echo ==============================================
)
echo.
pause
