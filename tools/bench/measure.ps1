<#
.SYNOPSIS
  Measures Harness Studio Windows 11 lightness and cold-start metrics across N runs.

.DESCRIPTION
  Windows PowerShell 5.1 compatible benchmark harness for Harness Studio release gates.
  Measures:
    - installer_bytes: exact byte size of the NSIS setup executable
    - clean_download_bytes: exact byte size of the clean release download artifact (downloadBootstrapper)
    - cold_start_ms: wall-clock ms from launching harness-studio.exe until perf.ndjson records first-useful-data
    - ram_tree_mb: WorkingSet64 sum (MiB) across the full process tree rooted at harness-studio.exe after idle wait

  Each run uses an isolated temporary HARNESS_STUDIO_DATA_DIR and HARNESS_STUDIO_PIPE so
  user data in %LOCALAPPDATA%\HarnessStudio is never modified.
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
  param([int]$RootPid)

  $allProcs = @(Get-CimInstance -ClassName Win32_Process | Select-Object ProcessId, ParentProcessId, Name, WorkingSetSize, PrivatePageCount)
  $childrenByParent = @{}
  $byId = @{}

  foreach ($p in $allProcs) {
    $procId = [int]$p.ProcessId
    $parentId = [int]$p.ParentProcessId
    $byId[$procId] = $p
    if (-not $childrenByParent.ContainsKey($parentId)) {
      $childrenByParent[$parentId] = New-Object System.Collections.ArrayList
    }
    [void]$childrenByParent[$parentId].Add($procId)
  }

  $visited = New-Object 'System.Collections.Generic.HashSet[int]'
  $queue = New-Object 'System.Collections.Generic.Queue[int]'
  $queue.Enqueue($RootPid)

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

    # Prefer System.Diagnostics.Process 64-bit counters when accessible
    try {
      $dotNetProc = Get-Process -Id $procId -ErrorAction Stop
      $wsBytes = [double]$dotNetProc.WorkingSet64
      $privBytes = [double]$dotNetProc.PrivateMemorySize64
    } catch {
      # Keep CIM values if process exited during inspection
    }

    $totalWorkingSetBytes += $wsBytes
    $totalPrivateBytes += $privBytes

    $rows += [PSCustomObject]@{
      pid             = $procId
      parent_pid      = [int]$wmiProc.ParentProcessId
      name            = [string]$wmiProc.Name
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

function Invoke-TaskKillSilent {
  param([int]$TargetPid)
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & taskkill /T /F /PID $TargetPid 2>$null | Out-Null
  } catch {
    # Ignore already-exited PIDs
  } finally {
    $ErrorActionPreference = $prevPref
  }
}

function Stop-ProcessTreeAndVerify {
  param(
    [int]$RootPid,
    [int[]]$KnownPids
  )

  # Terminate entire process tree via taskkill /T /F
  Invoke-TaskKillSilent -TargetPid $RootPid

  $allPidsToCheck = New-Object 'System.Collections.Generic.HashSet[int]'
  [void]$allPidsToCheck.Add($RootPid)
  if ($null -ne $KnownPids) {
    foreach ($kp in $KnownPids) {
      [void]$allPidsToCheck.Add([int]$kp)
    }
  }

  $deadline = (Get-Date).AddSeconds(6)
  $survivors = @()

  while ((Get-Date) -lt $deadline) {
    $survivors = @()
    foreach ($checkPid in $allPidsToCheck) {
      $proc = Get-Process -Id $checkPid -ErrorAction SilentlyContinue
      if ($null -ne $proc) {
        $survivors += $checkPid
        Invoke-TaskKillSilent -TargetPid $checkPid
      }
    }
    if ($survivors.Count -eq 0) {
      break
    }
    Start-Sleep -Milliseconds 150
  }

  return [PSCustomObject]@{
    clean          = ($survivors.Count -eq 0)
    remaining_pids = $survivors
  }
}

