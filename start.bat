@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  QQ Restaurant Bot Console (HTTPS)
echo  Port: 3010  /  Bind: 0.0.0.0
echo ============================================
echo.

set HTTPS=1
node server\index.js

echo.
echo Server stopped. Press any key to close.
pause
