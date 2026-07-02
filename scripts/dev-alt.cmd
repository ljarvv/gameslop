@echo off
rem Alt dev-server launcher (port 5180) for when 5173 is taken by another session.
rem Mirrors dev.cmd's PATH fix for the portable Node install.
set "PATH=%LOCALAPPDATA%\nodejs;%PATH%"
call npm run dev -- --port 5180 --strictPort
