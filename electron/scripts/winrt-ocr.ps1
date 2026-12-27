param(
  [Parameter(Mandatory = $true)]
  [string]$ImagePathsPipe,
  [Parameter(Mandatory = $true)]
  [string]$OutputJsonPath,
  [string]$LanguageTag = "zh-Hans-CN"
)

$ErrorActionPreference = "Stop"

function Write-ResultJson($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 5
  [System.IO.File]::WriteAllText($OutputJsonPath, $json, [System.Text.UTF8Encoding]::new($false))
}

try {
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

  $engine = $null
  $lang = [Windows.Globalization.Language]::new($LanguageTag)
  if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
  }
  if ($null -eq $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  }

  if ($null -eq $engine) {
    Write-ResultJson @{
      ok = $false
      error = "Windows 离线 OCR 引擎不可用，请在系统「设置 → 时间和语言 → 语言」中确认已安装中文(简体)语言包。"
    }
    exit 0
  }

  $imageList = $ImagePathsPipe -split '\|' | Where-Object { $_ -and $_.Trim().Length -gt 0 }
  $results = @()

  foreach ($imgPath in $imageList) {
    $upscaledPath = [System.IO.Path]::Combine(
      [System.IO.Path]::GetTempPath(),
      "hexpilot_ocr_" + [System.Guid]::NewGuid().ToString("N") + ".png"
    )
    try {
      $srcBmp = [System.Drawing.Bitmap]::new($imgPath)
      $scale = 2.5
      $newW = [Math]::Max(96, [int][Math]::Round($srcBmp.Width * $scale))
      $newH = [Math]::Max(48, [int][Math]::Round($srcBmp.Height * $scale))
      $dstBmp = [System.Drawing.Bitmap]::new($newW, $newH)
      $g = [System.Drawing.Graphics]::FromImage($dstBmp)
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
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
        $text = ($ocrResult.Text -replace '\s+', ' ').Trim()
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

  Write-ResultJson @{
    ok = $true
    language = $engine.RecognizerLanguage.LanguageTag
    texts = $results
  }
} catch {
  Write-ResultJson @{
    ok = $false
    error = $_.Exception.Message
  }
}
