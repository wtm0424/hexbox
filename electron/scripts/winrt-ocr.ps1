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
  $null = [Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.IsGenericMethodDefinition -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

  function Await-WinRT($WinRtTask, $ResultType) {
    $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
  }

  $engine = $null
  try {
    $lang = [Windows.Globalization.Language]::new($LanguageTag)
    if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    }
  } catch {
    $engine = $null
  }

  if ($null -eq $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  }

  if ($null -eq $engine) {
    Write-ResultJson @{
      ok = $false
      errorCode = "OCR_ENGINE_UNAVAILABLE"
      error = "Windows WinRT OcrEngine unavailable"
    }
    exit 0
  }

  $imageList = @($ImagePathsPipe -split '\|' | Where-Object { $_ -and $_.Trim().Length -gt 0 })
  $results = New-Object System.Collections.ArrayList

  foreach ($imgPath in $imageList) {
    $upscaledPath = [System.IO.Path]::Combine(
      [System.IO.Path]::GetTempPath(),
      ("hexpilot_ocr_" + [System.Guid]::NewGuid().ToString("N") + ".png")
    )
    $srcBmp = $null
    $dstBmp = $null
    $g = $null
    $stream = $null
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
      $dstBmp.Save($upscaledPath, [System.Drawing.Imaging.ImageFormat]::Png)

      $file = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($upscaledPath)) ([Windows.Storage.StorageFile])
      $stream = Await-WinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
      $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $softwareBitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $ocrResult = Await-WinRT ($engine.RecognizeAsync($softwareBitmap)) ([Windows.Media.Ocr.OcrResult])

      $text = ""
      if ($null -ne $ocrResult -and $null -ne $ocrResult.Text) {
        $text = ($ocrResult.Text -replace '\s+', ' ').Trim()
      }
      [void]$results.Add($text)
    } catch {
      [void]$results.Add("")
    } finally {
      if ($null -ne $stream) { $stream.Dispose() }
      if ($null -ne $g) { $g.Dispose() }
      if ($null -ne $srcBmp) { $srcBmp.Dispose() }
      if ($null -ne $dstBmp) { $dstBmp.Dispose() }
      if (Test-Path $upscaledPath) {
        Remove-Item -Force $upscaledPath -ErrorAction SilentlyContinue
      }
    }
  }

  Write-ResultJson @{
    ok = $true
    language = $engine.RecognizerLanguage.LanguageTag
    texts = @($results.ToArray())
  }
} catch {
  Write-ResultJson @{
    ok = $false
    errorCode = "OCR_RUNTIME_ERROR"
    error = $_.Exception.Message
  }
}
