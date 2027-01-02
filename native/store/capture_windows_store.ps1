param(
    [Parameter(Mandatory = $true)][string]$Archive,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class StoreWindow {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DisplayMode {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        public short SpecVersion, DriverVersion, Size, DriverExtra;
        public int Fields, PositionX, PositionY, Orientation, FixedOutput;
        public short Color, Duplex, YResolution, TTOption, Collate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string FormName;
        public short LogPixels;
        public int BitsPerPel, Width, Height, Flags, Frequency, ICMMethod, ICMIntent;
        public int MediaType, DitherType, Reserved1, Reserved2, PanningWidth, PanningHeight;
    }

    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr insertAfter,
        int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rectangle);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr context, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool EnumDisplaySettings(string device, int number, ref DisplayMode mode);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int ChangeDisplaySettings(ref DisplayMode mode, int flags);

    public static bool SelectDesktopResolution() {
        DisplayMode mode = new DisplayMode();
        mode.Size = (short)Marshal.SizeOf(typeof(DisplayMode));
        for (int index = 0; EnumDisplaySettings(null, index, ref mode); index++) {
            if (mode.Width == 1920 && mode.Height == 1080 && mode.BitsPerPel == 32) {
                return ChangeDisplaySettings(ref mode, 0) == 0;
            }
        }
        return false;
    }
}
'@

$null = [StoreWindow]::SetProcessDPIAware()
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
if ($screen.Width -lt 1480 -or $screen.Height -lt 860) {
    $null = [StoreWindow]::SelectDesktopResolution()
    $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
}

$workingDirectory = Join-Path $env:RUNNER_TEMP ('store-window-' + [guid]::NewGuid())
Expand-Archive -LiteralPath $Archive -DestinationPath $workingDirectory
$executables = @(Get-ChildItem -LiteralPath $workingDirectory -Filter '*.exe' -File)
if ($executables.Count -ne 1) { throw 'The release archive must contain one Windows application executable.' }
$app = Start-Process -FilePath $executables[0].FullName -WorkingDirectory $workingDirectory -PassThru

try {
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        Start-Sleep -Milliseconds 250
        $app.Refresh()
        if ($app.HasExited) { throw "The packaged Windows app exited before opening a window ($($app.ExitCode))." }
        $window = $app.MainWindowHandle
    } while ($window -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline)
    if ($window -eq [IntPtr]::Zero) { throw 'The packaged Windows app did not open a desktop window.' }

    $null = [StoreWindow]::ShowWindow($window, 9)
    $null = [StoreWindow]::SetWindowPos($window, [IntPtr](-1), 12, 12, 1460, 840, 0x0040)
    $null = [StoreWindow]::SetForegroundWindow($window)
    Start-Sleep -Seconds 3
    $area = [StoreWindow+Rect]::new()
    if (-not [StoreWindow]::GetWindowRect($window, [ref]$area)) { throw 'Could not identify the application window bounds.' }
    $width = $area.Right - $area.Left
    $height = $area.Bottom - $area.Top
    if ($width -lt 1366 -or $height -lt 768) { throw "Windows rendered a $width x $height window, below the Store screenshot minimum." }

    $bitmap = [System.Drawing.Bitmap]::new($width, $height)
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            if ([StoreWindow]::GetForegroundWindow() -eq $window -and $area.Left -ge $screen.Left -and
                $area.Top -ge $screen.Top -and $area.Right -le $screen.Right -and $area.Bottom -le $screen.Bottom) {
                $graphics.CopyFromScreen($area.Left, $area.Top, 0, 0, $bitmap.Size)
            } else {
                $context = $graphics.GetHdc()
                try {
                    if (-not [StoreWindow]::PrintWindow($window, $context, 2)) {
                        throw 'Windows did not provide a visible rendering of the app window.'
                    }
                } finally { $graphics.ReleaseHdc($context) }
            }
        } finally { $graphics.Dispose() }

        $colors = [System.Collections.Generic.HashSet[int]]::new()
        for ($x = 24; $x -lt $width - 24; $x += 12) {
            for ($y = 60; $y -lt $height - 24; $y += 12) {
                $null = $colors.Add($bitmap.GetPixel($x, $y).ToArgb())
            }
        }
        if ($colors.Count -lt 8) { throw 'The application capture appears blank or incomplete.' }
        New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
        $filename = [System.IO.Path]::GetFileNameWithoutExtension($Archive) + '.png'
        $bitmap.Save((Join-Path $OutputDirectory $filename), [System.Drawing.Imaging.ImageFormat]::Png)
        Write-Host "Captured the reviewed Windows application window at $width x $height."
    } finally { $bitmap.Dispose() }
} finally {
    if (-not $app.HasExited) {
        Stop-Process -Id $app.Id
        $null = $app.WaitForExit(5000)
    }
    $app.Dispose()
    Remove-Item -LiteralPath $workingDirectory -Recurse -Force
}
