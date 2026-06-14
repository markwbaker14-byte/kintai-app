# Render menu.html -> menu.png (2500x843) using headless Edge or Chrome.
# Zero install: uses the browser already on Windows. Re-run after editing menu.html.

$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$html = Join-Path $here "menu.html"
$png  = Join-Path $here "menu.png"

$browser = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $browser) { throw "No Edge/Chrome found to render the image." }

$uri = ([System.Uri](Resolve-Path $html).Path).AbsoluteUri
if (Test-Path $png) { Remove-Item $png -Force }

# Launch via Start-Process so the browser's harmless stderr noise goes to a file,
# not PowerShell's error stream (which Stop would otherwise turn into a failure).
$errLog  = Join-Path $env:TEMP "edge_render_err.log"
$cliArgs = @(
  "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
  "--window-size=2500,843", "--screenshot=$png", $uri
)
Start-Process -FilePath $browser -ArgumentList $cliArgs -Wait -NoNewWindow -RedirectStandardError $errLog | Out-Null
Remove-Item $errLog -ErrorAction SilentlyContinue

if (-not (Test-Path $png)) { throw "Render produced no file. Try opening menu.html in a browser instead." }
Write-Host "Rendered $png"
