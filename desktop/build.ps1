# Build the same Rust/WebView2 host with the project-local GNU or MSVC toolchain.
param(
    [string]$Dist = "$PSScriptRoot\..\dist",
    [switch]$Test,
    [ValidateSet('gnu','msvc')][string]$Toolchain = 'gnu'
)
$ErrorActionPreference = 'Stop'
$env:VESPER_DIST = (Resolve-Path -LiteralPath $Dist).Path
$gnu = $Toolchain -eq 'gnu'
$tc = if ($gnu) { "$PSScriptRoot\.gnu" } else { "$PSScriptRoot\.toolchain" }
if (-not (Test-Path -LiteralPath "$tc\ready")) { throw 'Prepare the build tools first. See desktop\README.md.' }
$env:CARGO_HOME = "$tc\cargo"
if ($gnu) {
    $env:PATH = "$tc\bin;$tc\mingw64\bin;$tc\lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained;$env:PATH"
    $env:RUSTFLAGS = '-Clink-self-contained=yes'
} else {
    $env:PATH = "$tc\rust\bin;$env:PATH"
    $env:LIB = "$tc\lib\crt;$tc\lib\um;$tc\lib\ucrt"
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = 'rust-lld'
    $env:RUSTFLAGS = '-Ctarget-feature=+crt-static -Clink-arg=/ignore:4099'
}
Push-Location $PSScriptRoot
try {
    cargo build --release --locked
    if ($LASTEXITCODE) { throw 'Build failed' }
    if ($gnu) {
        $loader = Get-Item -Path "$tc\cargo\registry\src\*\webview2-com-sys-0.39.1\x64\WebView2Loader.dll" | Select-Object -First 1
        if (-not $loader) { throw 'WebView2 loader missing' }
        Copy-Item -LiteralPath $loader.FullName -Destination 'WebView2Loader.dll'
        $env:PATH = "$PSScriptRoot;$env:PATH"
    }
    if ($Test) {
        cargo test --release --locked
        if ($LASTEXITCODE) { throw 'Tests failed' }
    }
    Copy-Item -LiteralPath 'target\release\vesper.exe' -Destination 'Vesper.exe'
} finally { Pop-Location }
Get-Item -LiteralPath "$PSScriptRoot\Vesper.exe" | Select-Object FullName,Length
