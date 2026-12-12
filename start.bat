@echo off
rem Startet die Auftragsverwaltung: baut die Oberflaeche, startet den lokalen Server
rem und oeffnet das Programm im Browser. Dieses Fenster offen lassen.
title Auftragsverwaltung
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden. Bitte von https://nodejs.org installieren.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Erster Start: Abhaengigkeiten werden installiert ...
  call npm install
  if errorlevel 1 goto fehler
)

echo Oberflaeche wird vorbereitet ...
call npx vite build --logLevel warn
if errorlevel 1 goto fehler

node server/index.ts --oeffnen
if errorlevel 1 goto fehler
exit /b 0

:fehler
echo.
echo Der Start ist fehlgeschlagen. Die Meldung oben hilft bei der Fehlersuche.
pause
exit /b 1
