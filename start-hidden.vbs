' Run AgentHubPG without a console window. Log: data\server.log, stop with stop-hidden.vbs
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
shell.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
' 0 = hidden window, False = do not wait
shell.Run "cmd /c start.bat hidden", 0, False
