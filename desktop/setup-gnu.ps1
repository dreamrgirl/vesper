$ErrorActionPreference='Stop'
$dest = "$PSScriptRoot\.gnu"
New-Item -ItemType Directory -Path $dest -Force | Out-Null
$packages = @{
  'cargo' = 'df31a4240697a3b3adb281080b880a2077d35de599e3f8810130a07efcae01e3'
  'rustc' = 'c6014908d7ac053a3255c2dc84b2e5ca610f025e2e2fde61ee355d207847a790'
  'rust-std' = '5ea6ae34ad54afa4a0c1a754777b1158672b4dba4e6f903f50c8e4d4616b306d'
  'rust-mingw' = 'e7c3d3faa0fe5a80b1b8014e9b27ec1a91af83793c10e0320833164939bd989a'
}
foreach ($name in $packages.Keys) {
  $archive = "$name-1.101.0-x86_64-pc-windows-gnu.tar.xz"
  $file = Join-Path $dest $archive
  Write-Output "Preparing $name"
  if (-not (Test-Path -LiteralPath $file)) {
    curl.exe --fail --silent --show-error --retry 3 -L "https://static.rust-lang.org/dist/2026-12-24/$archive" -o $file
    if ($LASTEXITCODE) {throw "Could not fetch $archive"}
  }
  if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $packages[$name]) { throw "Checksum mismatch in $archive" }
  tar.exe -xf $file -C $dest --strip-components 2
  if ($LASTEXITCODE) {throw "Could not extract $archive"}
  Remove-Item -LiteralPath $file
}
$binutils = @{
  'mingw-w64-x86_64-binutils-2.47-5-any.pkg.tar.zst' = 'a5e6de675bcd9d47bdb94f555ab6af9589a4c7dc813ab053c1c9c71f4aa03406'
  'mingw-w64-x86_64-gettext-runtime-1.0-2-any.pkg.tar.zst' = '3eedf443f19de20214241dcf82c1791ac5c962dc01538fc2c1e17a02d71d91de'
  'mingw-w64-x86_64-zlib-1.4-3-any.pkg.tar.zst' = '5b9d8501886814d21a621635c28855737218c21dac97701a71b66e4ae8cd5e7e'
  'mingw-w64-x86_64-zstd-1.6.0-1-any.pkg.tar.zst' = 'a923bc374cafd840cc05d7a35cafe84b3a8623469afe47c847ebc77509f82d7d'
  'mingw-w64-x86_64-libiconv-1.19.1-1-any.pkg.tar.zst' = '50e915aa36fdbe6c84acc8954e939275609ba051cdb4eeeff3884453c28efde0'
}
foreach ($archive in $binutils.Keys) {
  $file = Join-Path $dest $archive
  Write-Output "Preparing $archive"
  curl.exe --fail --silent --show-error --retry 2 -L "https://repo.msys2.org/mingw/mingw64/$archive" -o $file
  if ($LASTEXITCODE) {throw "Could not fetch $archive"}
  if ((Get-FileHash -LiteralPath $file).Hash -ne $binutils[$archive]) {throw "Checksum mismatch in $archive"}
  tar.exe -xf $file -C $dest mingw64/bin
  if ($LASTEXITCODE) {throw "Could not extract $archive"}
  Remove-Item -LiteralPath $file
}

& "$dest\bin\rustc.exe" --version
if ($LASTEXITCODE) {throw 'Rust compiler failed'}
Set-Content -LiteralPath "$dest\ready" -Value '1.101.0'
