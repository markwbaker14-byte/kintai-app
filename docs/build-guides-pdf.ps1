# Build the client guide PDFs from their print HTML via headless Edge/Chrome. Zero install.
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot

$browser = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw "No Edge/Chrome found." }

$jobs = @(
  @{ html = "manager-guide.html"; pdf = "manager-guide-ja.pdf" },
  @{ html = "staff-guide.html";   pdf = "staff-guide-ja.pdf" }
)

foreach ($j in $jobs) {
  $html = Join-Path $here $j.html
  $pdf  = Join-Path $here $j.pdf
  if (Test-Path $pdf) { Remove-Item $pdf -Force }
  $uri = ([System.Uri]$html).AbsoluteUri
  $errLog = Join-Path $env:TEMP ("guide_" + $j.pdf + ".log")
  Start-Process -FilePath $browser -ArgumentList @("--headless","--disable-gpu","--no-pdf-header-footer","--print-to-pdf=$pdf",$uri) -Wait -NoNewWindow -RedirectStandardError $errLog | Out-Null
  Remove-Item $errLog -ErrorAction SilentlyContinue
  if (-not (Test-Path $pdf)) { throw "Failed to build $($j.pdf)" }
  Write-Host ("Built {0} ({1:N0} bytes)" -f $j.pdf, (Get-Item $pdf).Length)
}