function Read-FirstUsefulDataMark {
  param([string]$PerfFilePath)
  if (-not (Test-Path -LiteralPath $PerfFilePath -PathType Leaf)) {
    return $null
  }
  try {
    $lines = Get-Content -LiteralPath $PerfFilePath -Encoding UTF8 -ErrorAction Stop
    foreach ($line in $lines) {
      if ([string]::IsNullOrWhiteSpace($line)) {
        continue
      }
      try {
        $parsed = $line | ConvertFrom-Json
        if ($null -ne $parsed -and $parsed.name -eq 'first-useful-data') {
          return $parsed
        }
      } catch {
        # Partial line still flushing; retry on next poll tick
      }
    }
  } catch {
    # File may be momentarily locked while appending
  }
  return $null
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

# With downloadBootstrapper on Windows 11 (WebView2 Evergreen preinstalled), clean download equals installer size.
$cleanDownloadBytes = $installerBytes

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
  $tempDataDir = Join-Path ([System.IO.Path]::GetTempPath()) ("hs-bench-run-" + $runIndex + "-" + $runToken)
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

  $proc = $null
  $treeSnapshot = $null
  $coldStartStatus = "timeout"
  $coldStartMs = $null
  $webviewMarkMs = $null
  $markTimestamp = $null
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
        $coldStartStatus = "exited_early"
        break
      }
      $mark = Read-FirstUsefulDataMark -PerfFilePath $perfFile
      if ($null -ne $mark) {
        $sw.Stop()
        $coldStartMs = [math]::Round($sw.Elapsed.TotalMilliseconds, 1)
        $webviewMarkMs = [math]::Round([double]$mark.ms, 1)
        $markTimestamp = [string]$mark.t
        $coldStartStatus = "observed"
        break
      }
      Start-Sleep -Milliseconds 25
    }

    if ($sw.IsRunning) {
      $sw.Stop()
    }

    Write-Log ("  Cold start : status={0}, wall={1} ms, webview_mark={2} ms" -f $coldStartStatus, $coldStartMs, $webviewMarkMs)

    if ($proc.HasExited) {
      Write-Log ("  WARNING    : Process exited before idle wait (exit code {0}); skipping {1}s idle sleep." -f $proc.ExitCode, $IdleSeconds)
    } else {
      Write-Log ("  Waiting {0}s idle before sampling full process tree RAM..." -f $IdleSeconds)
      Start-Sleep -Seconds $IdleSeconds

      $treeSnapshot = Get-ProcessTreeSnapshot -RootPid $proc.Id
      Write-Log ("  RAM tree   : {0:N2} MiB WorkingSet ({1:N2} MiB Private) across {2} processes" -f $treeSnapshot.ram_tree_mb, $treeSnapshot.ram_private_mb, $treeSnapshot.process_count)
      foreach ($p in $treeSnapshot.processes) {
        Write-Log ("    - {0} (PID {1}, PPID {2}): WS={3:N2} MiB, Private={4:N2} MiB" -f $p.name, $p.pid, $p.parent_pid, $p.working_set_mb, $p.private_mb)
      }
    }
  } finally {
    if ($null -ne $proc) {
      $knownPidSet = New-Object 'System.Collections.Generic.HashSet[int]'
      if ($null -ne $treeSnapshot) {
        foreach ($tp in $treeSnapshot.pids) {
          [void]$knownPidSet.Add([int]$tp)
        }
      }
      try {
        $freshSnapshot = Get-ProcessTreeSnapshot -RootPid $proc.Id
        if ($null -ne $freshSnapshot) {
          foreach ($fp in $freshSnapshot.pids) {
            [void]$knownPidSet.Add([int]$fp)
          }
        }
      } catch {
        # Best-effort descendant snapshot during teardown
      }
      $cleanupResult = Stop-ProcessTreeAndVerify -RootPid $proc.Id -KnownPids @($knownPidSet)
      Write-Log ("  Cleanup    : zero_orphans={0}" -f $cleanupResult.clean)
      $proc.Dispose()
    }

    if (-not $KeepTemp -and (Test-Path -LiteralPath $tempDataDir)) {
      Start-Sleep -Milliseconds 200
      try {
        Remove-Item -LiteralPath $tempDataDir -Recurse -Force -ErrorAction Stop
      } catch {
        Write-Log ("  WARNING    : Could not remove temp data dir {0}: {1}" -f $tempDataDir, $_.Exception.Message)
      }
    }
  }

  $runResults += [PSCustomObject]@{
    run                     = $runIndex
    installer_bytes         = $installerBytes
    clean_download_bytes    = $cleanDownloadBytes
    cold_start_status       = $coldStartStatus
    cold_start_ms           = $coldStartMs
    webview_mark_ms         = $webviewMarkMs
    mark_timestamp          = $markTimestamp
    ram_tree_mb             = if ($null -ne $treeSnapshot) { $treeSnapshot.ram_tree_mb } else { $null }
    ram_private_mb          = if ($null -ne $treeSnapshot) { $treeSnapshot.ram_private_mb } else { $null }
    process_count           = if ($null -ne $treeSnapshot) { $treeSnapshot.process_count } else { 0 }
    processes               = if ($null -ne $treeSnapshot) { $treeSnapshot.processes } else { @() }
    zero_orphans_after_exit = if ($null -ne $cleanupResult) { $cleanupResult.clean } else { $false }
  }

  if ($runIndex -lt $Runs) {
    Start-Sleep -Seconds 2
  }
}

$coldStartValues = @($runResults | Where-Object { $null -ne $_.cold_start_ms } | ForEach-Object { [double]$_.cold_start_ms })
$webviewMarkValues = @($runResults | Where-Object { $null -ne $_.webview_mark_ms } | ForEach-Object { [double]$_.webview_mark_ms })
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
    cold_start_timeout_seconds = $ColdStartTimeoutSeconds
    installer_path             = $resolvedInstaller
    installer_sha256           = $installerSha256
    app_exe_path               = $resolvedAppExe
  }
  medians = [PSCustomObject]@{
    installer_bytes      = $installerBytes
    installer_mb         = [math]::Round($installerBytes / 1MB, 2)
    clean_download_bytes = $cleanDownloadBytes
    clean_download_mb    = [math]::Round($cleanDownloadBytes / 1MB, 2)
    cold_start_ms        = Get-Median -Values $coldStartValues
    webview_mark_ms      = Get-Median -Values $webviewMarkValues
    ram_tree_mb          = Get-Median -Values $ramTreeValues
    ram_private_mb       = Get-Median -Values $ramPrivateValues
  }
  runs = $runResults
}

Write-Log ""
Write-Log "=== Summary (Medians across $Runs runs) ==="
$summaryTable = @(
  [PSCustomObject]@{ Metric = "installer_bytes";      Value = ("{0:N0} bytes ({1:N2} MiB)" -f $summary.medians.installer_bytes, $summary.medians.installer_mb) }
  [PSCustomObject]@{ Metric = "clean_download_bytes"; Value = ("{0:N0} bytes ({1:N2} MiB)" -f $summary.medians.clean_download_bytes, $summary.medians.clean_download_mb) }
  [PSCustomObject]@{ Metric = "cold_start_ms";        Value = ("{0} ms (webview_mark: {1} ms)" -f $summary.medians.cold_start_ms, $summary.medians.webview_mark_ms) }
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
