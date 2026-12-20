param([switch]$Check, [switch]$Windows, [switch]$Utilities)

$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if ($Windows -or $Utilities) {
    if ($Windows -and $Utilities) { throw 'Select one installer with -Windows or -Utilities.' }
    $receipt = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'windows\release.json') -Raw | ConvertFrom-Json
    $name = if ($Utilities) { 'Holodek-Utilities-Setup-x64.exe' } else { 'Holodek-Setup-x64.exe' }
    $setup = Join-Path $root $name
    $installer = $receipt.installers.$name
    $workshops = if ($Utilities) { $installer.utilities } else { $installer.bundledUtilities }
    if ($receipt.format -ne 2 -or -not $installer.uninstallPreservedSaves -or $installer.unauthorized -ne 403 -or
        $installer.voice.Count -ne 2 -or -not $installer.fullscreenShortcut -or -not $workshops.portraitBackend -or -not $workshops.portraitHosted -or -not $workshops.sidBackend -or -not $workshops.environmentBackend -or
        ($Windows -and (-not $installer.hostedModels -or $installer.helpers.concurrency -ne 3 -or -not $installer.ui.phaser -or -not $installer.ui.audioWorklet)) -or
        $installer.sha256 -notmatch '^[a-f0-9]{64}$' -or $receipt.sourceHash -notmatch '^[a-f0-9]{64}$') {
        throw 'The verified Windows installer receipt is missing or incomplete.'
    }
    $hash = & node (Join-Path $PSScriptRoot 'windows\build.cjs') --source-hash
    if ($LASTEXITCODE -ne 0 -or $hash -cne $receipt.sourceHash) { throw 'Project files changed after Windows installer verification.' }
    if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant() -cne $installer.sha256) {
        throw 'The Windows installer changed after verification.'
    }
    if ($Check) { Write-Output $installer.sha256; exit 0 }
    $process = Start-Process -FilePath $setup -Wait -PassThru
    exit $process.ExitCode
}

$manifestPath = Join-Path $root '.retort-data\helper-updater\current.json'
if (-not (Test-Path -LiteralPath $manifestPath)) { throw 'No verified helper update is ready. Do not restart yet.' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$expectedEngine = 'f8351e4a7e8d312a4c40965f2dfe0df1e34391a77c09ba34335441a268e815ad'
$expectedInstaller = '.retort-data/genre-fixture-release/install.cjs'
if ($manifest.engineHash -ne $expectedEngine -or $manifest.installer -cne $expectedInstaller -or -not $manifest.verificationHash) {
    throw 'The helper handoff does not match the verified Holodek release.'
}
$installer = [System.IO.Path]::GetFullPath((Join-Path $root $manifest.installer))
if (-not $installer.StartsWith(($root + [System.IO.Path]::DirectorySeparatorChar), [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'The installer must be inside the Holodek project.'
}
if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant() -ne $manifest.installerHash) {
    throw 'The helper updater changed after verification. Do not restart yet.'
}
if ($manifest.verificationHash) {
    $receipt = Join-Path (Split-Path -Parent $installer) 'verified.json'
    if ((Get-FileHash -LiteralPath $receipt -Algorithm SHA256).Hash.ToLowerInvariant() -ne $manifest.verificationHash) {
        throw 'The release verification receipt has changed.'
    }
}
if ($Check) {
    & node $installer --check
    if ($LASTEXITCODE -ne 0) { throw 'The release did not pass verification.' }
    exit 0
}
Write-Host 'Checking the exact verified PC release and all three selected local or website helpers...'
Write-Host ("Verified engine: {0}" -f $manifest.engineHash)
# The installer verifies source, tests, and the running engine before touching helpers.
& node $installer --helpers
if ($LASTEXITCODE -eq 2) {
    Write-Warning 'Update paused before deployment: close and relaunch Holodek (or restart only gameServer if using PM2), then run this command again before playing. Leave gameServer2 untouched.'
    exit 2
}
if ($LASTEXITCODE -ne 0) { throw 'Helper update did not finish. Keep gameServer running and report the error above; do not restart it again.' }
