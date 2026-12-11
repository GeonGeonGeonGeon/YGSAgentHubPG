# Open Explorer with the file selected and bring that window to the front.
# Called by POST /api/reveal (server/index.js). The server is a background process,
# so Windows blocks it from focusing the new window; this script restores and focuses it.
param([Parameter(Mandatory = $true)][string]$Path)

Start-Process explorer.exe -ArgumentList "/select,`"$Path`""

Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class RevealWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
}
'@

$folder = Split-Path -Parent $Path
$shell = New-Object -ComObject Shell.Application

function Find-Window([bool]$needSelection) {
  foreach ($window in @($shell.Windows())) {
    try {
      if ($window.Document.Folder.Self.Path -ne $folder) { continue }
      if (-not $needSelection) { return $window }
      foreach ($item in @($window.Document.SelectedItems())) { if ($item.Path -eq $Path) { return $window } }
    } catch { }
  }
  return $null
}

# Wait up to 5 s for the window showing the selected file; fall back to any window of that folder
$found = $null
for ($i = 0; $i -lt 50 -and -not $found; $i++) {
  Start-Sleep -Milliseconds 100
  $found = Find-Window $true
}
if (-not $found) { $found = Find-Window $false }
if (-not $found) { exit 1 }

$hwnd = [IntPtr]$found.HWND
if ([RevealWindow]::IsIconic($hwnd)) { [void][RevealWindow]::ShowWindow($hwnd, 9) }
# A new Explorer window ignores focus requests until it finishes opening, so retry for up to 3 s.
# Attaching to the foreground window's input thread lifts the foreground lock.
# (The synthetic Alt-press trick is not used: it sends a key to the previous app.)
$me = [RevealWindow]::GetCurrentThreadId()
for ($i = 0; $i -lt 15 -and [RevealWindow]::GetForegroundWindow() -ne $hwnd; $i++) {
  $other = [RevealWindow]::GetWindowThreadProcessId([RevealWindow]::GetForegroundWindow(), [IntPtr]::Zero)
  $attached = $other -ne 0 -and $other -ne $me -and [RevealWindow]::AttachThreadInput($me, $other, $true)
  [void][RevealWindow]::BringWindowToTop($hwnd)
  [void][RevealWindow]::SetForegroundWindow($hwnd)
  if ($attached) { [void][RevealWindow]::AttachThreadInput($me, $other, $false) }
  Start-Sleep -Milliseconds 200
}
