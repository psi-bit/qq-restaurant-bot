@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  QQ Restaurant Bot Console (HTTPS)
echo  Port: 3010  /  Bind: 0.0.0.0
echo ============================================
echo.

where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 npm，请先安装 Node.js 20 或更高版本。
  pause
  exit /b 1
)

if not exist "node_modules\nodemailer\package.json" (
  echo [部署] 缺少运行时依赖，正在执行 npm ci ...
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto :deploy_failed
)

if not exist "web\dist\index.html" (
  echo [部署] 缺少前端构建产物，正在执行 npm run build ...
  call npm run build
  if errorlevel 1 goto :deploy_failed
)

if not exist "server\game\frames.json" (
  if exist "server\game\frames.example.json" (
    echo [部署] 从脱敏模板生成 server\game\frames.json
    copy /y "server\game\frames.example.json" "server\game\frames.json" >nul
  )
)

if not exist "data" mkdir "data" >nul

node tools\service.js start
if errorlevel 1 goto :deploy_failed

echo.
ping -n 3 127.0.0.1 >nul
exit /b 0

:deploy_failed
echo.
echo [错误] 部署或后台启动失败，请检查 data\server.err.log 与 Node.js 版本后重试。
pause
exit /b 1
