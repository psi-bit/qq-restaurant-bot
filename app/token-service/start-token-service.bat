@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  餐厅令牌服务（给安卓 APK 取令牌）
echo  端口: 3020   接口: /token  /health
echo ============================================
echo.

for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do (
  for /f "tokens=* delims= " %%b in ("%%a") do echo 手机里填这个地址: %%b:3020
)
echo.

node server.js
pause
