<#
.SYNOPSIS
测量语音悬浮窗应用（lml-tool-desktop）的 WebView2 子进程内存，并支持隐藏/显示两态对比。

.DESCRIPTION
按父进程关系从 lml-tool-desktop 出发，递归找出全部 msedgewebview2 后代进程（含浏览器进程、渲染进程、GPU 进程等），
报告每个 PID 的 WorkingSet64（工作集）与 PrivateMemorySize64（私有内存）以及合计。

本脚本只读取进程与窗口状态，不修改任何业务配置、不发送快捷键、不启动/结束/重启任何进程。

模式：
  snapshot（默认） 打印一次进程明细与合计，并说明悬浮窗窗口当前是可见、隐藏还是尚未创建。
  watch            按间隔连续打印采样行，适合手动展示/隐藏悬浮窗时观察。
  measure          在观察时长内反复采样，按悬浮窗窗口（标题“语音输入状态”）是否可见自动归类为“显示/隐藏”，
                   丢弃状态切换后 SettleMilliseconds 内的过渡采样，最后输出两态的平均/最小/最大以及差值。

.PARAMETER Mode
snapshot、watch 或 measure，默认 snapshot。

.PARAMETER ProcessName
根进程名，默认 lml-tool-desktop（可带或不带 .exe）。

.PARAMETER ProcessId
可选：只统计指定 PID 的根进程。默认自动查找全部 lml-tool-desktop 进程。

.PARAMETER WebViewProcessName
要统计的 WebView2 子进程名，默认 msedgewebview2（可带或不带 .exe）。

.PARAMETER OverlayWindowTitle
悬浮窗窗口标题，默认“语音输入状态”（与 src-tauri/src/voice_input/overlay.rs 的 builder.title 一致）。

.PARAMETER DurationSeconds
watch / measure 的观察时长（秒），默认 20。

.PARAMETER IntervalMilliseconds
watch / measure 的采样间隔（毫秒），默认 250。

.PARAMETER SettleMilliseconds
measure 模式下悬浮窗可见性切换后的稳定等待（毫秒），此窗口内的过渡采样不计入统计，默认 500。

.PARAMETER AsJson
输出纯 JSON（不含表格文字），便于二次处理。

.EXAMPLE
# 快照：打印当前所有 msedgewebview2 后代的 PID、工作集、私有内存和合计
pwsh -NoProfile -File scripts/voice-overlay-memory.ps1

.EXAMPLE
# 实测：先启动应用并保持运行；运行下面的命令后，在观察期内按住 Alt 说一小段话再松开，
# 让悬浮窗显示数秒（正在聆听/正在转写/输入事件已发送等），其余时间保持隐藏。
pwsh -NoProfile -File scripts/voice-overlay-memory.ps1 -Mode measure -DurationSeconds 30

.EXAMPLE
# 手动观察：另开终端展示/隐藏悬浮窗，同时在本命令输出中查看各时刻内存
pwsh -NoProfile -File scripts/voice-overlay-memory.ps1 -Mode watch -DurationSeconds 15 -IntervalMilliseconds 500

.EXAMPLE
# 纯 JSON 输出
pwsh -NoProfile -File scripts/voice-overlay-memory.ps1 -Mode snapshot -AsJson
#>
[CmdletBinding()]
param(
  [ValidateSet('snapshot', 'watch', 'measure')]
  [string]$Mode = 'snapshot',
  [string]$ProcessName = 'lml-tool-desktop',
  [ValidateRange(0, 2147483647)]
  [int]$ProcessId = 0,
  [string]$WebViewProcessName = 'msedgewebview2',
  [string]$OverlayWindowTitle = '语音输入状态',
  [ValidateRange(2, 600)]
  [int]$DurationSeconds = 20,
  [ValidateRange(50, 10000)]
  [int]$IntervalMilliseconds = 250,
  [ValidateRange(0, 5000)]
  [int]$SettleMilliseconds = 500,
  [switch]$AsJson
)

$ErrorActionPreference = 'Stop'
$ProcessName = ($ProcessName -replace '\.exe$', '')
$WebViewProcessName = ($WebViewProcessName -replace '\.exe$', '')

