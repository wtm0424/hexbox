param(
  [Parameter(Mandatory = $true)]
  [string]$LinesFile,
  [Parameter(Mandatory = $true)]
  [string]$OutputJsonPath,
  [int]$AllChat = 0,
  [int]$DelayMs = 0,
  [int]$LineIntervalMs = 550,
  [int]$FocusGame = 1,
  [int]$DryRun = 0
)

$ErrorActionPreference = 'Stop'

function Write-ResultJson([bool]$ok, [int]$sentCount, [bool]$focusedGame, [int]$inputSize, [string]$errorMsg) {
  $obj = [ordered]@{
    ok          = $ok
    sentCount   = $sentCount
    focusedGame = $focusedGame
    inputSize   = $inputSize
    error       = $errorMsg
  }
  $json = $obj | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($OutputJsonPath, $json, [System.Text.UTF8Encoding]::new($false))
}

try {
  Add-Type -AssemblyName System.Windows.Forms

  $csCode = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class HexPilotChatInput
{
    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint KEYEVENTF_SCANCODE = 0x0008;

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public InputUnion u;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HARDWAREINPUT
    {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    public static int GetInputStructSize()
    {
        return Marshal.SizeOf(typeof(INPUT));
    }

    public static bool FocusLeagueGameWindow()
    {
        IntPtr hwnd = FindWindow("RiotWindowClass", null);
        if (hwnd == IntPtr.Zero)
        {
            hwnd = FindWindow(null, "League of Legends (TM) Client");
        }
        if (hwnd == IntPtr.Zero)
        {
            return false;
        }
        ShowWindow(hwnd, 9);
        return SetForegroundWindow(hwnd);
    }

    private static void SendScan(ushort scan, bool keyUp, bool extended)
    {
        INPUT[] inputs = new INPUT[1];
        inputs[0].type = INPUT_KEYBOARD;
        inputs[0].u.ki.wVk = 0;
        inputs[0].u.ki.wScan = scan;
        inputs[0].u.ki.dwFlags = KEYEVENTF_SCANCODE
            | (keyUp ? KEYEVENTF_KEYUP : 0)
            | (extended ? KEYEVENTF_EXTENDEDKEY : 0);
        inputs[0].u.ki.time = 0;
        inputs[0].u.ki.dwExtraInfo = IntPtr.Zero;
        SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void ReleaseModifiers()
    {
        SendScan(0x38, true, false); // LAlt
        SendScan(0x38, true, true);  // RAlt
        SendScan(0x1D, true, false); // LCtrl
        SendScan(0x2A, true, false); // LShift
    }

    public static void TapScan(ushort scan)
    {
        SendScan(scan, false, false);
        Thread.Sleep(35);
        SendScan(scan, true, false);
    }

    public static void SendChord(ushort modScan, ushort keyScan)
    {
        SendScan(modScan, false, false);
        Thread.Sleep(25);
        TapScan(keyScan);
        Thread.Sleep(25);
        SendScan(modScan, true, false);
    }
}
'@

  if (-not ([System.Management.Automation.PSTypeName]'HexPilotChatInput').Type) {
    Add-Type -TypeDefinition $csCode -Language CSharp
  }

  $structSize = [HexPilotChatInput]::GetInputStructSize()

  if (-not (Test-Path -LiteralPath $LinesFile)) {
    Write-ResultJson $false 0 $false $structSize 'Lines file not found'
    exit 0
  }

  $rawLines = [System.IO.File]::ReadAllLines($LinesFile, [System.Text.Encoding]::UTF8)
  $lines = @()
  foreach ($ln in $rawLines) {
    $t = $ln.Trim()
    if ($t.Length -gt 0) {
      $lines += $t
    }
  }
  if ($lines.Count -gt 6) {
    $lines = $lines[0..5]
  }

  if ($DryRun -eq 1) {
    Write-ResultJson $true $lines.Count $false $structSize ''
    exit 0
  }

  if ($lines.Count -eq 0) {
    Write-ResultJson $false 0 $false $structSize 'No non-empty lines to send'
    exit 0
  }

  if ($DelayMs -gt 0) {
    Start-Sleep -Milliseconds $DelayMs
  }

  $focused = $false
  if ($FocusGame -eq 1) {
    $focused = [HexPilotChatInput]::FocusLeagueGameWindow()
    if ($focused) {
      Start-Sleep -Milliseconds 140
    }
  }

  $prevClip = $null
  $hadClipText = $false
  try {
    if ([System.Windows.Forms.Clipboard]::ContainsText()) {
      $prevClip = [System.Windows.Forms.Clipboard]::GetText()
      $hadClipText = $true
    }
  } catch {
    $hadClipText = $false
  }

  [HexPilotChatInput]::ReleaseModifiers()
  Start-Sleep -Milliseconds 80

  $sent = 0
  try {
    for ($i = 0; $i -lt $lines.Count; $i++) {
      $line = $lines[$i]
      [System.Windows.Forms.Clipboard]::SetText($line)
      Start-Sleep -Milliseconds 60

      if ($AllChat -eq 1) {
        [HexPilotChatInput]::SendChord(0x2A, 0x1C) # Shift + Enter
      } else {
        [HexPilotChatInput]::TapScan(0x1C) # Enter
      }
      Start-Sleep -Milliseconds 120

      [HexPilotChatInput]::SendChord(0x1D, 0x2F) # Ctrl + V
      Start-Sleep -Milliseconds 90

      [HexPilotChatInput]::TapScan(0x1C) # Enter
      $sent++

      if ($i -lt ($lines.Count - 1)) {
        Start-Sleep -Milliseconds ([Math]::Max(320, $LineIntervalMs))
      }
    }
  } finally {
    if ($hadClipText -and $null -ne $prevClip) {
      try {
        Start-Sleep -Milliseconds 60
        [System.Windows.Forms.Clipboard]::SetText($prevClip)
      } catch {
        # ignore clipboard restore errors
      }
    }
  }

  Write-ResultJson $true $sent $focused $structSize ''
} catch {
  $msg = $_.Exception.Message
  Write-ResultJson $false 0 $false 0 $msg
}
