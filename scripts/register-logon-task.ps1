<#
 ログオン時に start-at-logon.ps1 を実行するタスク スケジューラのタスクを登録する (現在のユーザー、管理者権限不要)。
 使い方: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\register-logon-task.ps1
#>
param(
  [string]$TaskName = "slack-connector-bridge",
  [string]$Worktree = ""
)
$ErrorActionPreference = "Stop"
$script = Join-Path $PSScriptRoot "start-at-logon.ps1"
$argList = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
if ($Worktree) { $argList += " -Worktree `"$Worktree`"" }
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $argList
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description "Slack bridge を Orca の端末で起動する" -Force | Out-Null
Write-Host "登録しました: $TaskName (ログオン時に $script を実行)"
