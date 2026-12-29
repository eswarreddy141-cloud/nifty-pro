@echo off
setlocal EnableExtensions
title NIFTY SMART PRO v2.0 - Local Launcher
cd /d "%~dp0"

echo ============================================================
echo   NIFTY SMART PRO v2.0 - Local Development Launcher
echo ============================================================
echo.

REM 1. Check Node.js
where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo.
    echo Install Node.js LTS from: https://nodejs.org/
    echo Or run this command in PowerShell/CMD:
    echo   winget install OpenJS.NodeJS.LTS
    echo.
    echo After installing Node.js, close this window and run start.bat again.
    echo.
    pause
    exit /b 1
)

REM 2. Check npm
where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm is not available in PATH.
    echo Please reinstall Node.js LTS from https://nodejs.org/
    echo.
    pause
    exit /b 1
)

for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
echo [OK] Node.js detected: %NODE_VER%

REM 3. Install dependencies if node_modules is missing
if not exist "node_modules" (
    echo.
    echo [INFO] Installing dependencies (npm install)...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed. Check your internet connection and try again.
        pause
        exit /b 1
    )
    echo [OK] Dependencies installed.
) else (
    echo [OK] node_modules already present.
)

REM 4. Remind about .dev.vars for local secrets (Upstox token / Admin key)
if not exist ".dev.vars" (
    echo.
    echo [NOTE] No .dev.vars file found for local secrets.
    echo        Crypto (CoinDCX^) works without secrets, but Upstox and
    echo        Admin/Paper trading actions need .dev.vars with:
    echo          UPSTOX_ACCESS_TOKEN=your_upstox_token
    echo          PAPER_ADMIN_KEY=your_admin_key
    echo.
)

REM 5. Ensure local D1 database schema is initialized (idempotent)
if not exist ".wrangler\state\v3\d1" (
    echo [INFO] Initializing local D1 database from schema.sql...
    call npm run db:init:local
    if errorlevel 1 (
        echo [WARN] Local D1 initialization failed. You can retry with: npm run db:init:local
        echo.
    ) else (
        echo [OK] Local D1 database initialized.
        echo.
    )
)

REM 6. Start Cloudflare Worker dev server and open browser
echo.
echo [INFO] Starting NIFTY SMART PRO on http://localhost:8787 ...
echo [INFO] Press Ctrl+C to stop the server.
echo.

start "" cmd /c "timeout /t 4 /nobreak >nul && start http://localhost:8787"
call npm run dev

if errorlevel 1 (
    echo.
    echo [ERROR] Server exited with an error.
)

echo.
pause
endlocal
