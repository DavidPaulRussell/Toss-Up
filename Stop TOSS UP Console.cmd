@echo off
rem Stops a TOSS UP / QUALIA local server left on the game port (normally the launcher stops it when the window closes)
rem and closes the native console host if it is still open.
setlocal
if "%TOSSUP_PORT%"=="" set "TOSSUP_PORT=8797"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$p=[int]$env:TOSSUP_PORT; Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $o=Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess); if ($o -and $o.CommandLine -like '*serve.mjs*') { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }; Get-Process -Name TossUpConsoleHost -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"
endlocal
