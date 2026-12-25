@echo off
rem TOSS UP / QUALIA - LAN and Constellation lobby (opt-in). Starts the normal game server (serve.mjs, unchanged, loopback only),
rem the lobby host (lan-host.mjs --lan: UDP multicast 239.255.77.88:41234 TTL 1 + TCP 8800 on this PC's private-range IP only),
rem and opens the lobby page. The first run shows a Windows Firewall prompt for Node.js: allow it on PRIVATE networks only.
rem Close the two minimized windows to stop everything.
setlocal
set "HERE=%~dp0"
set "NODE=C:\Users\russe\AppData\Local\Programs\nodejs\node.exe"
if not exist "%NODE%" set "NODE=C:\Users\russe\Desktop\bytefoundry-0.99.2-win64\node-v22.23.4-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
start "TOSS UP game server" /min "%NODE%" "%HERE%serve.mjs"
start "TOSS UP LAN lobby host" /min "%NODE%" "%HERE%lan-host.mjs" --lan --name "%COMPUTERNAME%"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8788/lan.html"
endlocal
