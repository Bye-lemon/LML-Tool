# Measures process resource usage. No network, settings changes or process termination.
[CmdletBinding(DefaultParameterSetName = 'Attach')]
param(
  [Parameter(Mandatory, ParameterSetName = 'Attach')][ValidateRange(1, 2147483647)][int]$ProcessId,
  [Parameter(Mandatory, ParameterSetName = 'Launch')][string]$ExecutablePath,
  [ValidateRange(1, 3600)][int]$DurationSeconds = 30,
  [ValidateRange(250, 10000)][int]$IntervalMilliseconds = 1000,
  [string]$Scenario = 'idle',
  [string]$OutputPath = "output/performance-$([DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')).json"
)
$ErrorActionPreference = 'Stop'
$destination = [IO.Path]::GetFullPath($OutputPath)
if (Test-Path -LiteralPath $destination) { throw 'Output exists; choose a new report path.' }
$startedAt = [DateTime]::UtcNow
$clock = [Diagnostics.Stopwatch]::StartNew()
if ($PSCmdlet.ParameterSetName -eq 'Launch') {
  $executable = (Resolve-Path -LiteralPath $ExecutablePath).Path
  if ([IO.Path]::GetExtension($executable) -ne '.exe') { throw 'ExecutablePath must reference a Windows .exe.' }
  $rootProcess = Start-Process -FilePath $executable -WorkingDirectory (Split-Path $executable) -WindowStyle Hidden -PassThru
  $ProcessId = $rootProcess.Id
} else {
  $rootProcess = Get-Process -Id $ProcessId
  $executable = $rootProcess.Path
}
$rootStartedAt = $rootProcess.StartTime.ToUniversalTime()
$known = @{}
$known[$ProcessId] = $rootStartedAt
$samples = [Collections.Generic.List[object]]::new()
$firstWindowMilliseconds = $null
$exitObserved = $false
$descendantSamplingAvailable = $true
while ($clock.Elapsed.TotalSeconds -lt $DurationSeconds) {
  $processes = @()
  if ($descendantSamplingAvailable) {
    try { $processes = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate) }
    catch {
      $descendantSamplingAvailable = $false
      Write-Warning 'Process-tree enumeration unavailable; this report measures only accessible known processes, not total application memory.'
    }
  }
  # Iteration finds descendants even when the CIM response is not parent-first.
  do {
    $added = $false
    foreach ($entry in $processes) {
      $entryId = [int]$entry.ProcessId
      $parentId = [int]$entry.ParentProcessId
      if (!$known.ContainsKey($entryId) -and $known.ContainsKey($parentId) -and $entry.CreationDate) {
        $created = $entry.CreationDate.ToUniversalTime()
        $liveParent = $processes | Where-Object { [int]$_.ProcessId -eq $parentId } | Select-Object -First 1
        if ($liveParent -and [Math]::Abs(($liveParent.CreationDate.ToUniversalTime() - $known[$parentId]).TotalMilliseconds) -lt 1 -and $created -ge $known[$parentId]) {
          $known[$entryId] = $created
          $added = $true
        }
      }
    }
  } while ($added)
  [long]$privateBytes = 0
  [long]$workingSetBytes = 0
  [double]$cpuSeconds = 0
  $liveIds = @()
  foreach ($entryId in @($known.Keys)) {
    $process = Get-Process -Id $entryId -ErrorAction SilentlyContinue
    if (!$process) { continue }
    try {
      if ([Math]::Abs(($process.StartTime.ToUniversalTime() - $known[$entryId]).TotalMilliseconds) -ge 1) { continue }
      $privateBytes += $process.PrivateMemorySize64
      $workingSetBytes += $process.WorkingSet64
      $cpuSeconds += $process.TotalProcessorTime.TotalSeconds
      $liveIds += $entryId
      if ($entryId -eq $ProcessId -and $null -eq $firstWindowMilliseconds -and $process.MainWindowHandle -ne 0) {
        $firstWindowMilliseconds = [Math]::Round($clock.Elapsed.TotalMilliseconds, 1)
      }
    } catch [InvalidOperationException] { continue }
  }
  $samples.Add([pscustomobject]@{
    elapsedMilliseconds = [Math]::Round($clock.Elapsed.TotalMilliseconds, 1)
    privateBytes = $privateBytes
    workingSetBytes = $workingSetBytes
    liveProcessCpuSeconds = $cpuSeconds
    processIds = $liveIds
  })
  if ($liveIds -notcontains $ProcessId) { $exitObserved = $true; break }
  Start-Sleep -Milliseconds $IntervalMilliseconds
}
$clock.Stop()
$report = [ordered]@{
  schemaVersion = 1
  scenario = $Scenario
  startedAtUtc = $startedAt.ToString('o')
  mode = $PSCmdlet.ParameterSetName
  executable = $executable
  executableSha256 = if ($executable -and (Test-Path -LiteralPath $executable)) { (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash } else { $null }
  osVersion = [Environment]::OSVersion.VersionString
  logicalProcessors = [Environment]::ProcessorCount
  intervalMilliseconds = $IntervalMilliseconds
  measuredMilliseconds = [Math]::Round($clock.Elapsed.TotalMilliseconds, 1)
  rootExitObserved = $exitObserved
  descendantSamplingAvailable = $descendantSamplingAvailable
  firstWindowObservedMilliseconds = $firstWindowMilliseconds
  sampledPeakPrivateBytes = ($samples | Measure-Object privateBytes -Maximum).Maximum
  sampledPeakWorkingSetBytes = ($samples | Measure-Object workingSetBytes -Maximum).Maximum
  notes = @(
    'First window observation is not time-to-interactive; attach mode is not a startup measurement.',
    'Sampling may miss short-lived processes and peaks; working sets may count shared pages more than once.',
    'CPU totals cover live processes in each sample and may decrease when a child exits.',
    'The harness never closes or kills the application; cold-cache state is not enforced.'
  )
  samples = $samples.ToArray()
}
$directory = Split-Path $destination
if (!(Test-Path -LiteralPath $directory)) { [IO.Directory]::CreateDirectory($directory) | Out-Null }
# CreateNew avoids overwriting a report created after the initial path check.
$stream = [IO.File]::Open($destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
try {
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($report | ConvertTo-Json -Depth 6))
  $stream.Write($bytes, 0, $bytes.Length)
} finally { $stream.Dispose() }
Write-Output $destination
