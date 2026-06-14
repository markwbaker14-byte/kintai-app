# Create the rich menu, upload menu.png, and set it as the default for all users.
# Requires: $env:LINE_CHANNEL_ACCESS_TOKEN and a rendered menu.png (run render.ps1 first).
# Uses curl.exe (bundled with Windows 10/11) so binary upload and UTF-8 JSON are clean.

$ErrorActionPreference = "Stop"
$here  = $PSScriptRoot
$json  = Join-Path $here "richmenu.json"
$png   = Join-Path $here "menu.png"
$token = $env:LINE_CHANNEL_ACCESS_TOKEN

if (-not $token)         { throw "Set `$env:LINE_CHANNEL_ACCESS_TOKEN first." }
if (-not (Test-Path $png)) { throw "menu.png not found. Run .\render.ps1 first." }

# 1. Create the rich menu object (api.line.me)
$create = & curl.exe -s -X POST "https://api.line.me/v2/bot/richmenu" `
  -H "Authorization: Bearer $token" `
  -H "Content-Type: application/json" `
  --data-binary "@$json"
$id = ($create | ConvertFrom-Json).richMenuId
if (-not $id) { throw "Create failed: $create" }
Write-Host "Created rich menu: $id"

# 2. Upload the image (note the api-data.line.me host)
& curl.exe -s -X POST "https://api-data.line.me/v2/bot/richmenu/$id/content" `
  -H "Authorization: Bearer $token" `
  -H "Content-Type: image/png" `
  --data-binary "@$png" | Out-Null
Write-Host "Uploaded image."

# 3. Set as the default rich menu for all users
& curl.exe -s -X POST "https://api.line.me/v2/bot/user/all/richmenu/$id" `
  -H "Authorization: Bearer $token" | Out-Null
Write-Host "Set as default. Done -> $id"

# --- Housekeeping ---------------------------------------------------------
# Re-running this creates a NEW menu each time (old ones linger). To list / delete:
#   curl.exe -s https://api.line.me/v2/bot/richmenu/list -H "Authorization: Bearer $token"
#   curl.exe -s -X DELETE https://api.line.me/v2/bot/richmenu/<ID> -H "Authorization: Bearer $token"
