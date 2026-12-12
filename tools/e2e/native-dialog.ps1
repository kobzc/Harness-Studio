[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [int]$AppPid,
  [Parameter(Mandatory)]
  [string]$AppPath,
  [Parameter(Mandatory)]
  [ValidateSet('cancel-folder', 'select-folder', 'confirm-verify', 'confirm-mobile-fixture', 'confirm-review', 'confirm-terminal', 'confirm-storage', 'confirm-codex-pilot', 'confirm-claude-pilot', 'confirm-antigravity-pilot', 'confirm-claude-attestation', 'confirm-antigravity-attestation', 'confirm-git-baseline', 'confirm-direct-claude', 'confirm-direct-antigravity', 'confirm-direct-test-edit', 'confirm-direct-test-command', 'confirm-fixture-sum')]
  [string]$Action,
  [string]$FixtureRoot,
  [string]$ExpectedPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$appProcess = Get-Process -Id $AppPid
$null = $appProcess.Handle
if ($appProcess.HasExited -or
  -not [string]::Equals($appProcess.MainModule.FileName, $AppPath, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'The requested process is outside the packaged run'
}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class HarnessQaDialogWindow {
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")]
  public static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode)]
  public static extern IntPtr SetField(IntPtr window, uint message, IntPtr wParam,
    string text, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode)]
  public static extern IntPtr ReadField(IntPtr window, uint message, IntPtr wParam,
    StringBuilder text, uint flags, uint timeout, out IntPtr result);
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
$deadline = (Get-Date).AddSeconds(30)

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
if ($Action.StartsWith('confirm-')) {
  $fixtureText = $dialog.FindAll($scope::Descendants,
    $condition::new($element::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text))
  $dialogText = @($fixtureText | ForEach-Object { $_.Current.Name }) -join "`n"
  if ($Action -eq 'confirm-mobile-fixture' -and (
    $dialogText -notmatch 'Ativar HTTPS privado por 30 minutos' -or
    $FixtureRoot -notmatch 'hs-release-webdriver-[A-Za-z0-9]{6}$' -or
    $ExpectedPath -ne (Join-Path $FixtureRoot 'data\mobile-cert.pem') -or
    -not (Test-Path -LiteralPath $ExpectedPath)
  )) { throw 'Unexpected companion approval outside the offline fixture' }
  if ($Action -eq 'confirm-direct-claude' -and $dialogText -notmatch 'uso extra est.*desativado.*Claude Code') {
    throw 'Unexpected Claude billing attestation'
  }
  if ($Action -eq 'confirm-direct-antigravity' -and $dialogText -notmatch 'Google One mostrou exatamente 0') {
    throw 'Unexpected Antigravity zero-credit declaration'
  }
  if ($Action -eq 'confirm-direct-test-edit' -and ($ExpectedPath -notmatch '^SPEC-HS-QA-(codex|claude|antigravity)\.md$' -or -not $dialogText.Contains($ExpectedPath) -or $dialogText -notmatch 'HS_CONTEXT_[a-f0-9]{8}')) {
    throw 'Unexpected direct edit approval'
  }
  if ($Action -eq 'confirm-fixture-sum' -and (
    $ExpectedPath -ne 'somar.cjs' -or -not $dialogText.Contains($ExpectedPath) -or
    -not $dialogText.Contains('module.exports = (a, b) => a + b;')
  )) {
    throw 'Unexpected implementation in the offline fixture'
  }
  if ($Action -eq 'confirm-direct-test-command' -and (
    -not $ExpectedPath -or -not $FixtureRoot -or
    -not [String]::Equals((Split-Path -Parent $ExpectedPath), $FixtureRoot, [StringComparison]::OrdinalIgnoreCase) -or
    -not $dialogText.Contains($ExpectedPath) -or $dialogText -notmatch '(?m)^node --test\r?$'
  )) {
    throw 'Unexpected direct test command or project path'
  }
  if ($Action -eq 'confirm-verify' -and $dialogText -notmatch 'HS_QA_VERIFY_LOCAL') {
    throw 'Verify confirmation does not describe the isolated fixture'
  }
  if ($Action -eq 'confirm-review' -and (
    -not $ExpectedPath -or -not $FixtureRoot -or
    -not [String]::Equals((Split-Path -Parent $ExpectedPath), $FixtureRoot, [StringComparison]::OrdinalIgnoreCase) -or
    -not $dialogText.Contains($ExpectedPath) -or $dialogText -notmatch 'harness-review/draft_[A-Z0-9]{26}'
  )) {
    throw 'The review confirmation does not describe the isolated fixture'
  }
  if ($Action -eq 'confirm-terminal' -and (
    -not $ExpectedPath -or -not $FixtureRoot -or
    -not [string]::Equals((Split-Path -Parent $ExpectedPath), $FixtureRoot, [StringComparison]::OrdinalIgnoreCase) -or
    -not $dialogText.Contains($ExpectedPath) -or $dialogText -notmatch 'terminal manual'
  )) {
    throw 'The terminal confirmation does not describe the isolated fixture'
  }
  if ($Action -eq 'confirm-storage' -and (
    $ExpectedPath -notmatch '^HS_QA_STORAGE_[a-f0-9-]+\.ndjson$' -or
    -not $dialogText.Contains($ExpectedPath) -or $dialogText -notmatch 'Arquivar os arquivos|Restaurar os arquivos'
  )) {
    throw 'The storage confirmation does not describe the isolated fixture'
  }
  if ($Action -eq 'confirm-git-baseline' -and (
    -not $ExpectedPath -or -not $FixtureRoot -or
    -not [string]::Equals((Split-Path -Parent $ExpectedPath), $FixtureRoot, [StringComparison]::OrdinalIgnoreCase) -or
    -not $dialogText.Contains($ExpectedPath) -or $dialogText -notmatch 'Criar uma base Git vazia'
  )) {
    throw 'The Git confirmation does not describe the isolated workspace'
  }
  $pilots = @{
    'confirm-codex-pilot' = 'codex\s*\u00B7\s*gpt-6-luna\s*\u00B7\s*low'
    'confirm-claude-pilot' = 'claude\s*\u00B7\s*claude-sonnet-5-5\s*\u00B7\s*low'
    'confirm-antigravity-pilot' = 'antigravity\s*\u00B7\s*gemini-4-hydrogen\s*\u00B7\s*low'
  }
  $attestations = @{
    'confirm-claude-attestation' = 'uso extra est.*desativado.*Claude Code'
    'confirm-antigravity-attestation' = 'AI Credit Overages est.*em Never.*Antigravity'
  }
  if ($pilots.ContainsKey($Action) -or $attestations.ContainsKey($Action)) {
    if (-not $ExpectedPath -or -not $FixtureRoot -or
      -not [string]::Equals((Split-Path -Parent $ExpectedPath), $FixtureRoot, [StringComparison]::OrdinalIgnoreCase) -or
      -not $dialogText.Contains($ExpectedPath)) {
      throw 'The dialogue is outside the authorized isolated project'
    }
    if ($pilots.ContainsKey($Action) -and ($dialogText -notmatch $pilots[$Action] -or
      $dialogText -notmatch 'read-only' -or $dialogText -notmatch 'HS_(CODEX|CLAUDE|ANTIGRAVITY)_PILOT')) {
      throw 'The operation does not match the authorized pilot profile'
    }
    if ($attestations.ContainsKey($Action) -and $dialogText -notmatch $attestations[$Action]) {
      throw 'The dialogue does not match the authorized billing statement'
    }
  }
  # rfd uses TaskDialogIndirect. Simulate its standard OK button on this fixture dialog.
  $message = 0x0400 + 102 # TDM_CLICK_BUTTON
  $wParam = [IntPtr]1    # IDOK
} elseif ($Action -eq 'select-folder') {
  $root = Get-Item -LiteralPath $FixtureRoot
  $expected = Get-Item -LiteralPath $ExpectedPath
  if (-not $root.PSIsContainer -or -not $expected.PSIsContainer -or
    -not [string]::Equals($expected.Parent.FullName, $root.FullName, [StringComparison]::Ordinal) -or
    $expected.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
    @(Get-ChildItem -LiteralPath $expected.FullName -Directory -Force).Count -ne 0) {
    throw 'The selected fixture must be an ordinary direct child of the isolated run'
  }

  # edt1 in the common item dialog is the native path field, distinct from the search edit.
  $pathField = [System.Windows.Automation.AndCondition]::new(
    $condition::new($element::AutomationIdProperty, '1152'),
    $condition::new($element::ClassNameProperty, 'Edit')
  )
  $fields = @($dialog.FindAll($scope::Descendants, $pathField))
  if ($fields.Count -ne 1 -or $fields[0].Current.ProcessId -ne $AppPid) {
    throw 'The folder path field is unavailable in the isolated dialog'
  }
  $edit = [IntPtr]$fields[0].Current.NativeWindowHandle
  if ($edit -eq [IntPtr]::Zero -or [HarnessQaDialogWindow]::GetAncestor($edit, 2) -ne $handle -or
    -not [HarnessQaDialogWindow]::IsWindowVisible($edit) -or
    -not [HarnessQaDialogWindow]::IsWindowEnabled($edit)) {
    throw 'The native path field is hidden or unavailable. The dialog was not confirmed.'
  }
  $result = [IntPtr]::Zero
  if ([HarnessQaDialogWindow]::SetField($edit, 0x000C, [IntPtr]::Zero, $expected.FullName, 2, 1000, [ref]$result) -eq [IntPtr]::Zero -or
    $result -eq [IntPtr]::Zero) {
    throw 'Could not enter the fixture path'
  }
  $actual = [Text.StringBuilder]::new(32768)
  if ([HarnessQaDialogWindow]::ReadField($edit, 0x000D, [IntPtr]$actual.Capacity, $actual, 2, 1000, [ref]$result) -eq [IntPtr]::Zero -or
    -not [string]::Equals($actual.ToString(), $expected.FullName, [StringComparison]::Ordinal)) {
    throw 'The native field does not contain the exact fixture path. The dialog was not confirmed.'
  }
  $target = [HarnessQaDialogWindow]::GetDlgItem($handle, 1)
  if ($target -eq [IntPtr]::Zero) { throw 'Native Select Folder button is missing' }
  $message = 0x00F5      # BM_CLICK
} else {
  $target = [HarnessQaDialogWindow]::GetDlgItem($handle, 2)
  if ($target -eq [IntPtr]::Zero) { throw 'Native Cancel button is missing' }
  $message = 0x00F5      # BM_CLICK
}
if ($appProcess.HasExited -or [HarnessQaDialogWindow]::GetAncestor($target, 2) -ne $handle -or
  -not [HarnessQaDialogWindow]::IsWindowVisible($target) -or
  -not [HarnessQaDialogWindow]::IsWindowEnabled($target)) {
  throw 'The confirmation target is outside the current native dialog'
}
if (-not [HarnessQaDialogWindow]::PostMessage($target, $message, $wParam, [IntPtr]::Zero)) {
  throw "Could not click the native dialog button for $Action"
}
$deadline = (Get-Date).AddSeconds(4)
while ([HarnessQaDialogWindow]::IsWindow($handle) -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 100
}
if ([HarnessQaDialogWindow]::IsWindow($handle)) { throw "The native dialog did not close after $Action" }
