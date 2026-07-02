@echo off
rem Dev-server launcher: puts the portable Node install on PATH first.
set "PATH=%LOCALAPPDATA%\nodejs;%PATH%"
call npm run dev
