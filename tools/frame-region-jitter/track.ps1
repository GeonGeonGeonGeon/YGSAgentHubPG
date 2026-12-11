# frame-region-jitter 보조: 프레임 목록의 각 영역을 첫 프레임 기준으로 SSD 탐색(+포물선 서브픽셀)해 이동량 출력, 영역 확대 타일 PNG 저장
# 입력 -Spec: 첫 줄 "search scale cols", 다음 줄부터 "region 이름 x y w h 타일경로", 그 다음 "frame 경로|라벨"
# 출력: size=WxH, 프레임마다 "m 프레임번호 영역번호 dx dy mse edge", 끝에 tile=경로, done
# 종료 0 성공·1 이미지 처리 실패·3 영역이 이미지 밖(크기가 다른 프레임 포함)
param([Parameter(Mandatory = $true)][string]$Spec)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class FrjTrack {
  public static byte[] Gray(Bitmap b) {
    int w = b.Width, h = b.Height;
    var d = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
    var raw = new byte[d.Stride * h]; Marshal.Copy(d.Scan0, raw, 0, raw.Length); b.UnlockBits(d);
    var g = new byte[w * h];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { int i = y * d.Stride + x * 3; g[y * w + x] = (byte)((raw[i + 2] * 30 + raw[i + 1] * 59 + raw[i] * 11) / 100); }
    return g;
  }
  static double Ssd(byte[] a, byte[] b, int w, int rx, int ry, int rw, int rh, int dx, int dy) {
    double s = 0;
    for (int y = ry; y < ry + rh; y++) { int ra = y * w, rb = (y + dy) * w + dx; for (int x = rx; x < rx + rw; x++) { double t = a[ra + x] - b[rb + x]; s += t * t; } }
    return s;
  }
  static double Sub(double m, double c, double p) { double den = m - 2 * c + p; return den > 1e-9 ? 0.5 * (m - p) / den : 0; }
  // 첫 프레임 a 의 영역이 b 에서 (dx,dy) 만큼 옮겨간 위치. 반환 dx, dy, 픽셀당 SSD, 탐색 끝 도달(1/0)
  public static double[] Track(byte[] a, byte[] b, int w, int rx, int ry, int rw, int rh, int r) {
    double best = double.MaxValue; int bx = 0, by = 0;
    for (int dy = -r; dy <= r; dy++) for (int dx = -r; dx <= r; dx++) { double s = Ssd(a, b, w, rx, ry, rw, rh, dx, dy); if (s < best) { best = s; bx = dx; by = dy; } }
    // 3x3 SSD 에 2차 곡면을 맞춰 최소점(대각 무늬도 x·y 가 섞이지 않게), 곡면이 안 맞으면 축별 포물선
    var q = new double[3, 3];
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) q[i + 1, j + 1] = (i == 0 && j == 0) ? best : Ssd(a, b, w, rx, ry, rw, rh, bx + i, by + j);
    double gx = (q[2, 1] - q[0, 1]) / 2, gy = (q[1, 2] - q[1, 0]) / 2;
    double hxx = q[2, 1] - 2 * best + q[0, 1], hyy = q[1, 2] - 2 * best + q[1, 0], hxy = (q[2, 2] - q[2, 0] - q[0, 2] + q[0, 0]) / 4;
    double det = hxx * hyy - hxy * hxy, ox = 0, oy = 0;
    if (hxx > 1e-9 && det > 1e-9) { ox = -(hyy * gx - hxy * gy) / det; oy = -(hxx * gy - hxy * gx) / det; }
    if (!(Math.Abs(ox) <= 1 && Math.Abs(oy) <= 1) || det <= 1e-9) { ox = Sub(q[0, 1], best, q[2, 1]); oy = Sub(q[1, 0], best, q[1, 2]); }
    double fx = bx + ox, fy = by + oy;
    return new double[] { fx, fy, best / (rw * rh), (Math.Abs(bx) == r || Math.Abs(by) == r) ? 1 : 0 };
  }
}
"@

