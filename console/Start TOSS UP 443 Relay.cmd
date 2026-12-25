@echo off
rem TOSS UP / QUALIA - port-443 relay + LAN lobby (opt-in). Same as "Start TOSS UP LAN Lobby.cmd", plus relay\relay443.mjs on port 443:
rem   * WebTransport (HTTP/3 datagrams, UDP 443) - needs ..\wt-optional\node_modules (bundled prebuilt win32-x64 binary); browsers
rem     reach it by certificate hash, so there is NO trust prompt.
rem   * WSS (WebSocket over TLS, TCP 443) - no dependencies. The certificate is self-signed (made at start, valid 13 days), so a
rem     browser only uses WSS after you open https://<this PC's IP>/tu/info once and accept the warning. WebTransport does not need this.
rem The relay only forwards tu-net input packets and the six lobby control messages; everything else is dropped and counted.
rem First run: Windows Firewall asks about Node.js - allow PRIVATE networks only (TCP 443 and UDP 443 both go through that prompt).
rem If port 443 is already used on this PC (IIS, Skype, VPN), edit RPORT below (e.g. 8443); players still race it against WebRTC.
rem Close the three minimized windows to stop everything.
setlocal
set "HERE=%~dp0"
set "RPORT=443"
set "NODE=C:\Users\russe\AppData\Local\Programs\nodejs\node.exe"
if not exist "%NODE%" set "NODE=C:\Users\russe\Desktop\bytefoundry-0.99.2-win64\node-v22.23.4-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
start "TOSS UP game server" /min "%NODE%" "%HERE%serve.mjs"
start "TOSS UP 443 relay" /min "%NODE%" "%HERE%relay\relay443.mjs" --port %RPORT% --name "%COMPUTERNAME%"
timeout /t 2 /nobreak >nul
start "TOSS UP LAN lobby host" /min "%NODE%" "%HERE%lan-host.mjs" --lan --name "%COMPUTERNAME%" --relay %RPORT%
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8788/lan.html"
endlocal
