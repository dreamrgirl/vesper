# Produce the two ready-to-open clients and a ZIP for moving the Windows app.
$ErrorActionPreference = 'Stop'
Push-Location (Resolve-Path -LiteralPath "$PSScriptRoot\..").Path
try {
    npm.cmd run build
    if ($LASTEXITCODE) { throw 'Browser build failed' }
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1 -Test
    if ($LASTEXITCODE) { throw 'Native build failed' }
    Copy-Item -LiteralPath 'desktop\Vesper.exe','desktop\WebView2Loader.dll' -Destination 'release' -Force
    Compress-Archive -LiteralPath 'release\Vesper.exe','release\WebView2Loader.dll' -DestinationPath 'release\Vesper-Windows-x64.zip' -Force
    node scripts/verify.mjs
    if ($LASTEXITCODE) { throw 'Package verification failed' }
} finally {
    Pop-Location
}
