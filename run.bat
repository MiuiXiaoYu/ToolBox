@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

where pythonw >nul 2>nul
if errorlevel 1 (
    echo 未找到 Python。请安装 Python 3.10+，或直接运行 dist\ToolBox.exe。
    pause
    exit /b 1
)

start "" pythonw "%~dp0app.py"
endlocal
