@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  QQ Restaurant Bot Console (HTTP dev mode)
echo  WARNING: password sent in plaintext!
echo ============================================
echo.

set HTTPS=0
node server\index.js

echo.
echo Server stopped. Press any key to close.
pause
