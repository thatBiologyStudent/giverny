# Starts Giverny and opens it in its own app window (Edge/Chrome --app mode).
#   .\start.ps1            -> Mistral Vibe (vibe-acp)
#   .\start.ps1 -Mock      -> offline mock agent, no account needed
#   .\start.ps1 -Port 4600
param(
	[switch]$Mock,
	[int]$Port = 4537,
	[string]$Agent = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$url = "http://localhost:$Port"

$nodeArgs = @("$root\server\index.js", "--port", "$Port")
if ($Mock) { $nodeArgs += "--mock" }
if ($Agent) { $nodeArgs += @("--agent", $Agent) }

# Reuse a server that is already listening on the port.
$listening = $false
try { $listening = (Test-NetConnection -ComputerName 127.0.0.1 -Port $Port -InformationLevel Quiet -WarningAction SilentlyContinue) } catch {}
if (-not $listening) {
	$server = Start-Process -FilePath "node" -ArgumentList $nodeArgs -WorkingDirectory $root -WindowStyle Hidden -PassThru
	for ($i = 0; $i -lt 40; $i++) {
		Start-Sleep -Milliseconds 250
		try { Invoke-WebRequest -Uri "$url/api/config" -UseBasicParsing -TimeoutSec 2 | Out-Null; break } catch {}
	}
}

$profileDir = Join-Path $env:LOCALAPPDATA "Giverny\browser-profile"
$candidates = @(
	"${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
	"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
	"$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
	"$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$browser = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if ($browser) {
	Start-Process -FilePath $browser -ArgumentList @("--app=$url", "--user-data-dir=$profileDir", "--window-size=1280,860")
} else {
	Start-Process $url
}
if ($server) { Write-Host "Giverny server running (PID $($server.Id)) at $url. Stop it with: Stop-Process -Id $($server.Id)" }
