@echo off
chcp 65001 >nul
powershell -NoProfile -Command "$p='HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'; Set-ItemProperty -Path $p -Name ProxyEnable -Value 0 -Type DWord; Write-Host '系统代理已关闭'"
pause
