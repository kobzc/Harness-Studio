<#
.SYNOPSIS
  Measures Harness Studio Windows 11 lightness and cold-start metrics across N runs.

.DESCRIPTION
  Windows PowerShell 5.1 compatible benchmark harness for Harness Studio release gates.
  Measures:
    - installer_bytes: exact byte size of the NSIS setup executable
    - first_window_ms: launch to first native main window, sampled every 25 ms
    - ram_tree_mb and ram_private_mb: process tree memory after the idle wait
    - exit status and observed process survival before and after fallback cleanup

  The run is offline. first-useful-data is left unmeasured and its log must stay empty.
  Data, token, named pipe and WebView2 profile are isolated per run.
#>
[CmdletBinding()]
param(
  [ValidateRange(1, 25)]
  [int]$Runs = 3,

  [ValidateRange(1, 600)]
  [int]$IdleSeconds = 60,

  [ValidateRange(5, 120)]
  [int]$ColdStartTimeoutSeconds = 30,

  [string]$InstallerPath = "",

  [string]$AppExePath = "",

  [string]$OutJson = "",

  [switch]$KeepTemp
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-Log {
  param([string]$Message = "")
  [Console]::Error.WriteLine($Message)
}

function Get-RepoRoot {
  $scriptDir = Split-Path -Parent $PSCommandPath
  return (Resolve-Path (Join-Path (Join-Path $scriptDir "..") "..")).Path
}

function Resolve-InstallerFile {
  param(
    [string]$ExplicitPath,
    [string]$RepoRoot
  )
  if (-not [string]::IsNullOrWhiteSpace($ExplicitPath)) {
    if (-not (Test-Path -LiteralPath $ExplicitPath -PathType Leaf)) {
      throw "Installer not found at path: $ExplicitPath"
    }
    return (Resolve-Path -LiteralPath $ExplicitPath).Path
  }

  $nsisDir = Join-Path $RepoRoot "apps\desktop\src-tauri\target\release\bundle\nsis"
  if (-not (Test-Path -LiteralPath $nsisDir -PathType Container)) {
    throw "NSIS bundle directory not found: $nsisDir. Run 'pnpm --filter desktop tauri build' first."
  }

  $candidates = @(Get-ChildItem -LiteralPath $nsisDir -Filter "*-setup.exe" -File | Sort-Object LastWriteTimeUtc -Descending)
  if ($candidates.Count -eq 0) {
    $candidates = @(Get-ChildItem -LiteralPath $nsisDir -Filter "*.exe" -File | Sort-Object LastWriteTimeUtc -Descending)
  }
  if ($candidates.Count -eq 0) {
    throw "No NSIS installer .exe found in: $nsisDir"
  }
  return $candidates[0].FullName
}

function Resolve-AppExeFile {
  param(
    [string]$ExplicitPath,
    [string]$RepoRoot
  )
  if (-not [string]::IsNullOrWhiteSpace($ExplicitPath)) {
    if (-not (Test-Path -LiteralPath $ExplicitPath -PathType Leaf)) {
      throw "App binary not found at path: $ExplicitPath"
    }
    return (Resolve-Path -LiteralPath $ExplicitPath).Path
  }

  $defaultExe = Join-Path $RepoRoot "apps\desktop\src-tauri\target\release\harness-studio.exe"
  if (-not (Test-Path -LiteralPath $defaultExe -PathType Leaf)) {
    throw "Release binary not found: $defaultExe. Run 'pnpm --filter desktop tauri build' first."
  }
  return (Resolve-Path -LiteralPath $defaultExe).Path
}

function Get-WebView2Version {
  $regPaths = @(
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    "HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
  )
  foreach ($regPath in $regPaths) {
    if (Test-Path -LiteralPath $regPath) {
      try {
        $props = Get-ItemProperty -LiteralPath $regPath -ErrorAction Stop
        if ($null -ne $props.pv -and -not [string]::IsNullOrWhiteSpace([string]$props.pv)) {
          return [string]$props.pv
        }
      } catch {
        # Continue checking next registry hive
      }
    }
  }
  return "not_detected"
}

function Get-NodeVersionString {
  try {
    $out = & node --version 2>$null
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($out)) {
      return ([string]$out).Trim()
    }
  } catch {
    # Ignore
  }
  return "not_detected"
}

