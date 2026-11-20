$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class FixtureFocus
{
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr process);
    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint thread, uint other, bool attach);
    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();
}
"@
$form = [Windows.Markup.XamlReader]::Parse(@"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        Title="Clayton overlay fixture" Topmost="True"
        Width="500" Height="450" WindowStartupLocation="CenterScreen">
  <StackPanel Margin="16">
    <TextBox AutomationProperties.Name="Draft title" Text="Original title" Height="42" />
    <CheckBox Content="Keep draft" Margin="0,16,0,0" Height="32" />
    <Button Name="ApplyButton" Content="Mark ready" Height="38" Margin="0,4,0,0" />
    <Slider AutomationProperties.Name="Draft size" Minimum="0" Maximum="100" Value="25" Height="32" />
    <TabControl Height="64">
      <TabItem Header="Draft"><TextBlock Text="Draft content" /></TabItem>
      <TabItem Header="Review"><Button Content="Approve draft" /></TabItem>
    </TabControl>
    <ComboBox AutomationProperties.Name="Draft priority" SelectedIndex="0">
      <ComboBoxItem Content="Normal" />
      <ComboBoxItem Content="High" />
    </ComboBox>
    <ScrollViewer AutomationProperties.Name="Draft notes" Height="56" VerticalScrollBarVisibility="Auto">
      <StackPanel>
        <Button Content="First note" Height="42" />
        <Button Content="Second note" Height="42" />
        <Button Content="Third note" Height="42" />
      </StackPanel>
    </ScrollViewer>
  </StackPanel>
</Window>
"@)
$button = $form.FindName("ApplyButton")
$button.Add_Click({ $button.Content = "Marked ready" })
$form.Add_ContentRendered({
    $handle = (New-Object Windows.Interop.WindowInteropHelper($form)).Handle
    $current = [FixtureFocus]::GetCurrentThreadId()
    $foreground = [FixtureFocus]::GetWindowThreadProcessId([FixtureFocus]::GetForegroundWindow(), [IntPtr]::Zero)
    $attached = $foreground -ne 0 -and $foreground -ne $current -and
        [FixtureFocus]::AttachThreadInput($current, $foreground, $true)
    try {
        [void][FixtureFocus]::SetForegroundWindow($handle)
        [void]$form.Activate()
    } finally {
        if ($attached) { [void][FixtureFocus]::AttachThreadInput($current, $foreground, $false) }
    }
    if ([FixtureFocus]::GetForegroundWindow() -ne $handle) {
        [Console]::Error.WriteLine('The test form could not become the active window')
        $form.Close()
        return
    }
    [Console]::WriteLine('ready')
})
[void]$form.ShowDialog()
