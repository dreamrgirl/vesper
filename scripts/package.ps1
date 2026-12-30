# Produce the two ready-to-open clients and a ZIP for moving the Windows app.
$ErrorActionPreference = 'Stop'
Push-Location (Resolve-Path -LiteralPath "$PSScriptRoot\..").Path
try {
    # A fresh install uses the same service and public invites as GitHub Pages.
    # Existing per-device video API settings (including localhost) still win.
    if (-not $env:VITE_API_BASE_URL) { $env:VITE_API_BASE_URL = 'https://vesper-api-mpyv.onrender.com' }
    if (-not $env:VITE_SITE_URL) { $env:VITE_SITE_URL = 'https://dreamrgirl.github.io/vesper/' }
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
