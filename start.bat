@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js LTS from https://nodejs.org and open this file again. & pause & exit /b)
if not exist .env copy .env.example .env >nul
start "" http://localhost:3000
node local.js
pause
