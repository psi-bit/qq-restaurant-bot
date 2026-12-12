@echo off
chcp 65001 >nul
cd /d "%~dp0..\.."

echo ============================================
echo  QQ 经典餐厅 · 抓包服务（mitmproxy）
echo  端口: 8888   监听: 0.0.0.0
echo  记录: app\capture\flows.jsonl
echo ============================================
echo.

for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do (
  for /f "tokens=* delims= " %%b in ("%%a") do echo 局域网代理地址: %%b:8888
)
echo.

"C:\Users\17937\AppData\Roaming\Python\Python313\Scripts\mitmdump.exe" -p 8888 --listen-host 0.0.0.0 -s app\capture\mitm_addon.py --set block_global=false
pause
