# Nook updater.
# Asks GitHub whether a newer Nook has been released. If so, downloads it and copies the new files
# into this Nook folder (the folder above this one). Nook then notices and reloads itself.
# It touches nothing else on your PC, and your saved spaces, videos and movies stay (they live inside Brave).
$ErrorActionPreference = 'Stop'
$repo = 'harshmishra312/Nook'
$root = Split-Path -Parent $PSScriptRoot
$log  = Join-Path $PSScriptRoot 'last-run.json'
$ua   = @{ 'User-Agent' = 'Nook-Updater' }

function Write-Log($data) {
  $data.at = (Get-Date).ToString('o')
  $data | ConvertTo-Json | Set-Content -LiteralPath $log -Encoding UTF8
}

try {
  $local  = (Get-Content -LiteralPath (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json).version
  $rel    = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers $ua
  $latest = $rel.tag_name.TrimStart('v')

  if ([version]$latest -le [version]$local) {
    Write-Log @{ status = 'up-to-date'; version = $local; latest = $latest }
    return
  }

  $asset = $rel.assets | Where-Object { $_.name -eq 'Nook.zip' } | Select-Object -First 1
  if (-not $asset) { throw "Release $latest has no Nook.zip" }

  $tmp = Join-Path $env:TEMP ('nook-update-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile (Join-Path $tmp 'Nook.zip') -Headers $ua -UseBasicParsing
    Expand-Archive -LiteralPath (Join-Path $tmp 'Nook.zip') -DestinationPath (Join-Path $tmp 'x') -Force
    $src = Join-Path $tmp 'x\Nook'
    if (-not (Test-Path -LiteralPath (Join-Path $src 'manifest.json'))) { throw 'The download did not contain Nook' }

    # Copy every file except manifest.json first; the manifest goes last, because a new manifest
    # is what tells Nook to reload, and by then every other file is already in place.
    Get-ChildItem -LiteralPath $src -Recurse -File | Where-Object { $_.Name -ne 'manifest.json' -and $_.Name -ne 'last-run.json' } | ForEach-Object {
      $dest = Join-Path $root $_.FullName.Substring($src.Length + 1)
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
      Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
    }
    Copy-Item -LiteralPath (Join-Path $src 'manifest.json') -Destination (Join-Path $root 'manifest.json') -Force
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-Log @{ status = 'updated'; from = $local; version = $latest; latest = $latest }
} catch {
  Write-Log @{ status = 'error'; error = $_.Exception.Message }
}
