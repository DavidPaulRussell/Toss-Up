@echo off
rem TOSS UP: ask your router to open the relay port (UPnP / NAT-PMP / PCP). Start the 443 relay first. Ctrl+C removes the mappings again.
cd /d "%~dp0"
node nat-host.mjs --port 443 %*
pause
