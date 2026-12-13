@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Personal Python environment missing. See docs/personal-mobile-preview.md.
  pause
  exit /b 1
)
echo Preview address on this PC: http://127.0.0.1:4198/advanced
echo If already running, use the existing preview. No Wi-Fi access.
".venv\Scripts\python.exe" -I -B -X utf8 scripts\personal_preview.py
if errorlevel 1 pause
