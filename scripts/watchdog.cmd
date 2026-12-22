@echo off
rem Keeps Ollie running: restores it from known-good if missing or crash-looping, restarts it after a crash.
set "APP=%LOCALAPPDATA%\Programs\Ollie"
set "GOOD=%~dp0..\known-good"
set /a FAST=0
:loop
if not exist "%APP%\Ollie.exe" if exist "%GOOD%\Ollie.exe" robocopy "%GOOD%" "%APP%" /E /NFL /NDL /NJH /NJS >nul
if not exist "%APP%\Ollie.exe" exit /b 1
call :seconds S0
"%APP%\Ollie.exe"
rem exit code 0 means the user chose Quit
if %errorlevel%==0 exit /b 0
rem 3 crashes in a row, each within a minute of starting: the install is broken, put the known-good copy back
call :seconds S1
set /a UP=S1-S0
if %UP% lss 0 set /a UP+=86400
if %UP% lss 60 (set /a FAST+=1) else (set /a FAST=0)
if %FAST% geq 3 if exist "%GOOD%\Ollie.exe" (
  robocopy "%GOOD%" "%APP%" /MIR /NFL /NDL /NJH /NJS >nul
  set /a FAST=0
)
ping -n 16 127.0.0.1 >nul
goto loop

:seconds
for /f "tokens=1-3 delims=:., " %%a in ("%time%") do set /a "%1=(100%%a %% 100)*3600+(100%%b %% 100)*60+(100%%c %% 100)"
exit /b 0