if (-not ('VoiceOverlayMemory.NativeMethods' -as [type])) {
  # 只读枚举顶层窗口，用于判断语音悬浮窗当前是否可见；不调用任何会改变窗口状态的 API。
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace VoiceOverlayMemory {
  public sealed class WindowInfo {
    public long Handle { get; set; }
    public uint ProcessId { get; set; }
    public bool Visible { get; set; }
    public string Title { get; set; }
  }

  public static class NativeMethods {
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);

    public static WindowInfo[] GetWindows() {
      var windows = new List<WindowInfo>();
      EnumWindows(delegate(IntPtr handle, IntPtr lParam) {
        uint pid;
        GetWindowThreadProcessId(handle, out pid);
        int length = GetWindowTextLength(handle);
        var buffer = new StringBuilder(length + 1);
        GetWindowText(handle, buffer, buffer.Capacity);
        windows.Add(new WindowInfo {
          Handle = handle.ToInt64(),
          ProcessId = pid,
          Visible = IsWindowVisible(handle),
          Title = buffer.ToString()
        });
        return true;
      }, IntPtr.Zero);
      return windows.ToArray();
    }
  }
}
'@
}

function Get-RootProcessIds {
  if ($ProcessId -gt 0) {
    $root = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $root) { throw "找不到进程 PID $ProcessId。" }
    if ($root.ProcessName -ine $ProcessName -and -not $AsJson) {
      Write-Warning "PID $ProcessId 的进程名是 $($root.ProcessName)，不是 $ProcessName；仍按指定 PID 采样。"
    }
    return @($ProcessId)
  }
  $roots = @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue)
  if ($roots.Count -eq 0) {
    throw "找不到 $ProcessName 进程，请先启动应用后再运行本脚本。"
  }
  return @($roots | ForEach-Object { [int]$_.Id })
}

function Get-OverlaySample {
  param([int[]]$RootIds)

  # 每轮重新按父进程关系遍历，覆盖 msedgewebview2 的多级后代（浏览器进程 → 渲染/GPU/工具进程）。
  $cim = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name)
  $childrenByParent = @{}
  foreach ($entry in $cim) {
    $parentId = [int]$entry.ParentProcessId
    if (-not $childrenByParent.ContainsKey($parentId)) {
      $childrenByParent[$parentId] = [Collections.Generic.List[object]]::new()
    }
    $childrenByParent[$parentId].Add($entry)
  }

  $queue = [Collections.Generic.Queue[int]]::new()
  $seen = [Collections.Generic.HashSet[int]]::new()
  foreach ($rootId in $RootIds) {
    if ($seen.Add($rootId)) { $queue.Enqueue($rootId) }
  }
  $matched = [Collections.Generic.List[object]]::new()
  while ($queue.Count -gt 0) {
    $current = $queue.Dequeue()
    if (-not $childrenByParent.ContainsKey($current)) { continue }
    foreach ($child in $childrenByParent[$current]) {
      $childId = [int]$child.ProcessId
      if (-not $seen.Add($childId)) { continue }
      if (([IO.Path]::GetFileNameWithoutExtension($child.Name)) -ieq $WebViewProcessName) {
        $process = Get-Process -Id $childId -ErrorAction SilentlyContinue
        if ($process) {
          try {
            $workingSet = [long]$process.WorkingSet64
            $privateBytes = [long]$process.PrivateMemorySize64
            $matched.Add([pscustomobject]@{
              pid = $childId
              parentPid = [int]$child.ParentProcessId
              workingSetBytes = $workingSet
              workingSetMB = [math]::Round($workingSet / 1MB, 2)
              privateBytes = $privateBytes
              privateMemoryMB = [math]::Round($privateBytes / 1MB, 2)
            })
          } catch [InvalidOperationException] {
            # 进程在读取属性前退出，忽略即可。
          }
        }
      }
      # 非 msedgewebview2 的子进程也继续向下找，避免中间层导致漏算。
      $queue.Enqueue($childId)
    }
  }

  $processes = @($matched | Sort-Object pid)
  [long]$totalWorkingSet = 0
  [long]$totalPrivate = 0
  foreach ($item in $processes) {
    $totalWorkingSet += $item.workingSetBytes
    $totalPrivate += $item.privateBytes
  }

  $windows = @([VoiceOverlayMemory.NativeMethods]::GetWindows() | Where-Object {
    ($RootIds -contains [int]$_.ProcessId) -and ($_.Title -eq $OverlayWindowTitle)
  })
  $overlayVisible = @($windows | Where-Object { $_.Visible }).Count -gt 0

  [pscustomobject]@{
    timestamp = [DateTime]::Now.ToString('o')
    rootProcessIds = @($RootIds)
    webViewProcessName = $WebViewProcessName
    overlayWindowTitle = $OverlayWindowTitle
    overlayWindowFound = $windows.Count -gt 0
    overlayVisible = $overlayVisible
    processCount = $processes.Count
    totalWorkingSetBytes = $totalWorkingSet
    totalWorkingSetMB = [math]::Round($totalWorkingSet / 1MB, 2)
    totalPrivateBytes = $totalPrivate
    totalPrivateMB = [math]::Round($totalPrivate / 1MB, 2)
    processes = $processes
  }
}