function Get-TauriWebViewMode {
  param([string]$RepoRoot)
  $confPath = Join-Path $RepoRoot "apps\desktop\src-tauri\tauri.conf.json"
  if (Test-Path -LiteralPath $confPath -PathType Leaf) {
    try {
      $conf = Get-Content -LiteralPath $confPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($null -ne $conf.bundle -and $null -ne $conf.bundle.windows -and $null -ne $conf.bundle.windows.webviewInstallMode) {
        return [string]$conf.bundle.windows.webviewInstallMode.type
      }
    } catch {
      # Ignore
    }
  }
  return "unknown"
}

function Get-Median {
  param([double[]]$Values)
  if ($null -eq $Values -or $Values.Count -eq 0) {
    return $null
  }
  $sorted = @($Values | Sort-Object)
  $count = $sorted.Count
  $mid = [int][math]::Floor($count / 2)
  if (($count % 2) -eq 1) {
    return [math]::Round([double]$sorted[$mid], 2)
  }
  return [math]::Round(([double]$sorted[$mid - 1] + [double]$sorted[$mid]) / 2.0, 2)
}

function Get-ProcessTreeSnapshot {
  param([System.Diagnostics.Process]$Root)

  if ($Root.HasExited) { return $null }
  $allProcs = @(Get-CimInstance -ClassName Win32_Process | Select-Object ProcessId, ParentProcessId, CreationDate, Name, WorkingSetSize, PrivatePageCount)
  if ($Root.HasExited) { return $null }
  $rootPid = $Root.Id
  $childrenByParent = @{}
  $byId = @{}

  foreach ($p in $allProcs) {
    $byId[[int]$p.ProcessId] = $p
  }
  if (-not $byId.ContainsKey($rootPid)) { return $null }

  foreach ($p in $allProcs) {
    $parentId = [int]$p.ParentProcessId
    $parent = $byId[$parentId]
    if ($null -eq $parent -or $null -eq $p.CreationDate -or $null -eq $parent.CreationDate -or
      $p.CreationDate -lt $parent.CreationDate) { continue }
    if (-not $childrenByParent.ContainsKey($parentId)) {
      $childrenByParent[$parentId] = New-Object System.Collections.ArrayList
    }
    [void]$childrenByParent[$parentId].Add([int]$p.ProcessId)
  }

  $visited = New-Object 'System.Collections.Generic.HashSet[int]'
  $queue = New-Object 'System.Collections.Generic.Queue[int]'
  $queue.Enqueue($rootPid)

  while ($queue.Count -gt 0) {
    $current = $queue.Dequeue()
    if (-not $visited.Add($current)) {
      continue
    }
    if ($childrenByParent.ContainsKey($current)) {
      foreach ($childPid in $childrenByParent[$current]) {
        if (-not $visited.Contains($childPid)) {
          $queue.Enqueue($childPid)
        }
      }
    }
  }

  $rows = @()
  [double]$totalWorkingSetBytes = 0
  [double]$totalPrivateBytes = 0

  foreach ($procId in $visited) {
    if (-not $byId.ContainsKey($procId)) {
      continue
    }
    $wmiProc = $byId[$procId]
    [double]$wsBytes = [double]$wmiProc.WorkingSetSize
    [double]$privBytes = [double]$wmiProc.PrivatePageCount
    $startedAtTicks = $null

    # Prefer System.Diagnostics.Process 64-bit counters when accessible
    try {
      $dotNetProc = Get-Process -Id $procId -ErrorAction Stop
      $wsBytes = [double]$dotNetProc.WorkingSet64
      $privBytes = [double]$dotNetProc.PrivateMemorySize64
      $startedAtTicks = $dotNetProc.StartTime.ToUniversalTime().Ticks
    } catch {
      # Keep CIM values if process exited during inspection
    }

    $totalWorkingSetBytes += $wsBytes
    $totalPrivateBytes += $privBytes

    $rows += [PSCustomObject]@{
      pid             = $procId
      parent_pid      = [int]$wmiProc.ParentProcessId
      name            = [string]$wmiProc.Name
      started_at_ticks = $startedAtTicks
      working_set_mb  = [math]::Round($wsBytes / 1MB, 2)
      private_mb      = [math]::Round($privBytes / 1MB, 2)
    }
  }

  return [PSCustomObject]@{
    pids                   = @($visited)
    process_count          = $rows.Count
    working_set_bytes      = [long]$totalWorkingSetBytes
    ram_tree_mb            = [math]::Round($totalWorkingSetBytes / 1MB, 2)
    private_memory_bytes   = [long]$totalPrivateBytes
    ram_private_mb         = [math]::Round($totalPrivateBytes / 1MB, 2)
    processes              = $rows
  }
}

