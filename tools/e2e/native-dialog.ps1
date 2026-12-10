[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [int]$AppPid,
  [Parameter(Mandatory)]
  [ValidateSet('cancel-folder', 'confirm-verify')]
  [string]$Action
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HarnessQaDialogWindow {
  [DllImport("user32.dll")]
  public static extern IntPtr GetAncestor(IntPtr window, uint flags);
  [DllImport("user32.dll")]
  public static extern IntPtr GetDlgItem(IntPtr window, int controlId);
  [DllImport("user32.dll")]
  public static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
'@

$scope = [System.Windows.Automation.TreeScope]
$element = [System.Windows.Automation.AutomationElement]
$condition = [System.Windows.Automation.PropertyCondition]
$processCondition = $condition::new($element::ProcessIdProperty, $AppPid)
$classCondition = $condition::new($element::ClassNameProperty, '#32770')
$dialogCondition = [System.Windows.Automation.AndCondition]::new($processCondition, $classCondition)
$deadline = (Get-Date).AddSeconds(8)

do {
  $dialog = $element::RootElement.FindFirst($scope::Children, $dialogCondition)
  if ($null -ne $dialog) { break }
  $windows = $element::RootElement.FindAll($scope::Children, $processCondition)
  foreach ($window in $windows) {
    $dialog = $window.FindFirst($scope::Children, $dialogCondition)
    if ($null -ne $dialog) { break }
  }
  if ($null -ne $dialog) { break }
  Start-Sleep -Milliseconds 100
} while ((Get-Date) -lt $deadline)
if ($null -eq $dialog) {
  $classes = @($windows | ForEach-Object { $_.Current.ClassName }) -join ', '
  throw "No native dialog for the isolated app process $AppPid. Visible window classes: $classes"
}
$handle = [HarnessQaDialogWindow]::GetAncestor([IntPtr]$dialog.Current.NativeWindowHandle, 2)
if ($handle -eq [IntPtr]::Zero) { throw 'Native dialog window handle is unavailable' }
$dialog = $element::FromHandle($handle)
if ($dialog.Current.ProcessId -ne $AppPid -or $dialog.Current.ClassName -ne '#32770') {
  throw 'Native dialog root is outside the isolated app'
}

$target = $handle
$wParam = [IntPtr]::Zero
if ($Action -eq 'confirm-verify') {
  $fixtureText = $dialog.FindAll($scope::Descendants,
    $condition::new($element::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text))
  if (-not @($fixtureText | Where-Object { $_.Current.Name -match 'HS_QA_VERIFY_LOCAL' }).Count) {
    throw "Verify confirmation does not describe the isolated fixture"
  }
  # rfd uses TaskDialogIndirect. Simulate its standard OK button on this fixture dialog.
  $message = 0x0400 + 102 # TDM_CLICK_BUTTON
  $wParam = [IntPtr]1    # IDOK
} else {
  $target = [HarnessQaDialogWindow]::GetDlgItem($handle, 2)
  if ($target -eq [IntPtr]::Zero) { throw 'Native Cancel button is missing' }
  $message = 0x00F5      # BM_CLICK
}
if (-not [HarnessQaDialogWindow]::PostMessage($target, $message, $wParam, [IntPtr]::Zero)) {
  throw "Could not click the native dialog button for $Action"
}
$deadline = (Get-Date).AddSeconds(4)
while ([HarnessQaDialogWindow]::IsWindow($handle) -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 100
}
if ([HarnessQaDialogWindow]::IsWindow($handle)) { throw "The native dialog did not close after $Action" }
