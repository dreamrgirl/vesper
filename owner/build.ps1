# Builds the private desktop reader without adding anything to the site or player installer.
param([switch]$Verify, [switch]$Install)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$release = Join-Path $root 'release'
[void][IO.Directory]::CreateDirectory($release)
$options = @(
  '/nologo','/optimize+','/codepage:65001',
  "/win32icon:$root\desktop\vesper.ico", "/win32manifest:$root\desktop\vesper.manifest",
  "/resource:$PSScriptRoot\Viewers.xaml,Viewers.xaml",
  "/reference:$framework\WPF\PresentationFramework.dll",
  "/reference:$framework\WPF\PresentationCore.dll",
  "/reference:$framework\WPF\WindowsBase.dll",
  '/reference:System.Xaml.dll','/reference:System.Net.Http.dll',
  '/reference:System.Web.Extensions.dll','/reference:System.Security.dll'
)
if ($Verify) {
  $temp = Join-Path $root '.dev'
  [void][IO.Directory]::CreateDirectory($temp)
  & $compiler @options /define:VERIFY /target:exe "/out:$temp\viewer-check.exe" "$PSScriptRoot\Viewers.cs"
  if ($LASTEXITCODE) { throw 'Viewer test compilation failed.' }
  & "$temp\viewer-check.exe" "$temp\viewer-check.png"
  if ($LASTEXITCODE) { throw 'Viewer rendering check failed.' }
}
& $compiler @options /target:winexe "/out:$release\Vesper Viewers.exe" "$PSScriptRoot\Viewers.cs"
if ($LASTEXITCODE) { throw 'Viewer compilation failed.' }
Get-Item -LiteralPath "$release\Vesper Viewers.exe" | Select-Object FullName,Length
if ($Install) {
  $directory = Join-Path $env:LOCALAPPDATA 'Vesper\Owner'
  $target = Join-Path $directory 'Vesper Viewers.exe'
  $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Vesper Viewers.lnk'
  if (!(Test-Path -LiteralPath (Join-Path $directory 'viewers.dat'))) { throw 'Register the owner account before installing.' }
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($link)
  if ($shortcut.TargetPath -and $shortcut.TargetPath -ne $target) { throw 'A different Start menu shortcut already uses this name.' }
  Copy-Item -LiteralPath "$release\Vesper Viewers.exe" -Destination $target -Force
  $shortcut.TargetPath = $target
  $shortcut.WorkingDirectory = $directory
  $shortcut.IconLocation = "$target,0"
  $shortcut.Description = 'Private live activity for the Vesper website'
  $shortcut.Save()
  if ($shell.CreateShortcut($link).TargetPath -ne $target) { throw 'Could not verify the shortcut.' }
  Write-Output "Installed private viewer at $target"
}
