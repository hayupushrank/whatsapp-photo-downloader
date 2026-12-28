@echo off
setlocal enabledelayedexpansion
title WA Drive Batcher - Starting...
cd /d "%~dp0"

echo ========================================================
echo   WA Drive Batcher - Starting App + Playwright Browser
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js 22+ from https://nodejs.org/ and try again.
    echo.
    pause
    exit /b 1
)

if not exist "client\dist\index.html" (
    echo [INFO] First-time setup: building web UI...
    call npm run build
    if errorlevel 1 (
        echo [ERROR] Failed to build frontend UI.
        pause
        exit /b 1
    )
)

rem Check if already running on port 3000
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:3000/api/health; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if %errorlevel%==0 (
    echo [INFO] WA Drive Batcher is already running at http://127.0.0.1:3000
    echo Focusing / opening Playwright Tab 1...
    powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Method Post -TimeoutSec 10 http://127.0.0.1:3000/api/system/open-app; if ($r.opened -eq $true) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
    if errorlevel 1 (
        echo Opening http://127.0.0.1:3000 in default browser...
        start "" "http://127.0.0.1:3000"
    )
    timeout /t 2 >nul
    exit /b 0
)

echo [INFO] Launching server and Playwright Chromium (Tab 1 = App, Tab 2 = WhatsApp Web on Start Watcher)...
set "WA_OPEN_APP_IN_PLAYWRIGHT=1"
start "WA Drive Batcher Server" /min cmd /c "node server.js"

rem Wait up to 15 seconds for server health
set /a tries=0
:wait_loop
set /a tries+=1
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 http://127.0.0.1:3000/api/health; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if %errorlevel%==0 goto ready
if %tries% geq 30 goto timeout_reached
timeout /t 1 /nobreak >nul
goto wait_loop

:ready
echo [OK] WA Drive Batcher is running! Playwright browser is opening on Tab 1.
echo      To stop everything cleanly, double-click Stop-App.bat or close the Playwright window.
timeout /t 2 >nul
exit /b 0

:timeout_reached
echo [WARN] Server took longer than expected to respond. Check the minimized "WA Drive Batcher Server" window for details.
pause
exit /b 1
