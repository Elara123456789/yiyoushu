@echo off
cd /d "%~dp0"
chcp 65001 >nul
echo.
echo ==== Push yiyoushu to GitHub ====
echo.
git push -u origin main
if errorlevel 1 goto fail
echo.
echo SUCCESS: https://github.com/Elara123456789/yiyoushu
goto end
:fail
echo.
echo FAILED: finish the browser authorization, then double-click again.
:end
echo.
pause
