const { execFile: desktopExecFile } = require('node:child_process');

/**
 * Attach an existing Electron window to the Windows desktop wallpaper layer.
 * The shell hierarchy differs across Windows builds and can temporarily be
 * missing while Explorer restarts, so the script tries several discovery paths
 * and never assumes that FindWindow('Progman') must succeed.
 */
function buildWorkerWAttachScript(hwndValue) {
  const raw = String(hwndValue ?? '').trim();
  if (!/^\d{1,20}$/.test(raw)) throw new TypeError('Invalid native window handle.');
  const hwnd = BigInt(raw);
  if (hwnd <= 0n || hwnd > 0x7fffffffffffffffn) throw new TypeError('Invalid native window handle.');

  return String.raw`$ErrorActionPreference = 'Stop'
try {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WavelyDesktopNative {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll", CharSet=CharSet.Auto, SetLastError=true)] public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll", CharSet=CharSet.Auto, SetLastError=true)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr childAfter, string className, string windowName);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr extra);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr SetParent(IntPtr child, IntPtr parent);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr GetParent(IntPtr hWnd);
  [DllImport("user32.dll", EntryPoint="GetWindowLong", SetLastError=true)] public static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll", EntryPoint="SetWindowLong", SetLastError=true)] public static extern int SetWindowLong(IntPtr hWnd, int index, int value);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll", SetLastError=true)] public static extern int MapWindowPoints(IntPtr hWndFrom, IntPtr hWndTo, ref POINT points, uint cPoints);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool InvalidateRect(IntPtr hWnd, IntPtr rect, bool erase);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool UpdateWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
}
'@
$target = [IntPtr]([Int64]${hwnd.toString()})
if ($target -eq [IntPtr]::Zero) { throw 'Не удалось определить окно Wavely.' }

# Progman is expected on most systems, but don't fail if Explorer exposes a
# different shell hierarchy or is rebuilding the desktop after a restart.
$progman = [WavelyDesktopNative]::FindWindow('Progman', $null)
$shellWindow = [WavelyDesktopNative]::GetShellWindow()
if ($progman -ne [IntPtr]::Zero) {
  # Different Windows builds respond to different documented-in-the-wild
  # parameter combinations for the private desktop WorkerW creation message.
  $attempts = @(@{w=0; l=0}, @{w=13; l=1}, @{w=13; l=0}, @{w=0; l=1})
  foreach ($attempt in $attempts) {
    $unused = [IntPtr]::Zero
    [void][WavelyDesktopNative]::SendMessageTimeout($progman, 0x052C, [IntPtr]$attempt.w, [IntPtr]$attempt.l, 0, 700, [ref]$unused)
  }
}
Start-Sleep -Milliseconds 180

function Get-WindowRectSafe([IntPtr]$handle) {
  $rect = New-Object 'WavelyDesktopNative+RECT'
  if ($handle -eq [IntPtr]::Zero -or -not [WavelyDesktopNative]::GetWindowRect($handle, [ref]$rect)) { return $null }
  return $rect
}
function Test-PrimaryDisplayCoverage([IntPtr]$handle, [int]$screenWidth, [int]$screenHeight) {
  $rect = Get-WindowRectSafe $handle
  if ($null -eq $rect) { return $false }
  $w = $rect.Right - $rect.Left; $h = $rect.Bottom - $rect.Top
  if ($w -lt [Math]::Max(320, [int]($screenWidth * 0.75))) { return $false }
  if ($h -lt [Math]::Max(240, [int]($screenHeight * 0.75))) { return $false }
  # The candidate must intersect the primary monitor, rather than be a tiny or
  # unrelated WorkerW belonging to another desktop/host.
  $intersectW = [Math]::Max(0, [Math]::Min($rect.Right, $screenWidth) - [Math]::Max($rect.Left, 0))
  $intersectH = [Math]::Max(0, [Math]::Min($rect.Bottom, $screenHeight) - [Math]::Max($rect.Top, 0))
  return ($intersectW -ge [int]($screenWidth * 0.75) -and $intersectH -ge [int]($screenHeight * 0.75))
}

$screenWidth = [WavelyDesktopNative]::GetSystemMetrics(0)
$screenHeight = [WavelyDesktopNative]::GetSystemMetrics(1)
if ($screenWidth -lt 1 -or $screenHeight -lt 1) { throw 'Не удалось определить размер основного монитора.' }

function Find-WavelyDesktopLayer {
  # Prefer the WorkerW immediately following the SHELLDLL_DefView host. This is
  # the expected wallpaper surface; do not silently pick the first arbitrary
  # WorkerW because some Windows builds create hidden/zero-sized WorkerW hosts.
  $script:preferredWorker = [IntPtr]::Zero
  $script:iconHost = [IntPtr]::Zero
  $callback = [WavelyDesktopNative+EnumWindowsProc] {
    param([IntPtr]$top, [IntPtr]$param)
    $view = [WavelyDesktopNative]::FindWindowEx($top, [IntPtr]::Zero, 'SHELLDLL_DefView', $null)
    if ($view -ne [IntPtr]::Zero) {
      $script:iconHost = $top
      $nextWorker = [WavelyDesktopNative]::FindWindowEx([IntPtr]::Zero, $top, 'WorkerW', $null)
      if ($nextWorker -ne [IntPtr]::Zero -and [WavelyDesktopNative]::IsWindowVisible($nextWorker) -and (Test-PrimaryDisplayCoverage $nextWorker $screenWidth $screenHeight)) {
        $script:preferredWorker = $nextWorker
        return $false
      }
    }
    return $true
  }
  [void][WavelyDesktopNative]::EnumWindows($callback, [IntPtr]::Zero)
  if ($script:preferredWorker -ne [IntPtr]::Zero) { return $script:preferredWorker }

  # Fallback: enumerate all top-level WorkerW hosts and choose only one whose
  # rectangle covers the primary monitor. Never attach to a random small host.
  $script:bestWorker = [IntPtr]::Zero
  $script:bestArea = 0L
  $worker = [WavelyDesktopNative]::FindWindow('WorkerW', $null)
  while ($worker -ne [IntPtr]::Zero) {
    if ((Test-PrimaryDisplayCoverage $worker $screenWidth $screenHeight) -and [WavelyDesktopNative]::IsWindowVisible($worker)) {
      $rect = Get-WindowRectSafe $worker
      if ($null -ne $rect) {
        $area = [long]($rect.Right - $rect.Left) * [long]($rect.Bottom - $rect.Top)
        if ($area -gt $script:bestArea) { $script:bestArea = $area; $script:bestWorker = $worker }
      }
    }
    $worker = [WavelyDesktopNative]::FindWindowEx([IntPtr]::Zero, $worker, 'WorkerW', $null)
  }
  return $script:bestWorker
}

$worker = Find-WavelyDesktopLayer
if ($worker -eq [IntPtr]::Zero -and $progman -ne [IntPtr]::Zero) {
  # Explorer may still be creating the correct layer; retry once after requesting it.
  $unused = [IntPtr]::Zero
  [void][WavelyDesktopNative]::SendMessageTimeout($progman, 0x052C, [IntPtr]13, [IntPtr]1, 0, 1000, [ref]$unused)
  Start-Sleep -Milliseconds 500
  $worker = Find-WavelyDesktopLayer
}
if ($worker -eq [IntPtr]::Zero) {
  throw 'Не найден подходящий видимый слой обоев WorkerW, покрывающий основной монитор.'
}

# Set child-window styles before SetParent; SetParent does not change WS_POPUP
# or WS_CHILD and Windows may otherwise keep the Electron window as a popup.
$style = [WavelyDesktopNative]::GetWindowLong($target, -16)
$style = [int](($style -band 0x7FFFFFFF) -bor 0x40000000 -bor 0x10000000) # WS_CHILD | WS_VISIBLE; remove WS_POPUP
[void][WavelyDesktopNative]::SetWindowLong($target, -16, $style)
$exStyle = [WavelyDesktopNative]::GetWindowLong($target, -20)
$exStyle = [int](($exStyle -band 0xFFFBFFFF) -bor 0x00000080 -bor 0x00080000 -bor 0x08000000) # tool window, layered alpha, no activate; clear app window
[void][WavelyDesktopNative]::SetWindowLong($target, -20, $exStyle)

$previousParent = [WavelyDesktopNative]::SetParent($target, $worker)
if ([WavelyDesktopNative]::GetParent($target) -ne $worker) {
  throw 'Windows не подтвердил подключение окна к найденному слою обоев.'
}

# Map primary screen origin to parent-client coordinates. These are primary
# monitor dimensions, not the virtual rectangle of all displays.
$primaryOrigin = New-Object 'WavelyDesktopNative+POINT'
$primaryOrigin.X = 0
$primaryOrigin.Y = 0
[void][WavelyDesktopNative]::MapWindowPoints([IntPtr]::Zero, $worker, [ref]$primaryOrigin, 1)
$flags = [uint32](0x0010 -bor 0x0020) # SWP_NOACTIVATE | SWP_FRAMECHANGED
if (-not [WavelyDesktopNative]::SetWindowPos($target, [IntPtr]::Zero, $primaryOrigin.X, $primaryOrigin.Y, $screenWidth, $screenHeight, $flags)) {
  throw 'Windows не смог применить размеры окна караоке.'
}
[void][WavelyDesktopNative]::ShowWindow($target, 4) # SW_SHOWNOACTIVATE
[void][WavelyDesktopNative]::InvalidateRect($target, [IntPtr]::Zero, $false)
[void][WavelyDesktopNative]::UpdateWindow($target)
Start-Sleep -Milliseconds 180
if ([WavelyDesktopNative]::GetParent($target) -ne $worker) { throw 'Родительское окно рабочего стола изменилось после установки.' }
if (-not [WavelyDesktopNative]::IsWindowVisible($target)) { throw 'Окно караоке осталось скрытым после установки на рабочий стол.' }
$targetRect = Get-WindowRectSafe $target
if ($null -eq $targetRect -or ($targetRect.Right -le $targetRect.Left) -or ($targetRect.Bottom -le $targetRect.Top)) {
  throw 'Окно караоке не получило видимые размеры после установки.'
}
Write-Output ('WAVELY_DESKTOP_ATTACHED:' + $worker.ToInt64() + ':' + $screenWidth + 'x' + $screenHeight)
} catch {
  $message = [string]$_.Exception.Message
  if ([string]::IsNullOrWhiteSpace($message)) { $message = 'Не удалось подключить окно к рабочему столу Windows.' }
  $message = $message -replace '[\r\n]+', ' '
  Write-Output ('WAVELY_DESKTOP_ERROR:' + $message)
  exit 2
}
`;
}

