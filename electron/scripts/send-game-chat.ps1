param(
  [Parameter(Mandatory = $true)]
  [string]$LinesFile,
  [Parameter(Mandatory = $true)]
  [string]$OutputJsonPath,
  [int]$AllChat = 0,
  [int]$DelayMs = 0,
  [int]$LineIntervalMs = 480,
  [int]$FocusGame = 1,
  [int]$DryRun = 0
)

$ErrorActionPreference = 'Stop'

function Write-ResultJson(
  [bool]$ok,
  [int]$sentCount,
  [bool]$focusedGame,
  [int]$inputSize,
  [string]$errorCode,
  [string]$errorMsg
) {
  $obj = [ordered]@{
    ok          = $ok
    sentCount   = $sentCount
    focusedGame = $focusedGame
    inputSize   = $inputSize
    errorCode   = $errorCode
    error       = $errorMsg
  }
  $json = $obj | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($OutputJsonPath, $json, [System.Text.UTF8Encoding]::new($false))
}

try {
  $csCode = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class HexPilotUnicodeChat
{
    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint KEYEVENTF_UNICODE = 0x0004;
    private const ushort VK_RETURN = 0x0D;
    private const int SW_RESTORE = 9;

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

    [DllImport("user32.dll")]
    private static extern uint MapVirtualKey(uint uCode, uint uMapType);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("user32.dll")]
    private static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    public static int GetInputStructSize()
    {
        return Marshal.SizeOf(typeof(INPUT));
    }

    public static IntPtr FindLeagueGameWindow()
    {
        IntPtr hwnd = FindWindow("RiotWindowClass", null);
        if (hwnd == IntPtr.Zero)
        {
            hwnd = FindWindow(null, "League of Legends (TM) Client");
        }
        return hwnd;
    }

    public static bool IsWindowForeground(IntPtr hwnd)
    {
        return hwnd != IntPtr.Zero && GetForegroundWindow() == hwnd;
    }

    public static bool FocusLeagueGameWindow(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero)
        {
            return false;
        }
        if (GetForegroundWindow() == hwnd)
        {
            return true;
        }

        if (IsIconic(hwnd))
        {
            ShowWindow(hwnd, SW_RESTORE);
        }

        IntPtr fgHwnd = GetForegroundWindow();
        uint dummy;
        uint fgThread = fgHwnd != IntPtr.Zero ? GetWindowThreadProcessId(fgHwnd, out dummy) : 0;
        uint targetThread = GetWindowThreadProcessId(hwnd, out dummy);
        uint curThread = GetCurrentThreadId();

        bool attachedFg = false;
        bool attachedTarget = false;
        try
        {
            if (fgThread != 0 && fgThread != curThread)
            {
                attachedFg = AttachThreadInput(curThread, fgThread, true);
            }
            if (targetThread != 0 && targetThread != curThread)
            {
                attachedTarget = AttachThreadInput(curThread, targetThread, true);
            }
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            if (GetForegroundWindow() != hwnd)
            {
                SwitchToThisWindow(hwnd, true);
            }
        }
        finally
        {
            if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
            if (attachedFg) AttachThreadInput(curThread, fgThread, false);
        }

        for (int i = 0; i < 15; i++)
        {
            if (GetForegroundWindow() == hwnd)
            {
                return true;
            }
            Thread.Sleep(30);
        }
        return GetForegroundWindow() == hwnd;
    }

    private static bool SendVk(ushort vk, bool keyUp, out string err)
    {
        err = "";
        INPUT[] inputs = new INPUT[1];
        inputs[0].type = INPUT_KEYBOARD;
        inputs[0].u.ki.wVk = vk;
        inputs[0].u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
        inputs[0].u.ki.dwFlags = keyUp ? KEYEVENTF_KEYUP : 0;
        inputs[0].u.ki.time = 0;
        inputs[0].u.ki.dwExtraInfo = IntPtr.Zero;

        uint actual = SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (actual != 1)
        {
            int winErr = Marshal.GetLastWin32Error();
            err = "SendInput VK failed (" + actual + "/1, win32=" + winErr + ")";
            return false;
        }
        return true;
    }

    public static void ReleaseHeldModifiers()
    {
        ushort[] mods = new ushort[] { 0xA4, 0xA5, 0xA2, 0xA3, 0xA0, 0xA1 };
        foreach (ushort vk in mods)
        {
            if ((GetAsyncKeyState((int)vk) & 0x8000) != 0)
            {
                string ignored;
                SendVk(vk, true, out ignored);
            }
        }
    }

    public static bool TapEnter(out string err)
    {
        if (!SendVk(VK_RETURN, false, out err)) return false;
        Thread.Sleep(55);
        if (!SendVk(VK_RETURN, true, out err)) return false;
        return true;
    }

    public static bool SendUnicodeText(string text, out string err)
    {
        err = "";
        if (string.IsNullOrEmpty(text))
        {
            return true;
        }

        const int chunkSize = 40;
        int cbSize = Marshal.SizeOf(typeof(INPUT));
        for (int offset = 0; offset < text.Length; offset += chunkSize)
        {
            int len = Math.Min(chunkSize, text.Length - offset);
            INPUT[] inputs = new INPUT[len * 2];
            for (int i = 0; i < len; i++)
            {
                ushort ch = (ushort)text[offset + i];
                int idx = i * 2;
                inputs[idx].type = INPUT_KEYBOARD;
                inputs[idx].u.ki.wVk = 0;
                inputs[idx].u.ki.wScan = ch;
                inputs[idx].u.ki.dwFlags = KEYEVENTF_UNICODE;
                inputs[idx].u.ki.time = 0;
                inputs[idx].u.ki.dwExtraInfo = IntPtr.Zero;

                inputs[idx + 1].type = INPUT_KEYBOARD;
                inputs[idx + 1].u.ki.wVk = 0;
                inputs[idx + 1].u.ki.wScan = ch;
                inputs[idx + 1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
                inputs[idx + 1].u.ki.time = 0;
                inputs[idx + 1].u.ki.dwExtraInfo = IntPtr.Zero;
            }

            uint expected = (uint)inputs.Length;
            uint actual = SendInput(expected, inputs, cbSize);
            if (actual != expected)
            {
                int winErr = Marshal.GetLastWin32Error();
                err = "SendInput Unicode blocked (" + actual + "/" + expected + ", win32=" + winErr + ")";
                return false;
            }

            if (offset + len < text.Length)
            {
                Thread.Sleep(10);
            }
        }
        return true;
    }
}
'@

  if (-not ([System.Management.Automation.PSTypeName]'HexPilotUnicodeChat').Type) {
    Add-Type -TypeDefinition $csCode -Language CSharp
  }

  $structSize = [HexPilotUnicodeChat]::GetInputStructSize()

  if (-not (Test-Path -LiteralPath $LinesFile)) {
    Write-ResultJson $false 0 $false $structSize 'LINES_FILE_MISSING' 'Lines file not found'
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
  if ($lines.Count -gt 4) {
    $lines = $lines[0..3]
  }

  if ($DryRun -eq 1) {
    Write-ResultJson $true $lines.Count $false $structSize '' ''
    exit 0
  }

  if ($lines.Count -eq 0) {
    Write-ResultJson $false 0 $false $structSize 'EMPTY_LINES' 'No non-empty lines to send'
    exit 0
  }

  if ($DelayMs -gt 0) {
    Start-Sleep -Milliseconds $DelayMs
  }

  $hwnd = [HexPilotUnicodeChat]::FindLeagueGameWindow()
  if ($hwnd -eq [IntPtr]::Zero) {
    Write-ResultJson $false 0 $false $structSize 'GAME_WINDOW_NOT_FOUND' 'League of Legends game window not found'
    exit 0
  }

  $focused = $false
  if ($FocusGame -eq 1) {
    $focused = [HexPilotUnicodeChat]::FocusLeagueGameWindow($hwnd)
    if ($focused) {
      Start-Sleep -Milliseconds 140
    }
  } else {
    $focused = [HexPilotUnicodeChat]::IsWindowForeground($hwnd)
  }

  if (-not $focused) {
    Write-ResultJson $false 0 $false $structSize 'GAME_NOT_FOREGROUND' 'League of Legends game window is not foreground'
    exit 0
  }

  [HexPilotUnicodeChat]::ReleaseHeldModifiers()
  Start-Sleep -Milliseconds 60

  $sent = 0
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if (-not [HexPilotUnicodeChat]::IsWindowForeground($hwnd)) {
      Write-ResultJson $false $sent $false $structSize 'FOCUS_LOST' 'Game window lost foreground focus during send'
      exit 0
    }

    $textToSend = $lines[$i]
    if ($AllChat -eq 1 -and -not $textToSend.StartsWith('/all ')) {
      $textToSend = '/all ' + $textToSend
    }

    $err = ''
    if (-not [HexPilotUnicodeChat]::TapEnter([ref]$err)) {
      Write-ResultJson $false $sent $true $structSize 'UIPI_BLOCKED' $err
      exit 0
    }
    Start-Sleep -Milliseconds 95

    if (-not [HexPilotUnicodeChat]::SendUnicodeText($textToSend, [ref]$err)) {
      Write-ResultJson $false $sent $true $structSize 'UIPI_BLOCKED' $err
      exit 0
    }
    Start-Sleep -Milliseconds 85

    if (-not [HexPilotUnicodeChat]::TapEnter([ref]$err)) {
      Write-ResultJson $false $sent $true $structSize 'UIPI_BLOCKED' $err
      exit 0
    }
    $sent++

    if ($i -lt ($lines.Count - 1)) {
      Start-Sleep -Milliseconds ([Math]::Max(350, $LineIntervalMs))
    }
  }

  Write-ResultJson $true $sent $true $structSize '' ''
} catch {
  $msg = $_.Exception.Message
  Write-ResultJson $false 0 $false 0 'SCRIPT_ERROR' $msg
}
