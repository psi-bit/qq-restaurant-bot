@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  Vue 3 + Vite dev server
echo  Requires backend running via start.bat
echo  Dev URL: http://localhost:5173
echo ============================================
echo.

npm run dev
pause