function Get-OverlayStateLabel {
  param($Sample)
  if ($Sample.overlayVisible) { return '显示' }
  if ($Sample.overlayWindowFound) { return '隐藏' }
  return '未找到窗口'
}

function Get-StateSummary {
  param([string]$State, $Records)
  $items = @($Records | Where-Object { $_.state -eq $State })
  if ($items.Count -eq 0) { return $null }
  $workingSet = @($items | ForEach-Object { [long]$_.totalWorkingSetBytes })
  $privateMemory = @($items | ForEach-Object { [long]$_.totalPrivateBytes })
  $wsStats = $workingSet | Measure-Object -Average -Minimum -Maximum
  $prStats = $privateMemory | Measure-Object -Average -Minimum -Maximum
  $countStats = $items | Measure-Object -Property processCount -Average
  [pscustomobject]@{
    state = $State
    sampleCount = $items.Count
    averageProcessCount = [math]::Round([double]$countStats.Average, 2)
    workingSet = [pscustomobject]@{
      averageBytes = [long][math]::Round([double]$wsStats.Average)
      minBytes = [long]$wsStats.Minimum
      maxBytes = [long]$wsStats.Maximum
      averageMB = [math]::Round([double]$wsStats.Average / 1MB, 2)
      minMB = [math]::Round([double]$wsStats.Minimum / 1MB, 2)
      maxMB = [math]::Round([double]$wsStats.Maximum / 1MB, 2)
    }
    privateMemory = [pscustomobject]@{
      averageBytes = [long][math]::Round([double]$prStats.Average)
      minBytes = [long]$prStats.Minimum
      maxBytes = [long]$prStats.Maximum
      averageMB = [math]::Round([double]$prStats.Average / 1MB, 2)
      minMB = [math]::Round([double]$prStats.Minimum / 1MB, 2)
      maxMB = [math]::Round([double]$prStats.Maximum / 1MB, 2)
    }
  }
}

function Invoke-Snapshot {
  $rootIds = @(Get-RootProcessIds)
  $sample = Get-OverlaySample -RootIds $rootIds
  if ($AsJson) {
    $sample | ConvertTo-Json -Depth 8
    return
  }
  Write-Output "采样时间：$($sample.timestamp)"
  Write-Output "根进程：$ProcessName（PID $($rootIds -join ', ')）"
  if ($sample.processCount -eq 0) {
    Write-Output "未找到 $ProcessName 的 $WebViewProcessName 后代进程。"
  } else {
    $rows = @($sample.processes | ForEach-Object {
      [pscustomobject]@{
        'PID' = $_.pid
        '父PID' = $_.parentPid
        '工作集 WorkingSet64 (MB)' = $_.workingSetMB
        '私有内存 PrivateMemorySize64 (MB)' = $_.privateMemoryMB
      }
    })
    ($rows | Format-Table -AutoSize | Out-String).TrimEnd() | Write-Output
    $line = "合计：{0} 个 {1} 进程；WorkingSet64 = {2:N2} MB（{3} 字节）；PrivateMemorySize64 = {4:N2} MB（{5} 字节）" -f $sample.processCount, $WebViewProcessName, $sample.totalWorkingSetMB, $sample.totalWorkingSetBytes, $sample.totalPrivateMB, $sample.totalPrivateBytes
    Write-Output $line
  }
  $state = Get-OverlayStateLabel -Sample $sample
  Write-Output "悬浮窗窗口（标题「$OverlayWindowTitle」）：$state"
}

