@echo off
if defined OLLIE_NODE ("%OLLIE_NODE%" "%~dp0ollie-trash.mjs" %*) else (node "%~dp0ollie-trash.mjs" %*)
