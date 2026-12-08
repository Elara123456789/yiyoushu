# 一键推送到 GitHub（在你自己的终端里运行）
#
# 用法（先到 GitHub 网页新建一个空仓库，不要勾选初始化 README）：
#   .\push-to-github.ps1 -Repo "你的用户名/仓库名"
#
# 例如：
#   .\push-to-github.ps1 -Repo "weng-jiadian/yiyoushu"
#
# 脚本会：
#   1) 检查工作区是否干净、是否混入私钥
#   2) 配置 remote 并推送 main 分支
#
# 注意：首次推送会弹出浏览器让你登录 GitHub（这是唯一需要你本人做的事）。

param(
  [Parameter(Mandatory = $true)]
  [string]$Repo,
  [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "`n=== 1/3 安全检查 ===" -ForegroundColor Cyan
$staged = & git ls-files
$leak = $staged | Where-Object { $_ -match '(^|/)(\.env|db\.json|keys-in/|data/keys/)|\.pem$' }
if ($leak) {
  Write-Host "发现敏感文件，已中止：" -ForegroundColor Red
  $leak | ForEach-Object { Write-Host "  $_" }
  exit 1
}
Write-Host "✅ 仓库内无私钥 / .env / 运行数据（$($staged.Count) 个文件）" -ForegroundColor Green

$dirty = & git status --porcelain
if ($dirty) {
  Write-Host "⚠️ 有未提交的改动，先提交：" -ForegroundColor Yellow
  & git add -A
  & git -c user.name="yiyoushu" -c user.email="dev@yiyoushu.local" commit -m "chore: 提交前整理"
}

Write-Host "`n=== 2/3 配置远程 ===" -ForegroundColor Cyan
$url = "https://github.com/$Repo.git"
$existing = & git remote get-url origin 2>$null
if ($existing) {
  Write-Host "已存在 origin=$existing，更新为 $url"
  & git remote set-url origin $url
} else {
  & git remote add origin $url
}
Write-Host "origin → $url"

Write-Host "`n=== 3/3 推送 ===" -ForegroundColor Cyan
& git branch -M $Branch
& git push -u origin $Branch

if ($LASTEXITCODE -eq 0) {
  Write-Host "`n✅ 推送成功：https://github.com/$Repo" -ForegroundColor Green
  Write-Host "下一步：打开 https://dashboard.render.com/blueprints → New Blueprint Instance → 选这个仓库"
} else {
  Write-Host "`n❌ 推送失败：多半是没登录 GitHub，或仓库名/权限不对。" -ForegroundColor Red
  Write-Host "   浏览器登录一次后重跑本脚本即可。"
}
