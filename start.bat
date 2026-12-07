@echo off
chcp 65001 >nul
title Foremat
pushd "%~dp0"
set "PHP="
for /f "delims=" %%P in ('where php 2^>nul') do if not defined PHP set "PHP=%%P"
if not defined PHP (
  echo PHP wurde nicht gefunden. Bitte installieren mit: winget install PHP.PHP.8.3
  goto ende
)
for %%P in ("%PHP%") do set "EXT=%%~dpPext"
if exist claude-key.txt set /p ANTHROPIC_API_KEY=<claude-key.txt
echo Foremat läuft: http://localhost:8000
echo Dieses Fenster während der Runde offen lassen.
if not "%1"=="test" start "" /min cmd /c "ping -n 3 127.0.0.1 >nul & start http://localhost:8000"
"%PHP%" -q -d extension_dir="%EXT%" -d extension=curl -d extension=mbstring -d extension=openssl -d extension=pdo_sqlite -d extension=pdo_mysql -d upload_max_filesize=15M -d post_max_size=16M -S 0.0.0.0:8000 -t web
:ende
popd
if not "%1"=="test" pause
