# TOSS UP / QUALIA console launcher helper (called by "Start TOSS UP Console.cmd").
# Starts console\serve.mjs hidden, waits for the port, runs host\TossUpConsoleHost.exe and waits for it,
# then stops the server it started. Never opens a browser.
$ErrorActionPreference = 'Stop'
$here = $env:HERE
$port = [int]$env:TOSSUP_PORT
$log  = $env:LOG
function L([string]$m) { try { New-Item -ItemType Directory -Force -Path (Split-Path $log) | Out-Null; Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $m) } catch {} }
function Up { try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $port); $c.Close(); return $true } catch { return $false } }
function Fail([string]$m) { L ('ERROR: ' + $m); Write-Host $m; Add-Type -AssemblyName System.Windows.Forms; [void][Windows.Forms.MessageBox]::Show($m, 'TOSS UP / QUALIA - console', 'OK', 'Error'); exit 1 }

$srv = $null; $started = $false; $rc = 0
if (Up) {
  $ours = $false
  try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 ('http://127.0.0.1:' + $port + '/build.json'); if ($r.Content -match 'TOSS UP') { $ours = $true } } catch {}
  if ($ours) { L ('reusing the server already listening on port ' + $port) }
  else { Fail ('Port ' + $port + ' is used by another program. Set TOSSUP_PORT to a free port and start again.') }
} else {
  $env:PLUME_PORT = [string]$port
  $srv = Start-Process -FilePath $env:NODE -ArgumentList ('"' + (Join-Path $here 'console\serve.mjs') + '"') -WorkingDirectory ($here + 'console') -WindowStyle Hidden -PassThru
  $started = $true
  L ('server pid ' + $srv.Id + ' on port ' + $port)
  $ok = $false
  for ($i = 0; $i -lt 150; $i++) { if (Up) { $ok = $true; break }; if ($srv.HasExited) { break }; Start-Sleep -Milliseconds 100 }
  if (-not $ok) {
    if (-not $srv.HasExited) { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
    Fail ('The local game server did not start on port ' + $port + '.')
  }
}
try {
  $a = @('--url', ('http://127.0.0.1:' + $port + '/game.html'))   # host logs to %LOCALAPPDATA%\TossUpQualia\console-host.log by default
  if ($started) { $a += @('--watch-pid', [string]$srv.Id) }
  # Default: Esc goes to the game (pause / back); Alt+F4 closes the console.
  # TOSSUP_ESC=close restores the old behaviour where Esc closes the console.
  if ($env:TOSSUP_ESC -eq 'close') { $a += '--esc-close' } else { $a += '--esc-passthrough' }
  $h = Start-Process -FilePath ($here + 'host\TossUpConsoleHost.exe') -ArgumentList $a -WorkingDirectory ($here + 'host') -PassThru -Wait
  $rc = $h.ExitCode
  L ('host exited with code ' + $rc)
  if ($rc -ne 0 -and $rc -ne 3) {
    Add-Type -AssemblyName System.Windows.Forms
    [void][Windows.Forms.MessageBox]::Show(('The console window closed with an error (code ' + $rc + '). See ' + (Join-Path $env:LOCALAPPDATA 'TossUpQualia\console-host.log')), 'TOSS UP / QUALIA - console', 'OK', 'Error')
  }
} finally {
  if ($started -and $srv -and -not $srv.HasExited) { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue; L ('server pid ' + $srv.Id + ' stopped') }
}
exit $rc
