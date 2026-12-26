@echo off
setlocal
cd /d "%~dp0.."
where ssh >nul 2>nul || (echo Windows OpenSSH is missing. Install "OpenSSH Client" in Optional features. & pause & exit /b)
echo This sends Pumdex to your server and installs it.
echo When asked, type the server's root password (nothing shows while you type).
echo.
set /p IP=Server IP address: 
if "%IP%"=="" exit /b
tar -czf "%TEMP%\pumdex.tgz" --exclude=node_modules --exclude=data --exclude=.env --exclude=.vercel lib public server local.js package.json README.md || (pause & exit /b)
echo.
echo 1 of 2: sending the files
scp "%TEMP%\pumdex.tgz" root@%IP%:/root/pumdex.tgz || (echo Could not reach the server. Check the IP and password. & pause & exit /b)
echo.
echo 2 of 2: installing
ssh -t root@%IP% "rm -rf /root/pumdex && mkdir /root/pumdex && tar -xzf /root/pumdex.tgz -C /root/pumdex && bash /root/pumdex/server/install.sh"
del "%TEMP%\pumdex.tgz"
pause
