<#
.SYNOPSIS
  Ekspor slide PPTX ke PNG lewat PowerPoint (COM) untuk pemeriksaan visual
  laporan v2 (theme §16.3). Khusus Windows + PowerPoint terpasang; BUKAN untuk CI.

.EXAMPLE
  node scripts/report/smoke-render.cjs --fixture tests/fixtures/report/model-online.json --out $env:TEMP\online.pptx
  powershell -ExecutionPolicy Bypass -File scripts/report/render-png.ps1 $env:TEMP\online.pptx $env:TEMP\online-png

.NOTES
  - Berkas dibuka read-only tanpa jendela. Bila PowerPoint meminta "repair",
    pembukaan gagal dan skrip berhenti dengan kode 1 (berarti PPTX rusak).
  - Bandingkan hasilnya dengan render templat (s1, s2, s4, s8, s11, s26, s39) di
    folder lokal yang di-ignore; render templat TIDAK boleh di-commit.
#>
param(
  [Parameter(Mandatory = $true)][string]$Pptx,
  [string]$OutDir = '',
  [int]$Width = 1000,
  [int]$Height = 692,
  [string]$Slides = ''
)

$ErrorActionPreference = 'Stop'
$full = (Resolve-Path -LiteralPath $Pptx).Path
if (-not $OutDir) { $OutDir = Join-Path ([System.IO.Path]::GetDirectoryName($full)) (([System.IO.Path]::GetFileNameWithoutExtension($full)) + '-png') }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path

$only = @()
if ($Slides) { $only = $Slides.Split(',') | ForEach-Object { [int]$_.Trim() } }

$app = $null
$pres = $null
try {
  $app = New-Object -ComObject PowerPoint.Application
  # Open(FileName, ReadOnly, Untitled, WithWindow)
  $pres = $app.Presentations.Open($full, -1, 0, 0)
  $n = $pres.Slides.Count
  $written = @()
  for ($i = 1; $i -le $n; $i++) {
    if ($only.Count -gt 0 -and -not ($only -contains $i)) { continue }
    $png = Join-Path $OutDir ('s{0:D2}.png' -f $i)
    $pres.Slides.Item($i).Export($png, 'PNG', $Width, $Height)
    $written += $png
  }
  Write-Output (ConvertTo-Json -Compress @{ ok = $true; slides = $n; out = $OutDir; files = $written.Count })
} catch {
  Write-Output (ConvertTo-Json -Compress @{ ok = $false; error = $_.Exception.Message })
  exit 1
} finally {
  if ($pres) { $pres.Close() }
  if ($app) { $app.Quit() }
  if ($pres) { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) }
  if ($app) { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
