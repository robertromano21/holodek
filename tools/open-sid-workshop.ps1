$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:3000'

try {
    $status = Invoke-RestMethod -Uri "$base/game/lifecycle" -TimeoutSec 2
} catch {
    throw 'Start Holodek on port 3000, then run this launcher again.'
}
if ($status.running -ne $true -or $status.port -ne 3000 -or $status.pid -le 0) {
    throw 'Holodek on port 3000 is still starting or shutting down. Try again once the game is ready.'
}

$page = "$base/sid-to-wav.html"
Start-Process $page | Out-Null
Write-Host "Opened $page"
