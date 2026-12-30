# Run once on the owner's Windows account. Only the verifier belongs on Render.
param([switch]$Rebind)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$root = Split-Path -Parent $PSScriptRoot
$directory = Join-Path $env:LOCALAPPDATA 'Vesper\Owner'
$credential = Join-Path $directory 'viewers.dat'
$verifier = Join-Path $root 'server\owner.sha256'
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
if ((Test-Path -LiteralPath $verifier) -and !(Test-Path -LiteralPath $credential) -and !$Rebind) {
  throw 'A reader is already registered. Use -Rebind only to replace its access.'
}
if ((Test-Path -LiteralPath $credential) -and !$Rebind) {
  $bytes = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($credential),$null,$scope)
} else {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
}
if ($bytes.Length -ne 32) { throw 'Invalid local credential.' }
$hex = [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
$sha = [Security.Cryptography.SHA256]::Create()
try {
  $digest = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($hex))).Replace('-','').ToLowerInvariant()
} finally { $sha.Dispose() }
if (!$Rebind -and (Test-Path -LiteralPath $verifier) -and [IO.File]::ReadAllText($verifier).Trim() -ne $digest) {
  throw 'This account is not the registered reader.'
}
[void][IO.Directory]::CreateDirectory($directory)
[IO.File]::WriteAllBytes($credential,[Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope))
[IO.File]::WriteAllText($verifier,$digest + [Environment]::NewLine,[Text.Encoding]::ASCII)
[Array]::Clear($bytes,0,$bytes.Length)
Write-Output 'The private reader is bound to this Windows account. Deploy only server/owner.sha256.'
