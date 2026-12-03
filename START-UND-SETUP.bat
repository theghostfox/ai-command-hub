@echo off
chcp 65001 >nul
cd /d "%~dp0"
title AI Command Hub - Einrichtung & GitHub Upload

:menu
cls
echo ==========================================================
echo          AI Command Hub v3 - Schnell-Einrichtung
echo ==========================================================
echo.
echo  [1] App lokal testen / starten (braucht Node.js)
echo  [2] Windows Setup-.exe lokal bauen (braucht Node.js)
echo  [3] Auf GitHub hochladen ^& erste .exe in Cloud bauen (empfohlen)
echo  [4] Neues Update auf GitHub veroeffentlichen (Auto-Updater)
echo  [5] Beenden
echo.
set /p "choice=Auswahl (1-5): "

if "%choice%"=="1" goto run_local
if "%choice%"=="2" goto build_local
if "%choice%"=="3" goto github_init
if "%choice%"=="4" goto github_update
if "%choice%"=="5" exit /b
goto menu

:run_local
echo.
where node >nul 2>nul
if errorlevel 1 (
    echo [FEHLER] Node.js ist nicht installiert. Lade es unter https://nodejs.org oder nutze Option [3] fuer Cloud-Build.
    pause
    goto menu
)
if not exist "node_modules" (
    echo Installiere Abhaengigkeiten...
    call npm install
)
echo Starte AI Command Hub...
call npm start
pause
goto menu

:build_local
echo.
where node >nul 2>nul
if errorlevel 1 (
    echo [FEHLER] Node.js ist nicht installiert. Nutze Option [3], damit GitHub die .exe fuer dich baut.
    pause
    goto menu
)
if not exist "node_modules" call npm install
echo Baue Windows Setup-.exe im Ordner dist\ ...
call npm run build:win
if exist "dist" explorer dist
pause
goto menu

:github_init
echo.
where git >nul 2>nul
if errorlevel 1 (
    echo [FEHLER] Git ist nicht installiert (https://git-scm.com/download/win).
    echo Alternativ: Dateien einfach direkt im Browser in ein neues oeffentliches GitHub-Repo ziehen
    echo und dort unter "Actions" den Workflow starten!
    pause
    goto menu
)
echo Erstelle zuerst auf https://github.com/new ein neues OEFFENTLICHES leeres Repo (z. B. ai-command-hub).
echo.
set /p "repourl=GitHub Repo-URL einfuegen (z. B. https://github.com/NAME/ai-command-hub.git): "
if "%repourl%"=="" goto menu

powershell -NoProfile -Command "$u='%repourl%'; if($u -match 'github\.com[:/]([^/]+)/([^/.]+)'){ $pkg=Get-Content package.json -Raw | ConvertFrom-Json; $pkg.build.publish[0].owner=$Matches[1]; $pkg.build.publish[0].repo=$Matches[2]; $pkg | ConvertTo-Json -Depth 10 | Set-Content package.json -Encoding UTF8; Write-Host ('Auto-Updater konfiguriert fuer: ' + $Matches[1] + '/' + $Matches[2]) }"

if not exist ".git" git init
git branch -M main
git add .
git commit -m "Release v3.0.0"
git remote remove origin 2>nul
git remote add origin "%repourl%"
echo.
echo Lade Code hoch und starte automatischen Windows-.exe Build...
git push -u origin main
git tag -f v3.0.0
git push -f origin v3.0.0
echo.
echo ==========================================================
echo Fertig! In ca. 2 Minuten liegt deine fertige .exe unter:
echo GitHub Repo -^> Releases!
echo ==========================================================
pause
goto menu

:github_update
echo.
where git >nul 2>nul
if errorlevel 1 (
    echo [FEHLER] Git ist nicht installiert.
    pause
    goto menu
)
set /p "newver=Neue Versionsnummer (z. B. 3.0.1): "
if "%newver%"=="" goto menu

powershell -NoProfile -Command "$pkg=Get-Content package.json -Raw | ConvertFrom-Json; $pkg.version='%newver%'; $pkg | ConvertTo-Json -Depth 10 | Set-Content package.json -Encoding UTF8"
git add .
git commit -m "Release v%newver%"
git push origin main
git tag -f "v%newver%"
git push -f origin "v%newver%"
echo.
echo Update v%newver% wurde gepusht! Sobald GitHub Actions fertig ist (~2 Min),
echo meldet deine installierte App automatisch das neue Update.
pause
goto menu