$lines = [IO.File]::ReadAllLines($Spec, [Text.Encoding]::UTF8)
$head = $lines[0].Split(' ')
$search = [int]$head[0]; $scale = [int]$head[1]; $cols = [int]$head[2]
$regions = @(); $frames = @()
foreach ($l in $lines[1..($lines.Count - 1)]) {
  if ($l.StartsWith('region ')) { $p = $l.Substring(7).Split(' ', 6); $regions += , @($p[0], [int]$p[1], [int]$p[2], [int]$p[3], [int]$p[4], $p[5]) }
  elseif ($l.StartsWith('frame ')) { $p = $l.Substring(6).Split('|', 2); $frames += , @($p[0], $p[1]) }
}
$inv = [Globalization.CultureInfo]::InvariantCulture
$rows = [math]::Ceiling($frames.Count / $cols)
$tiles = @(); $gfx = @()
$font = New-Object System.Drawing.Font 'Arial', 9
$ref = $null; $W = 0; $H = 0
try {
  for ($i = 0; $i -lt $frames.Count; $i++) {
    $bmp = New-Object System.Drawing.Bitmap $frames[$i][0]
    try {
      if ($i -eq 0) {
        $W = $bmp.Width; $H = $bmp.Height
        Write-Output "size=${W}x${H}"
        foreach ($rg in $regions) {
          $m = $search + 1
          if ($rg[1] - $m -lt 0 -or $rg[2] - $m -lt 0 -or $rg[1] + $rg[3] + $m -gt $W -or $rg[2] + $rg[4] + $m -gt $H) {
            [Console]::Error.WriteLine("영역 $($rg[0]) ($($rg[1]),$($rg[2]),$($rg[3]),$($rg[4])) + 탐색 여유 ${m}px 가 이미지 ${W}x${H} 밖으로 나감")
            exit 3
          }
          $t = New-Object System.Drawing.Bitmap ($rg[3] * $scale * $cols), ($rg[4] * $scale * $rows)
          $g = [System.Drawing.Graphics]::FromImage($t)
          $g.InterpolationMode = 'NearestNeighbor'; $g.PixelOffsetMode = 'Half'; $g.Clear([System.Drawing.Color]::Black)
          $tiles += , $t; $gfx += , $g
        }
      } elseif ($bmp.Width -ne $W -or $bmp.Height -ne $H) {
        [Console]::Error.WriteLine("프레임 크기가 다름: $($frames[$i][0]) $($bmp.Width)x$($bmp.Height) (첫 프레임 ${W}x${H})")
        exit 3
      }
      $gray = [FrjTrack]::Gray($bmp)
      if ($i -eq 0) { $ref = $gray }
      for ($k = 0; $k -lt $regions.Count; $k++) {
        $rg = $regions[$k]
        $v = [FrjTrack]::Track($ref, $gray, $W, $rg[1], $rg[2], $rg[3], $rg[4], $search)
        Write-Output ("m {0} {1} {2} {3} {4} {5}" -f $i, $k, $v[0].ToString('0.000', $inv), $v[1].ToString('0.000', $inv), $v[2].ToString('0.0', $inv), [int]$v[3])
        $tw = $rg[3] * $scale; $th = $rg[4] * $scale
        $dst = New-Object System.Drawing.Rectangle (($i % $cols) * $tw), ([math]::Floor($i / $cols) * $th), $tw, $th
        $src = New-Object System.Drawing.Rectangle $rg[1], $rg[2], $rg[3], $rg[4]
        $g = $gfx[$k]
        $g.DrawImage($bmp, $dst, $src, [System.Drawing.GraphicsUnit]::Pixel)
        $g.DrawLine([System.Drawing.Pens]::Lime, $dst.X + $tw / 2, $dst.Y, $dst.X + $tw / 2, $dst.Y + $th - 1)
        $g.DrawLine([System.Drawing.Pens]::Lime, $dst.X, $dst.Y + $th / 2, $dst.X + $tw - 1, $dst.Y + $th / 2)
        $g.DrawRectangle([System.Drawing.Pens]::DimGray, $dst.X, $dst.Y, $tw - 1, $th - 1)
        $g.DrawString($frames[$i][1], $font, [System.Drawing.Brushes]::Black, $dst.X + 3, $dst.Y + 3)
        $g.DrawString($frames[$i][1], $font, [System.Drawing.Brushes]::Yellow, $dst.X + 2, $dst.Y + 2)
      }
    } finally { $bmp.Dispose() }
  }
  for ($k = 0; $k -lt $regions.Count; $k++) {
    $gfx[$k].Dispose()
    $tiles[$k].Save($regions[$k][5], [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Output "tile=$($regions[$k][5])"
  }
  Write-Output 'done'
} catch {
  [Console]::Error.WriteLine("이미지 처리 실패: $($_.Exception.Message)")
  exit 1
} finally {
  foreach ($t in $tiles) { $t.Dispose() }
}
