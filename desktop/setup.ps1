# Downloads a project-local Rust + MSVC-library toolchain into .toolchain (about 1 GB on disk).
# No admin rights, PATH changes, registry writes or global installs. Delete .toolchain to remove it.
param([switch]$AcceptMicrosoftBuildToolsLicense)
$ErrorActionPreference = 'Stop'
if (-not $AcceptMicrosoftBuildToolsLicense) {
    throw 'Setup requires the Microsoft Build Tools license. Read https://go.microsoft.com/fwlink/?LinkId=2086102 first. If you agree, run setup.ps1 with -AcceptMicrosoftBuildToolsLicense.'
}
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
$tc = "$PSScriptRoot\.toolchain"
$tar = "$env:SystemRoot\System32\tar.exe"
$rust = 'https://static.rust-lang.org/dist/2026-12-24'
$triple = 'x86_64-pc-windows-msvc'

function Install-Archive($url, $sha256, $dest, $strip) {
    $file = "$tc\$(Split-Path $url -Leaf)"
    Write-Host "Fetching $url"
    Invoke-WebRequest -UseBasicParsing $url -OutFile $file
    if ((Get-FileHash $file -Algorithm SHA256).Hash -ne $sha256) { throw "Checksum mismatch: $file" }
    New-Item -ItemType Directory -Force $dest | Out-Null
    & $tar -xf $file -C $dest --strip-components $strip
    if ($LASTEXITCODE) { throw "Could not extract $file" }
    Remove-Item $file
}

New-Item -ItemType Directory -Force $tc | Out-Null
Install-Archive "$rust/rustc-1.101.0-$triple.tar.xz" '53cc02e86e43f2c41a73a12f4e585ba17421cb3dab492c88cf92152d0a74ac6e' "$tc\rust" 2
Install-Archive "$rust/cargo-1.101.0-$triple.tar.xz" '1b76b2463ca8f8f1635cbcc423ab392ae3177fa4c4adde185418fc6983b1d43a' "$tc\rust" 2
Install-Archive "$rust/rust-std-1.101.0-$triple.tar.xz" '449e2e577f4b3418d6e121bd7f17825819ea2c19daae07b8aedfe6ed52d01378' "$tc\rust" 2
Install-Archive "https://github.com/Jake-Shadle/xwin/releases/download/0.10.0/xwin-0.10.0-$triple.tar.gz" '96e83665ef5c1406aabd0be603a8d08e67e604f36fda630b6807ee948a614e26' "$tc\xwin" 1

# The winsysroot layout is the one that needs no symlinks, which would require elevation.
& "$tc\xwin\xwin.exe" --accept-license --arch x86_64 --cache-dir "$tc\xwin-cache" splat --disable-symlinks --use-winsysroot-style --output "$tc\msvc"
if ($LASTEXITCODE) { throw 'xwin failed' }
# Rust links against the libraries only, so drop the headers and downloads.
if (Test-Path "$tc\lib") { Remove-Item -Recurse -Force "$tc\lib" }
New-Item -ItemType Directory "$tc\lib" | Out-Null
Move-Item (Resolve-Path "$tc\msvc\VC\Tools\MSVC\*\lib\x86_64") "$tc\lib\crt"
Move-Item (Resolve-Path "$tc\msvc\Windows Kits\10\Lib\*\um\x86_64") "$tc\lib\um"
Move-Item (Resolve-Path "$tc\msvc\Windows Kits\10\Lib\*\ucrt\x86_64") "$tc\lib\ucrt"
Remove-Item -Recurse -Force "$tc\msvc", "$tc\xwin-cache", "$tc\xwin"
Set-Content "$tc\ready" 'ok'
