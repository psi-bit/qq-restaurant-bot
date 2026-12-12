@echo off
chcp 65001 >nul
powershell -NoProfile -Command "$p='HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'; Set-ItemProperty -Path $p -Name ProxyEnable -Value 1 -Type DWord; Set-ItemProperty -Path $p -Name ProxyServer -Value '127.0.0.1:8888' -Type String; Set-ItemProperty -Path $p -Name ProxyOverride -Value 'localhost;127.*;10.*;192.168.*;<local>' -Type String; Write-Host '系统代理已指向 127.0.0.1:8888'"
pause
