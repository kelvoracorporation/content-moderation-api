@echo off
REM ============================================================
REM KelvoraScan — Windows setup/deploy script (token-based, no
REM browser login). Run this from a normal Windows terminal
REM (not needed in a cloud VM/Codespaces — use setup.sh there).
REM ============================================================

if "%~1"=="" (
    set /p CF_TOKEN="Paste your Cloudflare API token: "
) else (
    set CF_TOKEN=%~1
)

set CLOUDFLARE_API_TOKEN=%CF_TOKEN%

echo.
echo Checking for Node.js and npm...
where npm >nul 2>nul
if errorlevel 1 (
    echo ERROR: npm not found. Install Node.js first: https://nodejs.org/
    exit /b 1
)

echo Installing Wrangler (Cloudflare CLI)...
call npm install -g wrangler

echo.
echo Deploying with token auth (no browser will open)...
call wrangler deploy

echo.
echo Done. If this was the first deploy, your URL is shown above
echo as something like: https://kelvorascan.<your-subdomain>.workers.dev
pause
