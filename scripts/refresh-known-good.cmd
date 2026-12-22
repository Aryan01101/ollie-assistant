@echo off
rem Run after installing a new build you approved: snapshot it as the self-repair copy.
robocopy "%LOCALAPPDATA%\Programs\Ollie" "%~dp0..\known-good" /MIR /NFL /NDL /NJH /NJS
if %errorlevel% LSS 8 (echo known-good refreshed) else (echo robocopy failed %errorlevel% & exit /b 1)
