@echo off
setlocal EnableExtensions
title NIFTY SMART PRO v2.0 - Local Launcher
cd /d "%~dp0"

echo ============================================================
echo   NIFTY SMART PRO v2.0 - Local Development Launcher
echo ============================================================
echo.

REM 1. Locate Node.js (auto-detect common install paths if missing from PATH)
where node >nul 2>&1
if not errorlevel 1 goto node_found

if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
if exist "%ProgramFiles%\nodejs\node.exe" goto node_found
if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "PATH=%ProgramFiles(x86)%\nodejs;%PATH%"
if exist "%ProgramFiles(x86)%\nodejs\node.exe" goto node_found
if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" goto node_found
if exist "%APPDATA%\nvm\current\node.exe" set "PATH=%APPDATA%\nvm\current;%PATH%"
if exist "%APPDATA%\nvm\current\node.exe" goto node_found

echo [ERROR] Node.js was not found on this computer.
echo.
echo Install Node.js LTS from: https://nodejs.org/
echo After installing, close this window and run start.bat again.
echo.
pause
exit /b 1

:node_found
for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
echo [OK] Node.js detected: %NODE_VER%

REM 2. Remind about .dev.vars for local secrets
if exist ".dev.vars" goto vars_ok
echo.
echo [NOTE] No .dev.vars file found for local secrets.
echo        Crypto (CoinDCX) works without secrets, but Upstox and
echo        Admin/Paper trading actions need .dev.vars with:
echo          UPSTOX_ACCESS_TOKEN=your_upstox_token
echo          PAPER_ADMIN_KEY=your_admin_key
echo.

:vars_ok
REM 3. Check whether Cloudflare workerd.exe can run (requires VC++ 2015-2022 Redistributable)
set "USE_NODE_SERVER=0"
if not exist "C:\Windows\System32\vcruntime140_1.dll" set "USE_NODE_SERVER=1"
if not exist "C:\Windows\System32\msvcp140.dll" set "USE_NODE_SERVER=1"
if not exist "node_modules\wrangler" set "USE_NODE_SERVER=1"

if "%USE_NODE_SERVER%"=="1" goto start_node

REM --- Wrangler / workerd mode ---
if exist ".wrangler\state\v3\d1" goto d1_ok
echo [INFO] Initializing local D1 database from schema.sql...
call npm.cmd run db:init:local
if errorlevel 1 (
    echo [WARN] Wrangler D1 init failed; falling back to built-in Node.js local server...
    goto start_node
)

:d1_ok
echo.
echo [INFO] Starting NIFTY SMART PRO via Wrangler on http://localhost:8787 ...
echo [INFO] Press Ctrl+C to stop the server.
echo.
start "" /b cmd /c "ping -n 6 127.0.0.1 >nul && start http://localhost:8787"
call npm.cmd run dev
if errorlevel 1 (
    echo.
    echo [WARN] Wrangler exited with an error; trying built-in Node.js local server...
    goto start_node
)
goto done

:start_node
if not exist "C:\Windows\System32\vcruntime140_1.dll" echo [INFO] VC++ 2015-2022 Redistributable not detected (needed only for Wrangler workerd).
echo [INFO] Using built-in Node.js + SQLite local server (no VC++ required)...
echo [INFO] Press Ctrl+C to stop the server.
echo.
start "" /b cmd /c "ping -n 3 127.0.0.1 >nul && start http://localhost:8787"
node "scripts\local-server.mjs"
if errorlevel 1 (
    echo.
    echo [ERROR] Local server exited with an error.
)

:done
echo.
pause
endlocal
