@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  QQ Restaurant Bot Console (HTTP dev mode)
echo  WARNING: password sent in plaintext!
echo ============================================
echo.

if not exist "node_modules\nodemailer\package.json" (
  echo [部署] 缺少运行时依赖，正在执行 npm ci ...
  call npm ci --no-audit --no-fund
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络与 Node.js 版本后重试。
    pause
    exit /b 1
  )
)

set HTTPS=0
node server\index.js

echo.
echo Server stopped. Press any key to close.
pause
