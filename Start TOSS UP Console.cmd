@echo off
rem TOSS UP / QUALIA v1.0.0-MVP - native full-screen console launcher.
rem Starts the local game server (a copy of the SSD-RAM-XPU console's serve.mjs) on 127.0.0.1, then opens
rem the native console host host\TossUpConsoleHost.exe (borderless WebView2 window, no browser UI).
rem When the window closes (Alt+F4) the server is stopped. No browser is ever opened.
rem Port: set TOSSUP_PORT to change it (default 8797). 8789 is the SSD-RAM-XPU console's own port.
rem Esc: by default Esc goes to the game (pause / back) and Alt+F4 closes the console.
rem      set TOSSUP_ESC=close to restore the old behaviour where Esc closes the console.
setlocal EnableExtensions
set "HERE=%~dp0"
if "%TOSSUP_PORT%"=="" set "TOSSUP_PORT=8797"
set "LOG=%LOCALAPPDATA%\TossUpQualia\launcher.log"

rem --- Node: bundled runtime first, then the per-user install found on AIContinuum, then the old portable path, then PATH.
set "NODE=%HERE%runtime\node\node.exe"
if not exist "%NODE%" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not exist "%NODE%" set "NODE=C:\Users\russe\Desktop\bytefoundry-0.99.2-win64\node-v22.23.4-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"

if not exist "%HERE%host\TossUpConsoleHost.exe" goto :nohost
if not exist "%HERE%console\serve.mjs" goto :noserver
"%NODE%" --version >nul 2>&1
if errorlevel 1 goto :nonode

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%HERE%launch-console.ps1"
set "RC=%ERRORLEVEL%"
endlocal & exit /b %RC%

:nohost
echo The console host is not built yet: %HERE%host\TossUpConsoleHost.exe is missing.
echo Run "Build Console Host.cmd" once, then start again.
pause
endlocal & exit /b 1

:noserver
echo console\serve.mjs is missing from %HERE%
pause
endlocal & exit /b 1

:nonode
echo Node.js was not found. Looked in runtime\node, %LOCALAPPDATA%\Programs\nodejs, the portable folder, and PATH.
pause
endlocal & exit /b 1
