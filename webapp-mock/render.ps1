# Render punch.html -> punch-mock.png (1000x1600 @2x = 2000x3200) via headless Edge/Chrome.
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$html = Join-Path $here "punch.html"
$png  = Join-Path $here "punch-mock.png"

$browser = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw "No Edge/Chrome found to render the image." }

$uri = ([System.Uri](Resolve-Path $html).Path).AbsoluteUri
if (Test-Path $png) { Remove-Item $png -Force }

$errLog  = Join-Path $env:TEMP "edge_mock_err.log"
$cliArgs = @(
  "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
  "--window-size=1000,1600", "--screenshot=$png", $uri
)
Start-Process -FilePath $browser -ArgumentList $cliArgs -Wait -NoNewWindow -RedirectStandardError $errLog | Out-Null
Remove-Item $errLog -ErrorAction SilentlyContinue

if (-not (Test-Path $png)) { throw "Render produced no file." }
Write-Host "Rendered $png"
