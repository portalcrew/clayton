param([string]$JsonInput = 'null')

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -ReferencedAssemblies Accessibility -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class ClaytonDesktop
{
    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X; public int Y; }

    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")]
    private static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr wParam, IntPtr lParam,
        uint options, uint timeout, out IntPtr result);
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr process);
    [DllImport("user32.dll")]
    private static extern bool AttachThreadInput(uint thread, uint other, bool attach);
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder name, int length);
    [DllImport("oleacc.dll")]
    private static extern int AccessibleObjectFromPoint(Point point,
        [MarshalAs(UnmanagedType.Interface)] out Accessibility.IAccessible element,
        [MarshalAs(UnmanagedType.Struct)] out object child);

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput {
        public int X, Y;
        public uint Data, Flags, Time;
        public IntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input {
        public uint Type;
        public MouseInput Mouse;
    }

    [DllImport("user32.dll")]
    private static extern uint SendInput(uint count, Input[] input, int size);

    public static IntPtr WindowAt(int x, int y) {
        return GetAncestor(WindowFromPoint(new Point { X = x, Y = y }), 2);
    }

    public static bool InvokeLegacyAt(int x, int y, IntPtr window, IntPtr foreground) {
        Accessibility.IAccessible element;
        object child;
        if (AccessibleObjectFromPoint(new Point { X = x, Y = y }, out element, out child) != 0 || element == null)
            return false;
        try {
            const int unavailable = 0x1, invisible = 0x8000, offscreen = 0x10000, protectedContent = 0x20000000;
            int state = Convert.ToInt32(element.get_accState(child));
            if ((state & (unavailable | invisible | offscreen | protectedContent)) != 0 ||
                String.IsNullOrEmpty(element.get_accDefaultAction(child)) ||
                GetForegroundWindow() != foreground || WindowAt(x, y) != window)
                return false;
            element.accDoDefaultAction(child);
            return true;
        } catch (COMException) {
            return false;
        } finally {
            Marshal.ReleaseComObject(element);
        }
    }

    public static bool ClickTaskbarAt(int x, int y, int width, int height, IntPtr window, IntPtr foreground) {
        var name = new StringBuilder(64);
        GetClassName(window, name, name.Capacity);
        if ((name.ToString() != "Shell_TrayWnd" && name.ToString() != "Shell_SecondaryTrayWnd") ||
            GetForegroundWindow() != foreground || WindowAt(x, y) != window)
            return false;

        // Some Windows taskbar buttons expose only ScrollItem. Let Explorer handle their normal click.
        var move = new Input { Mouse = new MouseInput {
            X = (int)((x + 0.5) * 65536 / width), Y = (int)((y + 0.5) * 65536 / height), Flags = 0x8001
        } };
        var down = new Input { Mouse = new MouseInput { Flags = 0x0002 } };
        var up = new Input { Mouse = new MouseInput { Flags = 0x0004 } };
        return SendInput(3, new[] { move, down, up }, Marshal.SizeOf(typeof(Input))) == 3;
    }

    public static bool ActivateTitleBarAt(int x, int y)
    {
        Point point = new Point { X = x, Y = y };
        IntPtr target = GetAncestor(WindowFromPoint(point), 2);
        IntPtr foreground = GetForegroundWindow();
        if (target == IntPtr.Zero || target == foreground) return false;

        // HTCAPTION excludes the caption buttons. Hit test the actual visible window, not a cached rectangle.
        IntPtr packed = new IntPtr((x & 0xffff) | ((y & 0xffff) << 16));
        IntPtr hit;
        if (SendMessageTimeoutW(target, 0x0084, IntPtr.Zero, packed, 2, 200, out hit) == IntPtr.Zero ||
            hit.ToInt64() != 2 || GetAncestor(WindowFromPoint(point), 2) != target ||
            GetForegroundWindow() != foreground) return false;

        if (SetForegroundWindow(target)) return true;
        uint thread = GetCurrentThreadId();
        uint foregroundThread = GetWindowThreadProcessId(foreground, IntPtr.Zero);
        if (foregroundThread == 0 || foregroundThread == thread || !AttachThreadInput(thread, foregroundThread, true))
            return false;
        try {
            return GetForegroundWindow() == foreground && GetAncestor(WindowFromPoint(point), 2) == target &&
                SetForegroundWindow(target);
        } finally {
            AttachThreadInput(thread, foregroundThread, false);
        }
    }
}
"@

