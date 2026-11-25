# Cuts the fighter icons out of the game's own screenshot of its character select screen (Windows' System.Drawing,
# nothing to install). Only the round inside of each grid tile is kept (other pixels of the screenshot are never
# written). A tile whose middle is mostly the green select background is rejected (screen not as expected).
#   powershell -NoProfile -File crop-portraits.ps1 <screenshot.png> <outDir> <tiles.json>
# tiles.json: [{ "id": "kilik", "x": 562, "y": 280 }, ...] in a 1280x720 frame; radius 24 in that frame.
param([string]$Src, [string]$OutDir, [string]$TilesJson)
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$tiles = Get-Content -Raw $TilesJson | ConvertFrom-Json
$img = [System.Drawing.Bitmap]::FromFile($Src)
try {
  $s = $img.Height / 720.0
  $ox = ($img.Width - $img.Height * 16.0 / 9.0) / 2.0          # 21:9 etc.: the 16:9 UI is centred
  $r = 24 * $s; $size = 160
  $saved = @(); $rejected = @()
  foreach ($t in $tiles) {
    $cx = $ox + $t.x * $s; $cy = $t.y * $s
    $rect = New-Object System.Drawing.RectangleF(($cx - $r), ($cy - $r), (2 * $r), (2 * $r))
    $out = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($out)
    $g.SmoothingMode = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'
    $g.Clear([System.Drawing.Color]::Transparent)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddEllipse(2, 2, $size - 4, $size - 4)                 # round mask: no frame, cursor badges or background
    $g.SetClip($path)
    $g.DrawImage($img, (New-Object System.Drawing.RectangleF(0, 0, $size, $size)), $rect, [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    # sanity: the middle of a portrait is not the select screen's green background
    $green = 0; $n = 0
    for ($y = 50; $y -lt 110; $y += 4) { for ($x = 50; $x -lt 110; $x += 4) {
      $c = $out.GetPixel($x, $y); $n++
      if ($c.G -gt $c.R + 40 -and $c.G -gt $c.B + 40) { $green++ } } }
    if ($green / $n -gt 0.5) { $rejected += $t.id; $out.Dispose(); continue }
    $out.Save((Join-Path $OutDir ($t.id + '_icon.png')), [System.Drawing.Imaging.ImageFormat]::Png)
    $out.Dispose(); $saved += $t.id
  }
  @{ saved = $saved; rejected = $rejected } | ConvertTo-Json -Compress
} finally { $img.Dispose() }