function Get-RemainingProcesses {
  param([object[]]$KnownProcesses)
  foreach ($known in $KnownProcesses) {
    try {
      $candidate = Get-Process -Id $known.pid -ErrorAction Stop
      if ($candidate.StartTime.ToUniversalTime().Ticks -eq $known.started_at_ticks) {
        $candidate
      }
    } catch {
      # The recorded process exited before inspection.
    }
  }
}

function Stop-ProcessTreeAndVerify {
  param(
    [System.Diagnostics.Process]$Root,
    [object[]]$KnownProcesses
  )

  $closeRequested = -not $Root.HasExited -and $Root.CloseMainWindow()
  if ($closeRequested) {
    [void]$Root.WaitForExit(6000)
  }
  $gracefulDeadline = (Get-Date).AddSeconds(4)
  do {
    $survivors = @(Get-RemainingProcesses -KnownProcesses $KnownProcesses)
    if ($survivors.Count -eq 0) {
      break
    }
    Start-Sleep -Milliseconds 150
  } while ((Get-Date) -lt $gracefulDeadline)
  $exitCodeBeforeFallback = if ($Root.HasExited) { $Root.ExitCode } else { $null }
  $beforeFallback = @($survivors | ForEach-Object { "$($_.ProcessName):$($_.Id)" })
  $naturalExit = $closeRequested -and $exitCodeBeforeFallback -eq 0 -and $beforeFallback.Count -eq 0

  if (-not $Root.HasExited) {
    # Force only the exact process started by this run. Its job object stops the supervised core.
    try { $Root.Kill() } catch { }
  }
  $cleanupDeadline = (Get-Date).AddSeconds(4)
  do {
    $survivors = @(Get-RemainingProcesses -KnownProcesses $KnownProcesses)
    if ($survivors.Count -eq 0 -and $Root.HasExited) { break }
    Start-Sleep -Milliseconds 150
  } while ((Get-Date) -lt $cleanupDeadline)

  return [PSCustomObject]@{
    graceful_and_clean = $naturalExit
    clean              = ($survivors.Count -eq 0 -and $Root.HasExited)
    remaining_pids     = @($survivors | ForEach-Object Id)
    close_requested    = $closeRequested
    exit_code_before_fallback = $exitCodeBeforeFallback
    remaining_before_fallback = $beforeFallback
  }
}

function Get-FirstUsefulDataMarkCount {
  param([string]$PerfFilePath)
  if (-not (Test-Path -LiteralPath $PerfFilePath -PathType Leaf)) {
    return 0
  }
  $matches = Select-String -LiteralPath $PerfFilePath -Encoding UTF8 -Pattern '"name"\s*:\s*"first-useful-data"'
  return @($matches | Where-Object { $null -ne $_ }).Count
}

$repoRoot = Get-RepoRoot
$resolvedInstaller = Resolve-InstallerFile -ExplicitPath $InstallerPath -RepoRoot $repoRoot
$resolvedAppExe = Resolve-AppExeFile -ExplicitPath $AppExePath -RepoRoot $repoRoot

