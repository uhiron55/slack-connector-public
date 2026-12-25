<# タスク スケジューラから登録を解除する。 #>
param([string]$TaskName = "slack-connector-bridge")
$ErrorActionPreference = "Stop"
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host "解除しました: $TaskName"
