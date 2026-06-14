# Build proposal.pdf from proposal.html, inlining the web-app mock image as base64
# (so the PDF is self-contained), via headless Edge/Chrome print-to-pdf. Zero install.
$ErrorActionPreference = "Stop"
$here  = $PSScriptRoot
$html  = Join-Path $here "proposal.html"
$mock  = Join-Path $here "..\webapp-mock\punch-mock.png"
$tmp   = Join-Path $here "proposal.print.html"
$pdf   = Join-Path $here "proposal.pdf"

$browser = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw "No Edge/Chrome found." }

# Inline the mock image as a data URI into a temporary print copy.
$b64  = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path $mock)))
$raw  = [IO.File]::ReadAllText($html, [Text.Encoding]::UTF8)
$full = $raw.Replace('__MOCK__', "data:image/png;base64,$b64")
[IO.File]::WriteAllText($tmp, $full, (New-Object Text.UTF8Encoding($false)))

$uri = ([System.Uri]$tmp).AbsoluteUri
if (Test-Path $pdf) { Remove-Item $pdf -Force }

$errLog  = Join-Path $env:TEMP "edge_pdf_err.log"
$cliArgs = @("--headless", "--disable-gpu", "--no-pdf-header-footer", "--print-to-pdf=$pdf", $uri)
Start-Process -FilePath $browser -ArgumentList $cliArgs -Wait -NoNewWindow -RedirectStandardError $errLog | Out-Null
Remove-Item $errLog -ErrorAction SilentlyContinue
Remove-Item $tmp   -ErrorAction SilentlyContinue

if (-not (Test-Path $pdf)) { throw "PDF was not produced." }
Write-Host "Built $pdf"