$installerItem = Get-Item -LiteralPath $resolvedInstaller
$installerBytes = [long]$installerItem.Length
$installerSha256 = (Get-FileHash -LiteralPath $resolvedInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
$webviewMode = Get-TauriWebViewMode -RepoRoot $repoRoot
$webview2Version = Get-WebView2Version
$nodeVersion = Get-NodeVersionString
$osInfo = Get-CimInstance -ClassName Win32_OperatingSystem
$cpuInfo = @(Get-CimInstance -ClassName Win32_Processor)[0]
$totalRamGb = [math]::Round(([double]$osInfo.TotalVisibleMemorySize * 1KB) / 1GB, 2)

$appSha256 = (Get-FileHash -LiteralPath $resolvedAppExe -Algorithm SHA256).Hash.ToLowerInvariant()
$coreFile = Join-Path (Split-Path -Parent $resolvedAppExe) "core\main.mjs"
$coreSha256 = (Get-FileHash -LiteralPath $coreFile -Algorithm SHA256).Hash.ToLowerInvariant()
$tempRoot = (Resolve-Path -LiteralPath ([System.IO.Path]::GetTempPath())).Path.TrimEnd('\', '/')

Write-Log "=== Harness Studio Lightness Benchmark ==="
Write-Log ("Host         : {0} ({1} {2})" -f $env:COMPUTERNAME, $osInfo.Caption.Trim(), $osInfo.Version)
Write-Log ("CPU / RAM    : {0} / {1} GB" -f $cpuInfo.Name.Trim(), $totalRamGb)
Write-Log ("Node / WV2   : {0} / WebView2 {1} (mode: {2})" -f $nodeVersion, $webview2Version, $webviewMode)
Write-Log ("Installer    : {0} ({1:N0} bytes / {2:N2} MiB)" -f $installerItem.Name, $installerBytes, ($installerBytes / 1MB))
Write-Log ("SHA-256      : {0}" -f $installerSha256)
Write-Log ("App Binary   : {0}" -f $resolvedAppExe)
Write-Log ("Config       : Runs={0}, IdleSeconds={1}, ColdStartTimeoutSeconds={2}" -f $Runs, $IdleSeconds, $ColdStartTimeoutSeconds)
Write-Log ""

$runResults = @()

for ($runIndex = 1; $runIndex -le $Runs; $runIndex++) {
  $runToken = [guid]::NewGuid().ToString("N")
  $tempDataDir = Join-Path $tempRoot ("hs-bench-run-" + $runIndex + "-" + $runToken)
  $pipeName = "\\.\pipe\harness-studio-bench-" + $runToken
  $perfFile = Join-Path (Join-Path $tempDataDir "logs") "perf.ndjson"

  New-Item -ItemType Directory -Path $tempDataDir -Force | Out-Null

  Write-Log ("--- Run {0}/{1} ---" -f $runIndex, $Runs)

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $resolvedAppExe
  $psi.WorkingDirectory = Split-Path -Parent $resolvedAppExe
  $psi.UseShellExecute = $false
  $psi.EnvironmentVariables["HARNESS_STUDIO_DATA_DIR"] = $tempDataDir
  $psi.EnvironmentVariables["HARNESS_STUDIO_PIPE"] = $pipeName
  $psi.EnvironmentVariables["HARNESS_STUDIO_TOKEN_FILE"] = Join-Path $tempDataDir "core.token"
  $psi.EnvironmentVariables["HARNESS_STUDIO_DISABLE_PROVIDER_READS"] = "1"
  $psi.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"] = Join-Path $tempDataDir "webview"
  $psi.EnvironmentVariables.Remove("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")

  $proc = $null
  $treeSnapshot = $null
  $firstWindowStatus = "timeout"
  $firstWindowMs = $null
  $ramValid = $false
  $marks = 0
  $cleanupResult = $null

  try {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $proc = [System.Diagnostics.Process]::Start($psi)

    if ($null -eq $proc) {
      throw "Failed to start $resolvedAppExe"
    }

    $deadline = (Get-Date).AddSeconds($ColdStartTimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
      if ($proc.HasExited) {
        $firstWindowStatus = "exited_early"
        break
      }
      $proc.Refresh()
      if ($proc.MainWindowHandle -ne [IntPtr]::Zero) {
        $firstWindowMs = [math]::Round($sw.Elapsed.TotalMilliseconds, 1)
        $firstWindowStatus = "observed"
        break
      }
      Start-Sleep -Milliseconds 25
    }

    if ($sw.IsRunning) {
      $sw.Stop()
    }

    Write-Log ("  First window : status={0}, wall={1} ms" -f $firstWindowStatus, $firstWindowMs)

    if ($proc.HasExited) {
      Write-Log ("  WARNING    : Process exited before idle wait (exit code {0}); skipping {1}s idle sleep." -f $proc.ExitCode, $IdleSeconds)
    } else {
      Write-Log ("  Waiting {0}s idle before sampling full process tree RAM..." -f $IdleSeconds)
      Start-Sleep -Seconds $IdleSeconds

      $treeSnapshot = Get-ProcessTreeSnapshot -Root $proc
      if ($null -ne $treeSnapshot) {
        $ramValid = (Test-Path -LiteralPath $psi.EnvironmentVariables["HARNESS_STUDIO_TOKEN_FILE"]) -and
          @($treeSnapshot.processes | Where-Object { $_.pid -eq $proc.Id }).Count -eq 1 -and
          @($treeSnapshot.processes | Where-Object { $_.parent_pid -eq $proc.Id -and $_.name -eq 'node.exe' }).Count -eq 1 -and
          @($treeSnapshot.processes | Where-Object { $_.name -eq 'msedgewebview2.exe' }).Count -ge 1
        Write-Log ("  RAM tree   : {0:N2} MiB WorkingSet ({1:N2} MiB Private) across {2} processes" -f $treeSnapshot.ram_tree_mb, $treeSnapshot.ram_private_mb, $treeSnapshot.process_count)
      }
    }
  } finally {
    if ($null -ne $proc) {
      $knownProcesses = @()
      if ($null -ne $treeSnapshot) { $knownProcesses = @($treeSnapshot.processes) }
      try {
        if (-not $proc.HasExited) {
          $freshSnapshot = Get-ProcessTreeSnapshot -Root $proc
          if ($null -ne $freshSnapshot) { $knownProcesses += @($freshSnapshot.processes) }
        }
      } catch {
        # Best-effort descendant snapshot during teardown
      }
      $knownProcesses = @($knownProcesses | Where-Object { $null -ne $_.started_at_ticks } |
        Sort-Object -Property pid, started_at_ticks -Unique)
      $cleanupResult = Stop-ProcessTreeAndVerify -Root $proc -KnownProcesses $knownProcesses
      Write-Log ("  Cleanup    : graceful_and_clean={0}, clean={1}" -f $cleanupResult.graceful_and_clean, $cleanupResult.clean)
      $proc.Dispose()
    }

    $marks = Get-FirstUsefulDataMarkCount -PerfFilePath $perfFile
    if (-not $KeepTemp -and $null -ne $cleanupResult -and $cleanupResult.clean -and (Test-Path -LiteralPath $tempDataDir)) {
      Start-Sleep -Milliseconds 200
      try {
        $temp = Get-Item -LiteralPath $tempDataDir
        if ($temp.Parent.FullName -ne $tempRoot -or $temp.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
          throw 'Unexpected benchmark directory'
        }
        Remove-Item -LiteralPath $temp.FullName -Recurse -Force -ErrorAction Stop
      } catch {
        Write-Log ("  WARNING    : Could not remove temp data dir {0}: {1}" -f $tempDataDir, $_.Exception.Message)
      }
    }
  }

  $runResults += [PSCustomObject]@{
    run                     = $runIndex
    installer_bytes         = $installerBytes
    first_window_status     = $firstWindowStatus
    first_window_ms         = $firstWindowMs
    first_useful_data_status = if ($marks -eq 0) { "unmeasured_offline" } else { "unexpected_offline_mark" }
    first_useful_data_marks  = $marks
    ram_tree_mb             = if ($ramValid) { $treeSnapshot.ram_tree_mb } else { $null }
    ram_private_mb          = if ($ramValid) { $treeSnapshot.ram_private_mb } else { $null }
    process_count           = if ($null -ne $treeSnapshot) { $treeSnapshot.process_count } else { 0 }
    processes               = if ($null -ne $treeSnapshot) { $treeSnapshot.processes } else { @() }
    graceful_and_clean      = if ($null -ne $cleanupResult) { $cleanupResult.graceful_and_clean } else { $false }
    graceful_close_requested = if ($null -ne $cleanupResult) { $cleanupResult.close_requested } else { $false }
    exit_code_before_fallback = if ($null -ne $cleanupResult) { $cleanupResult.exit_code_before_fallback } else { $null }
    remaining_before_fallback = if ($null -ne $cleanupResult) { $cleanupResult.remaining_before_fallback } else { @() }
    zero_orphans_after_exit = if ($null -ne $cleanupResult) { $cleanupResult.clean } else { $false }
  }

  if ($runIndex -lt $Runs) {
    Start-Sleep -Seconds 2
  }
}

$firstWindowValues = @($runResults | Where-Object { $null -ne $_.first_window_ms } | ForEach-Object { [double]$_.first_window_ms })
$ramTreeValues = @($runResults | Where-Object { $null -ne $_.ram_tree_mb } | ForEach-Object { [double]$_.ram_tree_mb })
$ramPrivateValues = @($runResults | Where-Object { $null -ne $_.ram_private_mb } | ForEach-Object { [double]$_.ram_private_mb })

$summary = [PSCustomObject]@{
  measured_at_utc = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  machine = [PSCustomObject]@{
    hostname         = $env:COMPUTERNAME
    os_caption       = $osInfo.Caption.Trim()
    os_version       = $osInfo.Version
    os_build         = $osInfo.BuildNumber
    cpu              = $cpuInfo.Name.Trim()
    total_ram_gb     = $totalRamGb
    node_version     = $nodeVersion
    webview2_version = $webview2Version
    webview_mode     = $webviewMode
  }
  config = [PSCustomObject]@{
    runs                       = $Runs
    idle_seconds               = $IdleSeconds
    window_timeout_seconds     = $ColdStartTimeoutSeconds
    provider_reads_disabled    = $true
    installer_path             = $resolvedInstaller
    installer_sha256           = $installerSha256
    app_exe_path               = $resolvedAppExe
    app_exe_sha256             = $appSha256
    core_sha256                = $coreSha256
  }
  valid_window_samples = $firstWindowValues.Count
  valid_memory_samples = $ramTreeValues.Count
  medians = [PSCustomObject]@{
    installer_bytes      = $installerBytes
    installer_mb         = [math]::Round($installerBytes / 1MB, 2)
    first_window_ms      = Get-Median -Values $firstWindowValues
    ram_tree_mb          = Get-Median -Values $ramTreeValues
    ram_private_mb       = Get-Median -Values $ramPrivateValues
  }
  runs = $runResults
}

Write-Log ""
Write-Log "=== Summary (Medians across $Runs runs) ==="
$summaryTable = @(
  [PSCustomObject]@{ Metric = "installer_bytes";      Value = ("{0:N0} bytes ({1:N2} MiB)" -f $summary.medians.installer_bytes, $summary.medians.installer_mb) }
  [PSCustomObject]@{ Metric = "first_window_ms";      Value = ("{0} ms" -f $summary.medians.first_window_ms) }
  [PSCustomObject]@{ Metric = "ram_tree_mb";          Value = ("{0:N2} MiB WS ({1:N2} MiB Private)" -f $summary.medians.ram_tree_mb, $summary.medians.ram_private_mb) }
)
Write-Log (($summaryTable | Format-Table -AutoSize | Out-String).TrimEnd())

$jsonPretty = $summary | ConvertTo-Json -Depth 6
if (-not [string]::IsNullOrWhiteSpace($OutJson)) {
  $outDir = Split-Path -Parent $OutJson
  if (-not [string]::IsNullOrWhiteSpace($outDir) -and -not (Test-Path -LiteralPath $outDir)) {
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
  }
  Set-Content -LiteralPath $OutJson -Value $jsonPretty -Encoding UTF8
  Write-Log ("Saved JSON summary to: {0}" -f $OutJson)
}

Write-Output ($summary | ConvertTo-Json -Depth 6 -Compress)
if ($firstWindowValues.Count -ne $Runs -or $ramTreeValues.Count -ne $Runs -or
  @($runResults | Where-Object {
    $_.first_useful_data_marks -ne 0 -or -not $_.zero_orphans_after_exit
  }).Count -ne 0) { exit 1 }
