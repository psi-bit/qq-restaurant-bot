@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  QQ Restaurant Bot Console (HTTP dev mode)
echo  WARNING: password sent in plaintext!
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 node，请先安装 Node.js 20 或更高版本。
  pause
  exit /b 1
)

if not exist "node_modules\nodemailer\package.json" (
  echo [部署] 缺少运行时依赖，正在执行 npm ci ...
  call npm ci --no-audit --no-fund
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络与 Node.js 版本后重试。
    pause
    exit /b 1
  )
)

if not exist "web\dist\index.html" (
  echo [部署] 缺少前端构建产物，正在执行 npm run build ...
  call npm run build
  if errorlevel 1 (
    echo [错误] 前端构建失败。
    pause
    exit /b 1
  )
)

if not exist "data" mkdir "data" >nul

set "PORT=3010"
set "HTTPS=0"

REM HTTP 模式与后台 HTTPS 服务共用 3010 端口，先停掉后台服务再独占启动
if exist "data\server.pid" (
  echo [准备] 检测到后台服务记录，先停止以释放端口 %PORT% ...
  node tools\service.js stop >nul 2>nul
  ping -n 2 127.0.0.1 >nul
)

netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  echo [错误] 端口 %PORT% 仍被占用，无法启动 HTTP 服务。
  echo        占用进程信息：
  netstat -ano | findstr /R /C:":%PORT% .*LISTENING"
  echo        请先关闭占用该端口的程序，或修改本脚本中的 PORT 后重试。
  pause
  exit /b 1
)

echo [启动] HTTP 服务端口：%PORT%，访问 http://localhost:%PORT%/
echo        按 Ctrl+C 停止服务。
echo.

node server\index.js
set "CODE=%ERRORLEVEL%"

echo.
if not "%CODE%"=="0" (
  echo [错误] 服务异常退出，退出码 %CODE%，请查看上方日志。
) else (
  echo 服务已停止。
)
pause
exit /b %CODE%
