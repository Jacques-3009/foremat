@echo off
chcp 65001 >nul
pushd "%~dp0"
set "PHP="
for /f "delims=" %%P in ('where php 2^>nul') do if not defined PHP set "PHP=%%P"
if not defined PHP (
  echo PHP wurde nicht gefunden. Bitte installieren mit: winget install PHP.PHP.8.3
  pause
  goto ende
)
for %%P in ("%PHP%") do set "EXT=%%~dpPext"
if "%1"=="server" goto server
if "%1"=="test" goto server
curl -s -m 2 -o nul http://127.0.0.1:8000/ && goto offen
start "Foremat-Server" /min cmd /c ""%~f0" server"
ping -n 4 127.0.0.1 >nul
:offen
start http://localhost:8000
goto ende
:server
title Foremat-Server - bitte offen lassen
if exist claude-key.txt set /p ANTHROPIC_API_KEY=<claude-key.txt
echo Foremat läuft: http://localhost:8000
echo Dieses Fenster offen lassen. Schließen beendet Foremat.
"%PHP%" -q -d extension_dir="%EXT%" -d extension=curl -d extension=mbstring -d extension=openssl -d extension=pdo_sqlite -d extension=pdo_mysql -d upload_max_filesize=15M -d post_max_size=16M -S 0.0.0.0:8000 -t web
if not "%1"=="test" pause
:ende
popd
