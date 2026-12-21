<#
  dsh-task-board — Windows 计划任务这一半。

  用法：
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File board.ps1 <op>
    <op> ∈ list | windows-op | windows-create
    需要参数的 op 从 stdin 读一个 JSON 对象。

  输出：一行 JSON（成功失败都在里面），退出码恒为 0，宿主统一解析。
  只碰「看起来是 DSH 建的」任务（名字/路径/动作里带 dsh|deepseek|harness），
  其余的连列都不列，避免误删用户自己的计划任务。
#>
param([string]$Op = 'list')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
try { [Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }

$script:Markers = 'dsh|deepseek|harness'

function Read-Request {
  $raw = ''
  try { $raw = [Console]::In.ReadToEnd() } catch { $raw = '' }
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  return ($raw | ConvertFrom-Json)
}

function Write-Result($value) {
  $json = ConvertTo-Json -InputObject $value -Depth 6 -Compress
  [Console]::Out.Write($json)
  [Console]::Out.Flush()
}

function Get-ActionText($task) {
  $parts = @()
  foreach ($a in @($task.Actions)) {
    if ($null -eq $a) { continue }
    $line = ('{0} {1}' -f [string]$a.Execute, [string]$a.Arguments).Trim()
    if ($line) { $parts += $line }
  }
  return ($parts -join ' ; ')
}

function Test-DshTask($task) {
  $text = ('{0}{1} {2}' -f [string]$task.TaskPath, [string]$task.TaskName, (Get-ActionText $task))
  return ($text -match $script:Markers)
}

function Format-Date($value) {
  if ($null -eq $value) { return '' }
  try {
    $d = [datetime]$value
    if ($d.Year -lt 2000) { return '' }
    return $d.ToString('yyyy-MM-dd HH:mm:ss')
  } catch { return '' }
}

function Get-TriggerText($task) {
  $out = @()
  foreach ($t in @($task.Triggers)) {
    if ($null -eq $t) { continue }
    $kind = ''
    try { $kind = [string]$t.CimClass.CimClassName } catch { $kind = '' }
    $start = ''
    try { if ($t.StartBoundary) { $start = Format-Date ([datetime]$t.StartBoundary) } } catch { $start = [string]$t.StartBoundary }
    switch ($kind) {
      'MSFT_TaskTimeTrigger' {
        $line = if ($start) { "一次性 $start" } else { '一次性' }
        try { if ($t.Repetition -and $t.Repetition.Interval) { $line = "$line / 每 $($t.Repetition.Interval)" } } catch { }
        $out += $line
      }
      'MSFT_TaskDailyTrigger' { $out += "每天 $start" }
      'MSFT_TaskWeeklyTrigger' { $out += "每周 $start" }
      'MSFT_TaskLogonTrigger' { $out += '登录时' }
      'MSFT_TaskBootTrigger' { $out += '开机时' }
      default {
        if ($kind) { $out += ($kind -replace '^MSFT_Task', '' -replace 'Trigger$', '') }
        else { $out += '未知触发器' }
      }
    }
  }
  if ($out.Count -eq 0) { return '无触发器' }
  return ($out -join ' | ')
}

function ConvertTo-Row($task) {
  $info = $null
  try { $info = Get-ScheduledTaskInfo -TaskName $task.TaskName -TaskPath $task.TaskPath } catch { }
  $next = ''; $last = ''; $result = ''
  if ($info) {
    $next = Format-Date $info.NextRunTime
    $last = Format-Date $info.LastRunTime
    $result = [string]$info.LastTaskResult
  }
  $hidden = $false
  try { $hidden = [bool]$task.Settings.Hidden } catch { }
  return [pscustomobject]@{
    path       = [string]$task.TaskPath
    name       = [string]$task.TaskName
    fullName   = ('{0}{1}' -f [string]$task.TaskPath, [string]$task.TaskName)
    state      = [string]$task.State
    hidden     = $hidden
    action     = Get-ActionText $task
    trigger    = Get-TriggerText $task
    nextRun    = $next
    lastRun    = $last
    lastResult = $result
    author     = [string]$task.Author
  }
}

try {
  switch ($Op) {

    'list' {
      $rows = @()
      foreach ($task in @(Get-ScheduledTask -ErrorAction SilentlyContinue)) {
        if ($null -eq $task) { continue }
        try { if ([string]$task.TaskPath -like '\Microsoft*') { continue } } catch { }
        if (-not (Test-DshTask $task)) { continue }
        try { $rows += ConvertTo-Row $task } catch { }
      }
      Write-Result @($rows)
    }

    'windows-op' {
      $req = Read-Request
      if ($null -eq $req) { throw '缺少请求体' }
      $name = [string]$req.name
      $path = [string]$req.path
      if (-not $path) { $path = '\' }
      if (-not $name) { throw '缺少任务名' }
      $task = Get-ScheduledTask -TaskName $name -TaskPath $path -ErrorAction Stop
      if (-not (Test-DshTask $task)) { throw '这个任务不像是 DSH 建的，拒绝操作' }
      $message = ''
      switch ([string]$req.op) {
        'run' { Start-ScheduledTask -TaskName $name -TaskPath $path; $message = '已发起运行' }
        'enable' { Enable-ScheduledTask -TaskName $name -TaskPath $path | Out-Null; $message = '已启用' }
        'disable' { Disable-ScheduledTask -TaskName $name -TaskPath $path | Out-Null; $message = '已停用' }
        'delete' { Unregister-ScheduledTask -TaskName $name -TaskPath $path -Confirm:$false; $message = '已删除' }
        'harden' {
          # 把一条已经存在的任务改成静默：动作里补 -WindowStyle Hidden，任务标 Hidden。
          $actions = @($task.Actions)
          if ($actions.Count -eq 0) { throw '这个任务没有动作，改不了' }
          $first = $actions[0]
          $exe = [string]$first.Execute
          $arg = [string]$first.Arguments
          if ($arg -notmatch '-WindowStyle\s+Hidden' -and $exe -match '(?i)powershell|pwsh') {
            $arg = ('-WindowStyle Hidden ' + $arg).Trim()
          }
          $actionParams = @{ Execute = $exe; Argument = $arg }
          $workDir = [string]$first.WorkingDirectory
          if ($workDir) { $actionParams['WorkingDirectory'] = $workDir }
          $newAction = New-ScheduledTaskAction @actionParams
          $settings = $task.Settings
          $settings.Hidden = $true
          Set-ScheduledTask -TaskName $name -TaskPath $path -Action $newAction -Settings $settings | Out-Null
          $message = '已改成静默（-WindowStyle Hidden + 任务隐藏）'
        }
        default { throw "未知操作: $($req.op)" }
      }
      $after = $null
      if ([string]$req.op -ne 'delete') {
        try { $after = ConvertTo-Row (Get-ScheduledTask -TaskName $name -TaskPath $path -ErrorAction Stop) } catch { }
      }
      Write-Result ([pscustomobject]@{ ok = $true; message = $message; task = $after })
    }

    'windows-create' {
      $req = Read-Request
      if ($null -eq $req) { throw '缺少请求体' }
      $name = [string]$req.name
      if ([string]::IsNullOrWhiteSpace($name)) { throw '缺少任务名' }
      if ($name.Length -gt 180) { throw '任务名太长（上限 180 字）' }
      $taskPath = [string]$req.taskPath
      if (-not $taskPath) { $taskPath = '\dsh-board\' }
      if (-not $taskPath.StartsWith('\')) { $taskPath = '\' + $taskPath }
      if (-not $taskPath.EndsWith('\')) { $taskPath = $taskPath + '\' }

      $scriptPath = [string]$req.scriptPath
      if ([string]::IsNullOrWhiteSpace($scriptPath)) { throw '缺少 scriptPath' }
      if (-not (Test-Path -LiteralPath $scriptPath)) { throw "脚本文件不存在: $scriptPath" }

      $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
      $quiet = ($req.hidden -ne $false)
      $arg = if ($quiet) {
        ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"' -f $scriptPath)
      }
      else {
        ('-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $scriptPath)
      }
      $action = New-ScheduledTaskAction -Execute $psExe -Argument $arg

      $trigger = $null
      $culture = [System.Globalization.CultureInfo]::InvariantCulture
      switch ([string]$req.kind) {
        'once' {
          $at = [datetime]::Parse([string]$req.at, $culture)
          if ($at -le (Get-Date)) { throw '这个时间已经过去了（一次性任务的触发时间必须在将来）' }
          $trigger = New-ScheduledTaskTrigger -Once -At $at
        }
        'daily' {
          $at = [datetime]::Parse([string]$req.time, $culture)
          $trigger = New-ScheduledTaskTrigger -Daily -At $at
        }
        'every' {
          $minutes = 0
          [void][int]::TryParse([string]$req.everyMinutes, [ref]$minutes)
          if ($minutes -lt 1) { throw '间隔至少 1 分钟' }
          if ($minutes -gt 1440) { throw '间隔最多 1440 分钟' }
          $trigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes $minutes)
        }
        default { throw "未知触发器类型: $($req.kind)" }
      }

      $userId = ('{0}\{1}' -f $env:USERDOMAIN, $env:USERNAME)
      $principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
      $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
      if ($req.hidden -ne $false) { $settings.Hidden = $true }

      $description = [string]$req.description
      if (-not $description) { $description = '由 DSH 定时任务面板创建' }

      try { New-ScheduledTaskFolder -TaskPath $taskPath -ErrorAction Stop | Out-Null } catch { }

      Register-ScheduledTask -TaskName $name -TaskPath $taskPath -Action $action -Trigger $trigger `
        -Principal $principal -Settings $settings -Description $description -Force | Out-Null

      $created = ConvertTo-Row (Get-ScheduledTask -TaskName $name -TaskPath $taskPath -ErrorAction Stop)
      Write-Result ([pscustomobject]@{ ok = $true; message = '已创建'; task = $created })
    }

    default { throw "未知 op: $Op" }
  }
}
catch {
  Write-Result ([pscustomobject]@{ ok = $false; error = [string]$_.Exception.Message })
}