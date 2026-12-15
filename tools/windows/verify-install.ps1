param([Parameter(Mandatory)][string]$Installer)

$ErrorActionPreference = 'Stop'
$installerFile = (Resolve-Path -LiteralPath $Installer).Path
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Holodek.Desktop_is1'
if (Test-Path -LiteralPath $registry) { throw 'Run installer verification from a Windows account without Holodek Desktop installed.' }

$testRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('HolodekInstallTest-' + [Guid]::NewGuid().ToString('N'))
$installDir = Join-Path $testRoot 'Game Files'
$report = Join-Path $testRoot 'result.json'
New-Item -ItemType Directory $testRoot | Out-Null
$silent = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/NOCLOSEAPPLICATIONS')

function Invoke-HiddenProcess([string]$File, [string[]]$Arguments, [int]$Timeout = 120000) {
    $proc = Start-Process -FilePath $File -ArgumentList $Arguments -WorkingDirectory (Split-Path -Parent $File) -WindowStyle Hidden -PassThru
    if (-not $proc.WaitForExit($Timeout)) {
        $proc.Kill()
        throw ('Verification timed out waiting for ' + $File)
    }
    $proc.Refresh()
    if ($proc.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $report) { Write-Host (Get-Content -LiteralPath $report -Raw) }
        throw ('Process exited with code {0} for {1}. Logs in {2}' -f $proc.ExitCode, $File, $testRoot)
    }
}

$listener = New-Object System.Net.Sockets.TcpListener ([System.Net.IPAddress]::Loopback), 0
$listener.Start()
$port = $listener.LocalEndpoint.Port
$listener.Stop()
$previousPort = $env:HOLODEK_INSTALL_TEST_PORT
$env:HOLODEK_INSTALL_TEST_PORT = $port
$app = Join-Path $installDir 'Holodek.exe'
$uninstaller = Join-Path $installDir 'unins000.exe'
$startup = Join-Path $installDir 'resources\game\.retort-data\desktop-startup.log'
try {
    Invoke-HiddenProcess $installerFile ($silent + @('/NOICONS', ('/DIR="' + $installDir + '"'), ('/LOG="' + (Join-Path $testRoot 'setup.log') + '"')))
    if (-not (Test-Path -LiteralPath $registry) -or -not (Test-Path -LiteralPath $app)) { throw 'Setup did not register and install Holodek.' }
    Invoke-HiddenProcess $app @('--verify-install="' + $report + '"') 60000
    $result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
    if ($result.error -or $result.health.port -ne $port) { throw 'The application did not verify its own server and renderer.' }
    if (Get-Process -Id $result.health.pid -ErrorAction SilentlyContinue) { throw 'The desktop server survived application exit.' }
    $marker = Join-Path $installDir 'resources\game\.retort-data\saves\verification-marker'
    New-Item -ItemType Directory -Path (Split-Path -Parent $marker) -Force | Out-Null
    Set-Content -LiteralPath $marker 'keep user data' -Encoding Ascii
    Copy-Item -LiteralPath $startup -Destination $testRoot
    Invoke-HiddenProcess $uninstaller $silent
    if ((Test-Path -LiteralPath $app) -or (Test-Path -LiteralPath $registry) -or -not (Test-Path -LiteralPath $marker)) {
        throw 'Uninstall did not remove the application and preserve user data.'
    }
    $result | Add-Member -NotePropertyName sha256 -NotePropertyValue (Get-FileHash -LiteralPath $installerFile -Algorithm SHA256).Hash.ToLowerInvariant()
    $result | Add-Member -NotePropertyName uninstallPreservedSaves -NotePropertyValue $true
    $result | ConvertTo-Json -Depth 8
} catch {
    if (Test-Path -LiteralPath $startup) { Get-Content -LiteralPath $startup -Tail 20 | Write-Host }
    if (Test-Path -LiteralPath $uninstaller) { Invoke-HiddenProcess $uninstaller $silent }
    throw
} finally {
    $env:HOLODEK_INSTALL_TEST_PORT = $previousPort
}
