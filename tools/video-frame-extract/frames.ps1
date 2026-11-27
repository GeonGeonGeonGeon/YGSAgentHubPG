# video-frame-extract: extract JPEG frames with WinRT MediaComposition (no ffmpeg). Called by run.js.
# Keep this file ASCII only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.
# Output lines (stdout, UTF-8): duration=<sec>, size=<w>x<h>, frame=<sec>|<path> per frame, done=<count>
param(
  [Parameter(Mandatory = $true)][string]$Video,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [double]$Start = 0,
  [double]$End = -1,
  [double]$Step = 1,
  [int]$Width = 960,
  [int]$MaxFrames = 1000
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$inv = [Globalization.CultureInfo]::InvariantCulture

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Editing.MediaComposition, Windows.Media.Editing, ContentType = WindowsRuntime]
$null = [Windows.Media.Editing.MediaClip, Windows.Media.Editing, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, [Type]$type) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  $task.GetAwaiter().GetResult()  # rethrows the inner WinRT error instead of AggregateException
}

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Video)) ([Windows.Storage.StorageFile])
$clip = Await ([Windows.Media.Editing.MediaClip]::CreateFromFileAsync($file)) ([Windows.Media.Editing.MediaClip])
$comp = New-Object Windows.Media.Editing.MediaComposition
# $comp.Clips.Add() fails in PowerShell (MethodNotFound on __ComObject) -> call through the interface
[System.Collections.Generic.ICollection[Windows.Media.Editing.MediaClip]].GetMethod('Add').Invoke($comp.Clips, @($clip)) | Out-Null

$dur = $clip.OriginalDuration.TotalSeconds
$props = $clip.GetVideoEncodingProperties()
$srcW = [int]$props.Width; $srcH = [int]$props.Height
Write-Output ('duration=' + $dur.ToString('0.000', $inv))
Write-Output ('size=' + $srcW + 'x' + $srcH)

if ($Width -le 0 -or $srcW -le 0) { $Width = $srcW }
if ($srcW -gt 0 -and $srcH -gt 0) { $height = [int]([Math]::Round($Width * $srcH / $srcW / 2) * 2) } else { $height = [int]($Width * 9 / 16) }
if ($End -lt 0 -or $End -gt $dur) { $End = $dur }

$times = New-Object System.Collections.Generic.List[double]
for ($i = 0; ; $i++) {
  $t = [Math]::Round($Start + $i * $Step, 3)
  if ($t -gt $End + 0.0005 -or $t -ge $dur) { break }
  if ($times.Count -ge $MaxFrames) { throw ('too many frames: more than ' + $MaxFrames + ' (narrow -Start/-End or raise -Step)') }
  $times.Add($t)
}

foreach ($t in $times) {
  $ts = [TimeSpan]::FromSeconds($t)
  $stream = Await ($comp.GetThumbnailAsync($ts, $Width, $height, [Windows.Media.Editing.VideoFramePrecision]::NearestFrame)) ([Windows.Graphics.Imaging.ImageStream])
  $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
  $name = Join-Path $OutDir ('f_' + $t.ToString('000.000', $inv) + '.jpg')
  $fs = [IO.File]::Create($name)
  try { $net.CopyTo($fs) } finally { $fs.Close(); $net.Close() }
  Write-Output ('frame=' + $t.ToString('0.000', $inv) + '|' + $name)
}
Write-Output ('done=' + $times.Count)