function Invoke-Watch {
  $rootIds = @(Get-RootProcessIds)
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $samples = [Collections.Generic.List[object]]::new()
  while ($clock.Elapsed.TotalSeconds -lt $DurationSeconds) {
    $started = $clock.Elapsed.TotalMilliseconds
    $sample = Get-OverlaySample -RootIds $rootIds
    $state = if ($sample.overlayVisible) { 'shown' } else { 'hidden' }
    $record = [pscustomobject]@{
      elapsedMilliseconds = [math]::Round($started, 0)
      state = $state
      overlayWindowFound = $sample.overlayWindowFound
      processCount = $sample.processCount
      totalWorkingSetBytes = $sample.totalWorkingSetBytes
      totalWorkingSetMB = $sample.totalWorkingSetMB
      totalPrivateBytes = $sample.totalPrivateBytes
      totalPrivateMB = $sample.totalPrivateMB
    }
    $samples.Add($record)
    if (-not $AsJson) {
      $label = if ($state -eq 'shown') { '显示' } elseif ($sample.overlayWindowFound) { '隐藏' } else { '未找到窗口' }
      $line = "[{0,6:N0} ms] 悬浮窗={1}  进程数={2}  合计工作集={3,7:N2} MB  合计私有={4,7:N2} MB" -f $record.elapsedMilliseconds, $label, $record.processCount, $record.totalWorkingSetMB, $record.totalPrivateMB
      Write-Output $line
    }
    $remaining = $IntervalMilliseconds - ($clock.Elapsed.TotalMilliseconds - $started)
    if ($remaining -gt 0) { Start-Sleep -Milliseconds ([int][math]::Round($remaining)) }
  }
  $clock.Stop()
  if ($AsJson) {
    [pscustomobject]@{
      schemaVersion = 1
      mode = 'watch'
      startedAt = $script:startedAt
      durationSeconds = $DurationSeconds
      intervalMilliseconds = $IntervalMilliseconds
      rootProcessIds = @($rootIds)
      samples = $samples.ToArray()
    } | ConvertTo-Json -Depth 8
  }
}

