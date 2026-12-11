# video-contact-sheet: build one grid JPEG from extracted frames with System.Drawing. Called by run.js.
# Keep this file ASCII only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
# -List: UTF-8 text file, one "<sec>|<jpg path>" line per frame in time order.
# Each cell = crop rect of the frame scaled to CellWidth x CellHeight, time label at top-left.
param(
  [Parameter(Mandatory = $true)][string]$List,
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$Cols = 4,
  [int]$CellWidth = 480,
  [int]$CellHeight = 270,
  [int]$CropX = 0,
  [int]$CropY = 0,
  [int]$CropW = 0,
  [int]$CropH = 0,
  [int]$Quality = 85
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$inv = [Globalization.CultureInfo]::InvariantCulture

$items = @([IO.File]::ReadAllLines($List, [Text.Encoding]::UTF8) | Where-Object { $_ -ne '' } | ForEach-Object {
  $p = $_.Split([char]'|', 2); [pscustomobject]@{ T = [double]::Parse($p[0], $inv); File = $p[1] }
})
$n = $items.Count
if ($n -eq 0) { throw 'no frames' }
$gap = 2
$rows = [int][Math]::Ceiling($n / $Cols)
$sheetW = $Cols * $CellWidth + ($Cols + 1) * $gap
$sheetH = $rows * $CellHeight + ($rows + 1) * $gap

$sheet = New-Object System.Drawing.Bitmap $sheetW, $sheetH
$g = [System.Drawing.Graphics]::FromImage($sheet)
$g.Clear([System.Drawing.Color]::FromArgb(40, 40, 40))
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$fontPx = [Math]::Max(10, [int]($CellWidth / 16))
$font = New-Object System.Drawing.Font 'Consolas', $fontPx, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
$labelBg = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(200, 0, 0, 0))
$labelFg = [System.Drawing.Brushes]::White

for ($i = 0; $i -lt $n; $i++) {
  $it = $items[$i]
  $x = $gap + ($i % $Cols) * ($CellWidth + $gap)
  $y = $gap + [Math]::Floor($i / $Cols) * ($CellHeight + $gap)
  $img = [System.Drawing.Image]::FromFile($it.File)
  try {
    # frames.ps1 rounds the height to even, so clamp the crop to the actual frame size
    $cw = if ($CropW -gt 0) { $CropW } else { $img.Width }
    $ch = if ($CropH -gt 0) { $CropH } else { $img.Height }
    $sx = [Math]::Min($CropX, $img.Width - 1); $sy = [Math]::Min($CropY, $img.Height - 1)
    $cw = [Math]::Min($cw, $img.Width - $sx); $ch = [Math]::Min($ch, $img.Height - $sy)
    $src = New-Object System.Drawing.Rectangle $sx, $sy, $cw, $ch
    $dst = New-Object System.Drawing.Rectangle $x, $y, $CellWidth, $CellHeight
    $g.DrawImage($img, $dst, $src, [System.Drawing.GraphicsUnit]::Pixel)
  } finally { $img.Dispose() }
  $label = $it.T.ToString('0.000', $inv) + 's'
  $sz = $g.MeasureString($label, $font)
  $g.FillRectangle($labelBg, [single]$x, [single]$y, [single]($sz.Width + 4), [single]($sz.Height + 2))
  $g.DrawString($label, $font, $labelFg, [single]($x + 2), [single]($y + 1))
}
$g.Dispose()

$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters 1
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$Quality)
$sheet.Save($Out, $codec, $ep)
$sheet.Dispose()
Write-Output ('sheet=' + $sheetW + 'x' + $sheetH + '|' + $rows)
