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
title Foremat - PIN zurücksetzen
echo Die Admin-PIN wird gelöscht und alle Geräte werden abgemeldet. Plätze und Runden bleiben erhalten.
choice /c JN /m "Fortfahren"
if errorlevel 2 goto ende
"%PHP%" -d extension_dir="%EXT%" -d extension=pdo_sqlite -r "$d=new PDO('sqlite:data/foremat-php.db'); $d->exec('DELETE FROM foremat_sessions'); $d->exec('DELETE FROM foremat_fails'); $d->exec('DELETE FROM foremat_meta WHERE k='.$d->quote('pin')); echo 'Fertig. Starte Foremat und lege unter http://localhost:8000 eine neue PIN fest.';"
echo.
pause
:ende
popd
