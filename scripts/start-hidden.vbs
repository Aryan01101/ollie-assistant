' Starts watchdog.cmd from this folder with no console window.
Set fso = CreateObject("Scripting.FileSystemObject")
CreateObject("WScript.Shell").Run """" & fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), "watchdog.cmd") & """", 0, False
