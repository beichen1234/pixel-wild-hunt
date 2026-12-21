# 构建脚本（固定微信小游戏 AppID）
# 用法：
#   powershell -ExecutionPolicy Bypass -File .\build.ps1              # 构建 wechatgame + web-mobile
#   powershell -ExecutionPolicy Bypass -File .\build.ps1 -Target wechatgame
#   powershell -ExecutionPolicy Bypass -File .\build.ps1 -Target web
#
# 说明：wechatgame 必须用 configPath 指定 build-config-wechatgame.json，
#       否则 Cocos 会用编辑器默认档案，产物 AppID 会回退成 wx6ac3f5090a6b99c5。

param(
  [ValidateSet('all', 'wechatgame', 'web')]
  [string]$Target = 'all'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = 'C:\ProgramData\cocos\editors\Creator\3.8.8\CocosCreator.exe'
$expectedAppId = 'wxef34c41cccce9de2'

if (-not (Test-Path $exe)) {
  Write-Host "[ERROR] 找不到 CocosCreator: $exe" -ForegroundColor Red
  exit 1
}

function Invoke-CocosBuild {
  param([string]$BuildArg, [string]$Tag)

  $log = Join-Path $env:TEMP "cocos-build-$Tag.log"
  $err = Join-Path $env:TEMP "cocos-build-$Tag.err"
  Write-Host "[BUILD] $Tag ..." -ForegroundColor Cyan
  $p = Start-Process -FilePath $exe `
    -ArgumentList '--project', "`"$root`"", '--build', "`"$BuildArg`"" `
    -Wait -PassThru -RedirectStandardOutput $log -RedirectStandardError $err
  # Cocos Creator CLI 构建成功时返回 36
  if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 36) {
    Write-Host "[ERROR] $Tag 构建失败，退出码 $($p.ExitCode)" -ForegroundColor Red
    Get-Content $log -Tail 15
    exit 1
  }
  Write-Host "[OK] $Tag 构建完成（退出码 $($p.ExitCode)）" -ForegroundColor Green
}

if ($Target -eq 'all' -or $Target -eq 'wechatgame') {
  $cfg = Join-Path $root 'build-config-wechatgame.json'
  if (-not (Test-Path $cfg)) {
    Write-Host "[ERROR] 缺少构建配置: $cfg" -ForegroundColor Red
    exit 1
  }
  Invoke-CocosBuild -BuildArg "configPath=$cfg" -Tag 'wechatgame'

  # 校验产物 AppID，防止再次回退
  $pc = Join-Path $root 'build\wechatgame\project.config.json'
  if (Test-Path $pc) {
    $appid = (Get-Content $pc -Raw -Encoding UTF8 | ConvertFrom-Json).appid
    if ($appid -ne $expectedAppId) {
      Write-Host "[WARN] 产物 AppID = $appid，与预期 $expectedAppId 不一致！" -ForegroundColor Yellow
      exit 1
    }
    Write-Host "[OK] 产物 AppID = $appid" -ForegroundColor Green
  }
}

if ($Target -eq 'all' -or $Target -eq 'web') {
  Invoke-CocosBuild -BuildArg 'platform=web-mobile' -Tag 'web-mobile'
}

Write-Host "[DONE] 全部构建完成" -ForegroundColor Green
