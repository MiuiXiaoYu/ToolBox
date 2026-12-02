param(
    [switch]$SkipClean
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
Set-Location -LiteralPath $root

$python = (Get-Command python -ErrorAction Stop).Source
& $python -c "import PyInstaller" 2>$null
if ($LASTEXITCODE -ne 0) {
    throw "未安装 PyInstaller。请先执行: python -m pip install -r requirements-dev.txt"
}

if (-not $SkipClean) {
    foreach ($name in @("build", "dist")) {
        $target = Join-Path $root $name
        if (Test-Path -LiteralPath $target) {
            Remove-Item -LiteralPath $target -Recurse -Force
        }
    }
}

& $python -m PyInstaller `
    --noconfirm `
    --clean `
    --onefile `
    --windowed `
    --noupx `
    --name ToolBox `
    --icon (Join-Path $root "assets\toolbox.ico") `
    --add-data "$root\assets;assets" `
    --version-file (Join-Path $root "version_info.txt") `
    (Join-Path $root "app.py")

if ($LASTEXITCODE -ne 0) {
    throw "PyInstaller 打包失败 (exit code $LASTEXITCODE)"
}

$exe = Join-Path $root "dist\ToolBox.exe"
if (-not (Test-Path -LiteralPath $exe)) {
    throw "没有找到打包结果: $exe"
}

Copy-Item -LiteralPath (Join-Path $root "README.md") -Destination (Join-Path $root "dist\README.md")
Copy-Item -LiteralPath (Join-Path $root "docs") -Destination (Join-Path $root "dist\docs") -Recurse
$zip = Join-Path $root "dist\ToolBox-v1.0.0-win64.zip"
Compress-Archive -Force -Path $exe, (Join-Path $root "dist\README.md"), (Join-Path $root "dist\docs") -DestinationPath $zip

Write-Host ""
Write-Host "打包完成:" -ForegroundColor Green
Write-Host "  $exe"
Write-Host "  $zip"
