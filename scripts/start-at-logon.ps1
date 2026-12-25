<#
 Windows ログオン時に、Orca の起動を待ってから Orca の端末でブリッジ群 (npm run start:all) を起動する。
 ブリッジは Orca の端末の中で動かす必要がある (外からは no_active_sender_terminal) ため、orca terminal create を使う。
 タスク スケジューラから呼ぶ想定 (register-logon-task.ps1)。トークンは扱わない。
#>
param(
  [string]$RepoPath = (Split-Path -Parent $PSScriptRoot),
  [string]$Worktree = "",                 # 既定: path:<RepoPath> (Orca に登録済みのリポジトリ/ワークツリーであること)
  [string]$Title = "slack-bridge",
  [string]$Command = "npm run start:all",
  [string]$OrcaCli = "",                  # 既定: $env:ORCA_CLI -> PATH -> 既知のインストール先の順に探す
  [int]$TimeoutMinutes = 15,
  [switch]$NoPathRefresh                  # レジストリから PATH を再読込しない (テスト用)
)
$ErrorActionPreference = "Stop"
if (-not $Worktree) { $Worktree = "path:$RepoPath" }

$logDir = Join-Path $env:LOCALAPPDATA "slack-connector"
New-Item -ItemType Directory -Force $logDir | Out-Null
$logFile = Join-Path $logDir "logon.log"
function Write-Log([string]$m) { Add-Content -Path $logFile -Value ("{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $m) }

# タスク スケジューラの縮小 PATH では orca が見つからないことがあるため、複数の場所から解決する
function Resolve-OrcaCli {
  $names = @()
  if ($OrcaCli) { $names += $OrcaCli }
  if ($env:ORCA_CLI) { $names += $env:ORCA_CLI }
  $names += "orca"
  foreach ($n in $names) {
    $c = Get-Command $n -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
  }
  if (-not $NoPathRefresh) {
    $reg = @([Environment]::GetEnvironmentVariable("Path", "Machine"), [Environment]::GetEnvironmentVariable("Path", "User")) -join ";"
    $env:Path = "$env:Path;$reg"
    $c = Get-Command "orca" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
  }
  $roots = @($env:LOCALAPPDATA, $env:ProgramFiles) | Where-Object { $_ }
  foreach ($root in $roots) {
    foreach ($rel in @("Programs\orca\resources\bin", "Orca\resources\bin", "orca\resources\bin")) {
      foreach ($exe in @("orca.exe", "orca.cmd")) {
        $p = Join-Path (Join-Path $root $rel) $exe
        if (Test-Path -LiteralPath $p) { return $p }
      }
    }
  }
  return $null
}

function Get-OrcaJson([string[]]$OrcaArgs) {
  try {
    $out = & $OrcaCli @OrcaArgs 2>$null | Out-String
    if ($LASTEXITCODE -ne 0) { return $null }
    return $out | ConvertFrom-Json
  } catch { return $null }
}

$OrcaCli = Resolve-OrcaCli
if (-not $OrcaCli) {
  Write-Log "orca CLI が見つかりません (PATH と既知のインストール先を確認済み)。-OrcaCli または環境変数 ORCA_CLI に orca.exe のフルパスを指定してください"
  exit 2
}
Write-Log "orca CLI: $OrcaCli"
Write-Log "Orca の起動を待ちます (最大 $TimeoutMinutes 分)"
$deadline = (Get-Date).AddMinutes($TimeoutMinutes)
$ready = $false
while ((Get-Date) -lt $deadline) {
  $s = Get-OrcaJson @("status", "--json")
  if ($s -and $s.ok -and $s.result.runtime.state -eq "ready" -and $s.result.runtime.reachable) { $ready = $true; break }
  Start-Sleep -Seconds 10
}
if (-not $ready) { Write-Log "タイムアウト: Orca が起動しませんでした (orca CLI: $OrcaCli)。Orca が起動してログイン済みか確認してください"; exit 1 }
Start-Sleep -Seconds 5   # 起動直後の UI 初期化待ち

# 既に同名の端末が動いていれば何もしない (二重起動は supervisor のロックでも防がれる)
$list = Get-OrcaJson @("terminal", "list", "--json")
if ($list -and $list.result.terminals) {
  $existing = @($list.result.terminals | Where-Object { $_.title -eq $Title -and $_.connected })
  if ($existing.Count -gt 0) { Write-Log "端末 '$Title' は既に動いています。何もしません"; exit 0 }
}

$r = Get-OrcaJson @("terminal", "create", "--worktree", $Worktree, "--title", $Title, "--command", $Command, "--keep-open", "--json")
if ($r -and $r.ok) { Write-Log "端末 '$Title' を作成しました ($Command)"; exit 0 }
Write-Log "端末の作成に失敗しました (--worktree $Worktree)。Orca にこのリポジトリが登録されているか確認してください"
exit 1
