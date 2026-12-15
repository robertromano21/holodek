param([switch]$Check)

$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$manifestPath = Join-Path $root '.retort-data\helper-updater\current.json'
if (-not (Test-Path -LiteralPath $manifestPath)) { throw 'No verified helper update is ready. Do not restart yet.' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$expectedEngine = 'cd6fa9383ccdc91868e91ad6ec80fe008f2a190e4d81b0cefd2ccc813563c029'
$expectedInstaller = '.retort-data/room-portrait-depth-release/install.cjs'
if ($manifest.engineHash -ne $expectedEngine -or $manifest.installer -cne $expectedInstaller -or -not $manifest.verificationHash) {
    throw 'The helper handoff does not match the verified room portrait release.'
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
