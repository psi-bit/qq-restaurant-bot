@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  QQ Restaurant Bot Console - STOP
echo ============================================
echo.

node tools\service.js stop
if errorlevel 1 (
  pause
  exit /b 1
)

echo.
ping -n 3 127.0.0.1 >nul
exit /b 0
