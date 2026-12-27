param(
  [Parameter(Mandatory = $true)]
  [string[]]$ImagePaths,
  [string]$LanguageTag = "zh-Hans-CN"
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing

$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and
  $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($WinRtTask, $ResultType) {
  $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

$lang = [Windows.Globalization.Language]::new($LanguageTag)
if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
} else {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}

if ($null -eq $engine) {
  Write-Output (@{ ok = $false; error = "Windows OCR 引擎不可用，请在 Windows 设置中安装简体中文语言包。" } | ConvertTo-Json -Compress)
  exit 0
}

$results = @()

foreach ($imgPath in $ImagePaths) {
  $upscaledPath = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "hexpilot_ocr_" + [System.Guid]::NewGuid().ToString("N") + ".png")
  try {
    # Upscale 2x with crisp interpolation so small Chinese game UI titles read cleanly
    $srcBmp = [System.Drawing.Bitmap]::new($imgPath)
    $newW = [Math]::Max(64, $srcBmp.Width * 2)
    $newH = [Math]::Max(32, $srcBmp.Height * 2)
    $dstBmp = [System.Drawing.Bitmap]::new($newW, $newH)
    $g = [System.Drawing.Graphics]::FromImage($dstBmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($srcBmp, 0, 0, $newW, $newH)
    $g.Dispose()
    $srcBmp.Dispose()
    $dstBmp.Save($upscaledPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $dstBmp.Dispose()

    $file = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($upscaledPath)) ([Windows.Storage.StorageFile])
    $stream = Await-WinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $softwareBitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $ocrResult = Await-WinRT ($engine.RecognizeAsync($softwareBitmap)) ([Windows.Media.Ocr.OcrResult])
    $stream.Dispose()

    $text = ""
    if ($null -ne $ocrResult -and $null -ne $ocrResult.Text) {
      $text = ($ocrResult.Text -replace '\s+', '').Trim()
    }
    $results += $text
  } catch {
    $results += ""
  } finally {
    if (Test-Path $upscaledPath) {
      Remove-Item -Force $upscaledPath -ErrorAction SilentlyContinue
    }
  }
}

$payload = @{
  ok = $true
  language = $engine.RecognizerLanguage.LanguageTag
  texts = $results
}
Write-Output ($payload | ConvertTo-Json -Compress)