function Read-Pattern($element, $properties) {
    $value = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$value) -and
        -not $value.Current.IsReadOnly -and
        $properties.ControlType -eq [Windows.Automation.ControlType]::Edit) {
        $text = [string]$value.Current.Value
        return @{ pattern = 'Value'; value = $text.Substring(0, [Math]::Min($text.Length, 512)) }
    }

    $toggle = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$toggle)) {
        return @{ pattern = 'Toggle'; checked = $toggle.Current.ToggleState -eq [Windows.Automation.ToggleState]::On }
    }

    $range = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern, [ref]$range) -and
        -not $range.Current.IsReadOnly -and $range.Current.Maximum -gt $range.Current.Minimum) {
        return @{ pattern = 'RangeValue'; value = $range.Current.Value; minimum = $range.Current.Minimum; maximum = $range.Current.Maximum }
    }

    $selection = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selection)) {
        return @{ pattern = 'SelectionItem'; selected = $selection.Current.IsSelected }
    }

    $expansion = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expansion)) {
        $state = $expansion.Current.ExpandCollapseState
        if ($state -ne [Windows.Automation.ExpandCollapseState]::LeafNode) {
            return @{ pattern = 'ExpandCollapse'; expanded = $state -ne [Windows.Automation.ExpandCollapseState]::Collapsed }
        }
    }

    $invoke = $null
    if ($element.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
        return @{ pattern = 'Invoke' }
    }
}

function Apply-Pattern($element, $action, $item) {
    switch ($item.pattern) {
        'Invoke' { $element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }
        'SelectionItem' { $element.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select() }
        'ExpandCollapse' {
            $expansion = $element.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
            if ($item.expanded) { $expansion.Collapse() } else { $expansion.Expand() }
        }
        'Value' {
            $text = [string]$action.value
            if ($text.Length -gt 512) { throw 'Text exceeds the editable field limit' }
            $element.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($text)
        }
        'Toggle' {
            if ($item.checked -ne [bool]$action.value) {
                $element.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
            }
        }
        'RangeValue' {
            $value = [double]$action.value
            if ($value -lt $item.minimum -or $value -gt $item.maximum) { throw 'Value is outside the control range' }
            $element.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern).SetValue($value)
        }
    }
}

function Invoke-AtPoint($x, $y, $bounds, $foreground, $action) {
    $window = [ClaytonDesktop]::WindowAt($x, $y)
    if ($window -eq [IntPtr]::Zero) { return $false }
    $tap = $action.pattern -ceq 'Tap'
    if ($tap -and [ClaytonDesktop]::ActivateTitleBarAt($x, $y)) { return $true }

    $point = New-Object Windows.Point($x, $y)
    $element = [Windows.Automation.AutomationElement]::FromPoint($point)
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    for ($i = 0; $null -ne $element -and $i -lt 16; $i++) {
        $properties = $element.Current
        if ($properties.IsPassword -or -not $properties.IsEnabled) { return $false }
        if ($properties.ControlType -eq [Windows.Automation.ControlType]::Window) { break }
        if (-not $properties.IsOffscreen -and $properties.BoundingRectangle.Contains($point)) {
            if ([ClaytonDesktop]::GetForegroundWindow() -ne $foreground -or
                [ClaytonDesktop]::WindowAt($x, $y) -ne $window) { return $false }
            if ($tap) {
                $item = Read-Pattern $element $properties
                if ($null -ne $item -and $item.pattern -in 'Invoke', 'SelectionItem', 'ExpandCollapse', 'Toggle') {
                    Apply-Pattern $element @{ value = -not $item.checked } $item
                    return $true
                }
                if ($null -ne $item) { return $false }
            } else {
                $scroll = $null
                if ($element.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern, [ref]$scroll)) {
                    $horizontal = [Windows.Automation.ScrollAmount]::NoAmount
                    $vertical = [Windows.Automation.ScrollAmount]::NoAmount
                    if ($action.axis -ceq 'x' -and $scroll.Current.HorizontallyScrollable) {
                        $horizontal = if ($action.forward -eq $true) { 'SmallIncrement' } else { 'SmallDecrement' }
                    }
                    if ($action.axis -ceq 'y' -and $scroll.Current.VerticallyScrollable) {
                        $vertical = if ($action.forward -eq $true) { 'SmallIncrement' } else { 'SmallDecrement' }
                    }
                    if ($horizontal -ne 'NoAmount' -or $vertical -ne 'NoAmount') {
                        $scroll.Scroll($horizontal, $vertical)
                        return $true
                    }
                }
            }
        }
        $element = $walker.GetParent($element)
    }
    if (-not $tap) { return $false }
    return [ClaytonDesktop]::InvokeLegacyAt($x, $y, $window, $foreground) -or
        [ClaytonDesktop]::ClickTaskbarAt($x, $y, $bounds.Width, $bounds.Height, $window, $foreground)
}

