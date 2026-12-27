@echo off
setlocal enabledelayedexpansion
title WA Drive Batcher - Stopping...
cd /d "%~dp0"

echo ========================================================
echo   WA Drive Batcher - Stopping App & Playwright Browser
echo ========================================================
echo.

rem 1. Ask running server to shut down gracefully (closes Playwright browser + saves SQLite + exits Node)
powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post -TimeoutSec 3 http://127.0.0.1:3000/api/system/shutdown | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if %errorlevel%==0 (
    echo [INFO] Sent graceful shutdown signal to WA Drive Batcher...
    timeout /t 2 /nobreak >nul
)

rem 2. Fallback: stop PID recorded in data\app.pid if still alive
if exist "data\app.pid" (
    set /p APP_PID=<"data\app.pid"
    if not "!APP_PID!"=="" (
        tasklist /FI "PID eq !APP_PID!" 2>nul | find "!APP_PID!" >nul
        if !errorlevel!==0 (
            echo [INFO] Cleaning up remaining server process (PID !APP_PID!)...
            taskkill /PID !APP_PID! /T /F >nul 2>nul
        )
    )
    del /f /q "data\app.pid" >nul 2>nul
)

rem 3. Final safety check on port 3000
powershell -NoProfile -Command "$pids = (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).OwningProcess | Sort-Object -Unique; foreach ($p in $pids) { if ($p -gt 0) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue } }" >nul 2>nul

echo [OK] WA Drive Batcher and Playwright browser have been stopped cleanly.
timeout /t 2 >nul
exit /b 0
