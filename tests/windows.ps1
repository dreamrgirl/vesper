# Run Vesper in a hidden WebView2 window with a disposable, isolated user profile.
param([string]$Exe = "$PSScriptRoot\..\desktop\Vesper.exe")
$ErrorActionPreference = 'Stop'
$exePath = (Resolve-Path -LiteralPath $Exe).Path
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..").Path
$work = [System.IO.Path]::GetFullPath((Join-Path $root '.dev'))
$profileDir = Join-Path $work ('test-webview-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
$env:WEBVIEW2_USER_DATA_FOLDER = $profileDir
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=0 --mute-audio --disable-renderer-backgrounding --disable-background-timer-throttling --disable-backgrounding-occluded-windows'
try {
    $app = Start-Process -FilePath $exePath -PassThru -WindowStyle Hidden
    $portFile = Join-Path $profileDir 'EBWebView\DevToolsActivePort'
    $until = [DateTime]::Now.AddSeconds(35)
    while (-not (Test-Path -LiteralPath $portFile)) {
        if ($app.HasExited) { throw 'The test window exited before loading' }
        if ([DateTime]::Now -gt $until) { throw 'Timed out starting WebView2' }
        Start-Sleep -Milliseconds 120
    }
    $port = Get-Content -LiteralPath $portFile -TotalCount 1
    & node "$PSScriptRoot\windows.mjs" $port
    if ($LASTEXITCODE) { throw 'Windows checks failed' }
} finally {
    if ($app -and -not $app.HasExited) {
        $null = $app.CloseMainWindow()
        if (-not $app.WaitForExit(1200)) { $app.Kill(); $app.WaitForExit() }
    }
    $resolved = (Resolve-Path -LiteralPath $profileDir).Path
    if ((Split-Path $resolved -Parent) -eq $work -and (Split-Path $resolved -Leaf) -match '^test-webview-[a-f0-9]{32}$') {
        for ($attempt = 0; $attempt -lt 12; $attempt++) {
            try { Remove-Item -LiteralPath $resolved -Recurse -Force; break }
            catch { Start-Sleep -Milliseconds 250 }
        }
    }
}
