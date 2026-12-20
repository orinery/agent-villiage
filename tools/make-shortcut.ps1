# 동물의 숲 컴퍼니: 아이콘(icon.ico)을 만들고 바탕화면에 바로가기를 놓는다.
# 다시 실행해도 괜찮다 (바로가기를 덮어씀).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$avatar = Join-Path $root 'public\assets\avatars\bear-avatar.png'
$ico = Join-Path $root 'icon.ico'

# ---- 아이콘: 곰 아바타를 동그랗게 잘라 진한 갈색 테두리를 두른다 ----
$src = [System.Drawing.Image]::FromFile($avatar)
$W = $src.Width; $H = $src.Height
# avatar.css 의 bear 값(zoom 120.6%, 중심 49.4% / 51.28%)과 같은 영역
$d = $W / 1.206
$cx = $W * 0.494; $cy = $H * 0.5128
$srcRect = New-Object System.Drawing.RectangleF ([single]($cx - $d / 2)), ([single]($cy - $d / 2)), ([single]$d), ([single]$d)

$sizes = @(256, 64, 48, 32, 16)
$images = @()
foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.InterpolationMode = 'HighQualityBicubic'
  $g.PixelOffsetMode = 'HighQuality'
  $g.Clear([System.Drawing.Color]::Transparent)
  $border = [Math]::Max(1.0, $s * 0.06)
  $inner = New-Object System.Drawing.RectangleF ([single]$border), ([single]$border), ([single]($s - 2 * $border)), ([single]($s - 2 * $border))
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddEllipse($inner)
  $g.SetClip($path)
  $g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 255, 242, 215))), $inner)
  $g.DrawImage($src, $inner, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.ResetClip()
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 74, 42, 20)), ([single]$border)
  $half = $border / 2
  $g.DrawEllipse($pen, [single]$half, [single]$half, [single]($s - $border), [single]($s - $border))
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $images += , $ms.ToArray()
  $bmp.Dispose()
}
$src.Dispose()

# ICO 파일 쓰기 (PNG 압축 항목)
$fs = [System.IO.File]::Create($ico)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $len = $images[$i].Length
  $b = if ($s -ge 256) { 0 } else { $s }
  $bw.Write([byte]$b); $bw.Write([byte]$b); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([UInt16]1); $bw.Write([UInt16]32)
  $bw.Write([UInt32]$len); $bw.Write([UInt32]$offset)
  $offset += $len
}
foreach ($img in $images) { $bw.Write($img) }
$bw.Close()

# ---- 바탕화면 바로가기 ----
$desktop = [Environment]::GetFolderPath('Desktop')
$old = Join-Path $desktop '숲속 사무실.lnk'
if (Test-Path $old) { Remove-Item $old }
$lnkPath = Join-Path $desktop '동물의 숲 컴퍼니.lnk'
$wsh = New-Object -ComObject WScript.Shell
$lnk = $wsh.CreateShortcut($lnkPath)
$lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$lnk.Arguments = '"' + (Join-Path $root 'launch.vbs') + '"'
$lnk.WorkingDirectory = $root
$lnk.IconLocation = "$ico,0"
$lnk.Description = '동물의 숲 컴퍼니 - 동물 직원들이 Claude로 일해요'
$lnk.Save()

Write-Output "icon: $ico"
Write-Output "shortcut: $lnkPath"
