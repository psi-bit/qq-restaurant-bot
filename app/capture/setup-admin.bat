@echo off
chcp 65001 >nul
cd /d "%~dp0"

net session >nul 2>&1
if %errorlevel% neq 0 (
  echo 需要管理员权限：正在弹出 UAC 提权窗口...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo ============================================
echo  1) 安装 mitmproxy 根证书到「本机」受信任根
echo ============================================
certutil -addstore -f Root "%USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.cer"

echo.
echo ============================================
echo  2) 放行入站 TCP 8888（手机 / 局域网抓包）
echo ============================================
netsh advfirewall firewall delete rule name="mitm-capture-8888" >nul 2>&1
netsh advfirewall firewall add rule name="mitm-capture-8888" dir=in action=allow protocol=TCP localport=8888 profile=any

echo.
echo ============================================
echo  3) 放行入站 TCP 3020（手机 APK 取令牌）
echo ============================================
netsh advfirewall firewall delete rule name="token-service-3020" >nul 2>&1
netsh advfirewall firewall add rule name="token-service-3020" dir=in action=allow protocol=TCP localport=3020 profile=any

echo.
echo 完成。证书已装入本机根存储，8888 与 3020 入站已放行。
pause