$action = if ($JsonInput -ne 'null') { ConvertFrom-Json -InputObject $JsonInput }
$previousDpiContext = [ClaytonDesktop]::SetThreadDpiAwarenessContext([IntPtr](-4))
if ($previousDpiContext -eq [IntPtr]::Zero) { throw 'Unable to read physical display bounds' }
try {
    $monitors = [Windows.Forms.Screen]::AllScreens
    if ($monitors.Count -ne 1) { throw 'Screen controls require a single display' }
    $bounds = $monitors[0].Bounds
    $window = [ClaytonDesktop]::GetForegroundWindow()
    if ($window -eq [IntPtr]::Zero) { throw 'No foreground window' }
    $windowHandle = [string]$window.ToInt64()
    if ($null -ne $action -and $action.pattern -cin 'ActivateTitleBar', 'Tap', 'Scroll') {
        $x = [double]$action.x
        $y = [double]$action.y
        $applied = $false
        if ($action.windowHandle -ceq $windowHandle -and $x -ge 0 -and $x -lt 1 -and $y -ge 0 -and $y -lt 1) {
            $screenX = $bounds.Left + [int][Math]::Floor($x * $bounds.Width)
            $screenY = $bounds.Top + [int][Math]::Floor($y * $bounds.Height)
            $applied = if ($action.pattern -ceq 'ActivateTitleBar') {
                [ClaytonDesktop]::ActivateTitleBarAt($screenX, $screenY)
            } else {
                Invoke-AtPoint $screenX $screenY $bounds $window $action
            }
        }
        ConvertTo-Json -InputObject @{ applied = $applied } -Compress
        return
    }
    if ($null -ne $action -and $action.windowHandle -cne $windowHandle) {
        ConvertTo-Json -InputObject @{ applied = $false } -Compress
        return
    }
    $root = [Windows.Automation.AutomationElement]::FromHandle($window)
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $queue = New-Object 'Collections.Generic.Queue[Windows.Automation.AutomationElement]'
    $queue.Enqueue($root)
    $items = New-Object 'Collections.Generic.List[object]'
    $visited = 0
    while ($queue.Count -gt 0 -and $visited -lt 600 -and $items.Count -lt 80) {
        $element = $queue.Dequeue()
        $visited++
        try {
            $properties = $element.Current
            if ($properties.IsOffscreen -or $properties.IsPassword) { continue }
            for ($child = $walker.GetFirstChild($element); $null -ne $child -and $queue.Count -lt 600; $child = $walker.GetNextSibling($child)) {
                $queue.Enqueue($child)
            }
            if (-not $properties.IsEnabled) { continue }
            $rect = $properties.BoundingRectangle
            if ($rect.Width -le 0 -or $rect.Height -le 0 -or $rect.Left -lt $bounds.Left -or
                $rect.Top -lt $bounds.Top -or $rect.Right -gt $bounds.Right -or $rect.Bottom -gt $bounds.Bottom) { continue }
            $item = Read-Pattern $element $properties
            if ($null -eq $item) { continue }
            $name = [string]$properties.Name
            $item.name = $name.Substring(0, [Math]::Min($name.Length, 160))
            $item.runtimeId = $element.GetRuntimeId() -join ','
            $item.left = ($rect.Left - $bounds.Left) / $bounds.Width
            $item.top = ($rect.Top - $bounds.Top) / $bounds.Height
            $item.width = $rect.Width / $bounds.Width
            $item.height = $rect.Height / $bounds.Height
            if ($null -ne $action -and $item.runtimeId -ceq $action.runtimeId -and
                $item.pattern -ceq $action.pattern -and $item.name -ceq $action.name) {
                if ([ClaytonDesktop]::GetForegroundWindow() -ne $window) { break }
                Apply-Pattern $element $action $item
                ConvertTo-Json -InputObject @{ applied = $true } -Compress
                return
            }
            $items.Add($item)
        } catch [Windows.Automation.ElementNotAvailableException] {
            # The application removed this element during the snapshot.
        }
    }
    if ($null -ne $action) {
        ConvertTo-Json -InputObject @{ applied = $false } -Compress
        return
    }
    if ([ClaytonDesktop]::GetForegroundWindow() -ne $window) { throw 'Foreground window changed' }
    $snapshot = @{
        width = $bounds.Width
        height = $bounds.Height
        windowHandle = $windowHandle
        elements = $items.ToArray()
    }
    ConvertTo-Json -InputObject $snapshot -Compress -Depth 5
} finally {
    [void][ClaytonDesktop]::SetThreadDpiAwarenessContext($previousDpiContext)
}