function cleanPowerShellError(raw) {
  let value = String(raw || '').trim();
  if (!value) return 'Windows не смог подключить слой рабочего стола.';

  const marker = value.match(/WAVELY_DESKTOP_ERROR:([^\r\n]+)/i);
  if (marker?.[1]) return marker[1].trim();

  // Windows PowerShell can emit CLIXML instead of readable stderr when invoked
  // with -NonInteractive. Extract text nodes and remove serialized stack noise.
  if (/<Objs\b|<S\s+S="Error"/i.test(value)) {
    const nodes = [...value.matchAll(/<S\b[^>]*S="Error"[^>]*>([\s\S]*?)<\/S>/gi)]
      .map(match => match[1]
        .replace(/_x000D_/gi, '\n')
        .replace(/_x000A_/gi, '\n')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&'));
    const useful = nodes.flatMap(node => node.split(/\r?\n/))
      .map(line => line.trim())
      .filter(line => line && !/^\+/.test(line) && !/^~+$/.test(line) &&
        !/^At line\s+\d+/i.test(line) && !/^CategoryInfo\s*:/i.test(line) &&
        !/^FullyQualifiedErrorId\s*:/i.test(line) && !/^в строке:/i.test(line));
    if (useful.length) return useful[0].slice(0, 300);
  }

  value = value.replace(/\u001b\[[0-9;]*m/g, '').replace(/[\r\n]+/g, ' ').trim();
  if (value.length > 300) value = `${value.slice(0, 297)}...`;
  return value || 'Windows не смог подключить слой рабочего стола.';
}

function attachWindowToDesktop(hwndValue, options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') {
    return Promise.resolve({ success: false, error: 'Нативное размещение под значками доступно только в Windows.' });
  }

  let script;
  try {
    script = buildWorkerWAttachScript(hwndValue);
  } catch (error) {
    return Promise.resolve({ success: false, error: error.message });
  }

  const runner = options.execFile || desktopExecFile;
  const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');
  // Prefer 64-bit PowerShell on 64-bit Windows so HWND-sized pointers match
  // Electron's process architecture; Sysnative bypasses WOW64 redirection.
  let executable = 'powershell.exe';
  if (process.arch === 'ia32' && process.env.WINDIR && process.env.PROCESSOR_ARCHITEW6432) {
    executable = `${process.env.WINDIR}\\Sysnative\\WindowsPowerShell\\v1.0\\powershell.exe`;
  }
  return new Promise((resolve) => {
    runner(executable, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand
    ], { windowsHide: true, timeout: options.timeout || 12000, maxBuffer: 1024 * 1024 }, (error, stdout = '', stderr = '') => {
      const output = String(stdout || '');
      const attachedMarker = output.match(/WAVELY_DESKTOP_ATTACHED:(\d+):(\d+x\d+)/i);
      if (attachedMarker) {
        resolve({ success: true, verified: true, hostHandle: attachedMarker[1], primarySize: attachedMarker[2] });
        return;
      }
      // Older versions of the helper only emit the marker, but the current
      // script includes host and size so false-success results are less likely.
      if (output.includes('WAVELY_DESKTOP_ATTACHED')) {
        resolve({ success: true, verified: false });
        return;
      }
      const explicitError = output.match(/WAVELY_DESKTOP_ERROR:([^\r\n]+)/i)?.[1];
      const cleanError = cleanPowerShellError(explicitError || stderr || output || error?.message);
      resolve({ success: false, error: cleanError });
    });
  });
}


module.exports = { buildWorkerWAttachScript, attachWindowToDesktop, cleanPowerShellError };
