# Test helper for video-contact-sheet: render a 2 s QVGA (320x240) mp4 with WinRT MediaComposition.
# 0-1 s: left half green / right half red image, 1-2 s: solid blue. Keep ASCII only (PowerShell 5.1 reads BOM-less as ANSI).
param([Parameter(Mandatory = $true)][string]$OutFile)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFolder, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Editing.MediaComposition, Windows.Media.Editing, ContentType = WindowsRuntime]
$null = [Windows.Media.Editing.MediaClip, Windows.Media.Editing, ContentType = WindowsRuntime]
$null = [Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType = WindowsRuntime]
$null = [Windows.UI.Colors, Windows.UI, ContentType = WindowsRuntime]

$methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$asOp = ($methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asOpProgress = ($methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperationWithProgress`2' })[0]
function Await($op, [Type]$type) {
  $task = $asOp.MakeGenericMethod($type).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result
}
function AwaitProgress($op, [Type]$type, [Type]$progress) {
  $task = $asOpProgress.MakeGenericMethod($type, $progress).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result
}

$dir = [IO.Path]::GetDirectoryName($OutFile)
$png = Join-Path $dir 'half.png'
$bmp = New-Object System.Drawing.Bitmap 320, 240
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.FillRectangle([System.Drawing.Brushes]::Lime, 0, 0, 160, 240)
$g.FillRectangle([System.Drawing.Brushes]::Red, 160, 0, 160, 240)
$g.Dispose(); $bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()

$folder = Await ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($dir)) ([Windows.Storage.StorageFolder])
$file = Await ($folder.CreateFileAsync([IO.Path]::GetFileName($OutFile), [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
$pngFile = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($png)) ([Windows.Storage.StorageFile])
$imgClip = Await ([Windows.Media.Editing.MediaClip]::CreateFromImageFileAsync($pngFile, [TimeSpan]::FromSeconds(1))) ([Windows.Media.Editing.MediaClip])

$comp = New-Object Windows.Media.Editing.MediaComposition
$add = [System.Collections.Generic.ICollection[Windows.Media.Editing.MediaClip]].GetMethod('Add')
$add.Invoke($comp.Clips, @($imgClip)) | Out-Null
$add.Invoke($comp.Clips, @([Windows.Media.Editing.MediaClip]::CreateFromColor([Windows.UI.Colors]::Blue, [TimeSpan]::FromSeconds(1)))) | Out-Null

$profile = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateMp4([Windows.Media.MediaProperties.VideoEncodingQuality]::Qvga)
$profile.Audio = $null
$result = AwaitProgress ($comp.RenderToFileAsync($file, [Windows.Media.Editing.MediaTrimmingPreference]::Precise, $profile)) ([Windows.Media.Transcoding.TranscodeFailureReason]) ([double])
Write-Output ('render=' + $result)
