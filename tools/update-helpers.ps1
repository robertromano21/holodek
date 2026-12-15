param([switch]$Check, [switch]$Windows)

$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if ($Windows) {
    $receipt = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'windows\release.json') -Raw | ConvertFrom-Json
    $setup = Join-Path $root 'Holodek-Setup-x64.exe'
    if ($receipt.format -ne 1 -or -not $receipt.uninstallPreservedSaves -or $receipt.unauthorized -ne 403 -or
        $receipt.helpers.concurrency -ne 3 -or -not $receipt.ui.phaser -or -not $receipt.ui.nodeDisabled -or
        $receipt.sha256 -notmatch '^[a-f0-9]{64}$' -or $receipt.sourceHash -notmatch '^[a-f0-9]{64}$') {
        throw 'The verified Windows installer receipt is missing or incomplete.'
    }
    $hash = & node (Join-Path $PSScriptRoot 'windows\build.cjs') --source-hash
    if ($LASTEXITCODE -ne 0 -or $hash -cne $receipt.sourceHash) { throw 'Project files changed after Windows installer verification.' }
    if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant() -cne $receipt.sha256) {
        throw 'The Windows installer changed after verification.'
    }
    if ($Check) { Write-Output $receipt.sha256; exit 0 }
    $process = Start-Process -FilePath $setup -Wait -PassThru
    exit $process.ExitCode
}

$manifestPath = Join-Path $root '.retort-data\helper-updater\current.json'
if (-not (Test-Path -LiteralPath $manifestPath)) { throw 'No verified helper update is ready. Do not restart yet.' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$expectedEngine = 'cd6fa9383ccdc91868e91ad6ec80fe008f2a190e4d81b0cefd2ccc813563c029'
$expectedInstaller = '.retort-data/windows-release/install.cjs'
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