function Invoke-Measure {
  $rootIds = @(Get-RootProcessIds)
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $allSamples = [Collections.Generic.List[object]]::new()
  $settledSamples = [Collections.Generic.List[object]]::new()
  $observedStates = [Collections.Generic.HashSet[string]]::new()
  $currentState = $null
  $stateSinceMs = 0.0
  $rootExited = $false

  while ($clock.Elapsed.TotalSeconds -lt $DurationSeconds) {
    $started = $clock.Elapsed.TotalMilliseconds
    $aliveRoots = @($rootIds | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
    if ($aliveRoots.Count -eq 0) {
      $rootExited = $true
      break
    }
    $sample = Get-OverlaySample -RootIds $rootIds
    $state = if ($sample.overlayVisible) { 'shown' } else { 'hidden' }
    [void]$observedStates.Add($state)
    if ($state -ne $currentState) {
      $currentState = $state
      $stateSinceMs = $started
      # 首个采样没有“切换过渡”，立即计入；只有后续的状态切换才需要等待 SettleMilliseconds。
      if ($allSamples.Count -eq 0) { $stateSinceMs = $started - $SettleMilliseconds }
    }
    $settled = ($started - $stateSinceMs) -ge $SettleMilliseconds
    $record = [pscustomobject]@{
      elapsedMilliseconds = [math]::Round($started, 0)
      state = $state
      settled = $settled
      overlayWindowFound = $sample.overlayWindowFound
      processCount = $sample.processCount
      totalWorkingSetBytes = $sample.totalWorkingSetBytes
      totalPrivateBytes = $sample.totalPrivateBytes
      timestamp = $sample.timestamp
    }
    $allSamples.Add($record)
    if ($settled) { $settledSamples.Add($record) }
    if (-not $AsJson) {
      $label = if ($state -eq 'shown') { '显示' } elseif ($sample.overlayWindowFound) { '隐藏' } else { '未找到窗口' }
      $mark = if ($settled) { '计入' } else { '过渡' }
      $line = "[{0,6:N0} ms] 悬浮窗={1}（{2}）  进程数={3}  合计工作集={4,7:N2} MB  合计私有={5,7:N2} MB" -f $record.elapsedMilliseconds, $label, $mark, $sample.processCount, $sample.totalWorkingSetMB, $sample.totalPrivateMB
      Write-Output $line
    }
    $remaining = $IntervalMilliseconds - ($clock.Elapsed.TotalMilliseconds - $started)
    if ($remaining -gt 0) { Start-Sleep -Milliseconds ([int][math]::Round($remaining)) }
  }
  $clock.Stop()

  $records = $settledSamples.ToArray()
  $hidden = Get-StateSummary -State 'hidden' -Records $records
  $shown = Get-StateSummary -State 'shown' -Records $records
  $delta = $null
  if ($hidden -and $shown) {
    $delta = [pscustomobject]@{
      note = '显示减隐藏；正数表示显示悬浮窗时更高'
      workingSetAverageDeltaBytes = $shown.workingSet.averageBytes - $hidden.workingSet.averageBytes
      workingSetAverageDeltaMB = [math]::Round(($shown.workingSet.averageBytes - $hidden.workingSet.averageBytes) / 1MB, 2)
      privateMemoryAverageDeltaBytes = $shown.privateMemory.averageBytes - $hidden.privateMemory.averageBytes
      privateMemoryAverageDeltaMB = [math]::Round(($shown.privateMemory.averageBytes - $hidden.privateMemory.averageBytes) / 1MB, 2)
    }
  }
  $warnings = @()
  if (-not $shown) { $warnings += "未采集到悬浮窗显示的稳定样本（窗口标题「$OverlayWindowTitle」）；无法计算显示态与差值。请在观察期内按住 Alt 说一小段话再松开，让悬浮窗保持可见超过 $SettleMilliseconds ms。" }
  if (-not $hidden) { $warnings += '未采集到悬浮窗隐藏的稳定样本；无法计算隐藏态与差值。请在观察期内留出不显示悬浮窗的时间。' }
  if ($rootExited) { $warnings += "$ProcessName 在测量期间退出，测量提前结束。" }
  $result = [pscustomobject]@{
    schemaVersion = 1
    mode = 'measure'
    startedAt = $script:startedAt
    durationSeconds = $DurationSeconds
    intervalMilliseconds = $IntervalMilliseconds
    settleMilliseconds = $SettleMilliseconds
    rootProcessIds = @($rootIds)
    overlayWindowTitle = $OverlayWindowTitle
    observedBothStates = [bool]($hidden -and $shown)
    hidden = $hidden
    shown = $shown
    shownMinusHidden = $delta
    rootExitedDuringMeasurement = $rootExited
    warnings = $warnings
    samples = $allSamples.ToArray()
  }

  if ($AsJson) {
    $result | ConvertTo-Json -Depth 10
    return
  }
  Write-Output ''
  Write-Output "两态汇总（仅统计切换稳定后的样本；单位 MB）："
  $summaryRows = @()
  foreach ($entry in @($hidden, $shown)) {
    if (-not $entry) { continue }
    $summaryRows += [pscustomobject]@{
      '状态' = if ($entry.state -eq 'shown') { '显示' } else { '隐藏' }
      '采样数' = $entry.sampleCount
      '平均进程数' = $entry.averageProcessCount
      '工作集平均' = $entry.workingSet.averageMB
      '工作集最小' = $entry.workingSet.minMB
      '工作集最大' = $entry.workingSet.maxMB
      '私有内存平均' = $entry.privateMemory.averageMB
      '私有内存最小' = $entry.privateMemory.minMB
      '私有内存最大' = $entry.privateMemory.maxMB
    }
  }
  if ($summaryRows.Count -gt 0) {
    ($summaryRows | Format-Table -AutoSize | Out-String).TrimEnd() | Write-Output
  }
  if ($hidden) {
    $line = "隐藏态合计（平均）：WorkingSet64 = {0:N2} MB，PrivateMemorySize64 = {1:N2} MB" -f $hidden.workingSet.averageMB, $hidden.privateMemory.averageMB
    Write-Output $line
  }
  if ($shown) {
    $line = "显示态合计（平均）：WorkingSet64 = {0:N2} MB，PrivateMemorySize64 = {1:N2} MB" -f $shown.workingSet.averageMB, $shown.privateMemory.averageMB
    Write-Output $line
  }
  if ($delta) {
    $line = "显示 - 隐藏（平均）：WorkingSet64 {0:+0.00;-0.00;0.00} MB，PrivateMemorySize64 {1:+0.00;-0.00;0.00} MB" -f $delta.workingSetAverageDeltaMB, $delta.privateMemoryAverageDeltaMB
    Write-Output $line
  }
  foreach ($warning in $warnings) { Write-Warning $warning }
}

$script:startedAt = [DateTime]::Now.ToString('o')

switch ($Mode) {
  'snapshot' { Invoke-Snapshot }
  'watch' { Invoke-Watch }
  'measure' { Invoke-Measure }
}
