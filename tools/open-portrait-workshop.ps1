param([switch]$NoBrowser, [switch]$Stop)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$base = 'http://127.0.0.1:3000'
$page = "$base/portrait-workshop.html"

function Get-WorkshopStatus {
    try { Invoke-RestMethod -Uri "$base/api/health" -TimeoutSec 1 -DisableKeepAlive }
    catch { $null }
}

$status = Get-WorkshopStatus
if ($status -and $status.workshop -ne 'holodek-room-portraits') {
    throw 'Another service is already using port 3000.'
}
if ($Stop) {
    if (-not $status) {
        Write-Host 'The portrait workshop is stopped.'
        return
    }
    $body = @{ pid = $status.pid } | ConvertTo-Json -Compress
    $shutdown = Invoke-RestMethod -Uri "$base/api/stop" -Method Post -Headers @{ Origin = $base } -ContentType 'application/json' -Body $body -TimeoutSec 3
    if (-not $shutdown.stopping) { throw 'The portrait workshop did not accept the stop request.' }
    foreach ($attempt in 1..12) {
        $remaining = Get-WorkshopStatus
        if (-not $remaining -or $remaining.workshop -ne 'holodek-room-portraits') {
            Write-Host 'The portrait workshop is stopped.'
            return
        }
        Start-Sleep -Milliseconds 250
    }
    throw 'The portrait workshop is still stopping.'
}

if (-not $status) {
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $entry = Join-Path $PSScriptRoot 'serve-portrait-workshop.cjs'
    $server = Start-Process -FilePath $node -ArgumentList ('"' + $entry + '"') -WorkingDirectory $root -WindowStyle Hidden -PassThru
    for ($attempt = 0; $attempt -lt 24 -and -not $status; $attempt++) {
        if ($server.HasExited) { throw 'The portrait workshop could not start. Check whether port 3000 is already in use.' }
        Start-Sleep -Milliseconds 250
        $status = Get-WorkshopStatus
    }
}

if (-not $status -or -not $status.ready -or $status.workshop -ne 'holodek-room-portraits') {
    throw 'The portrait workshop did not become ready on port 3000.'
}
if (-not $NoBrowser) { Start-Process $page | Out-Null }
Write-Host $page
