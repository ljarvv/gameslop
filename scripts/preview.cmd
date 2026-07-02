@echo off
rem Production-preview launcher: serves the built dist/ via vite preview.
rem Mirrors dev.cmd's PATH fix for the portable Node install.
set "PATH=%LOCALAPPDATA%\nodejs;%PATH%"
call npm run preview -- --port 4173 --strictPort
