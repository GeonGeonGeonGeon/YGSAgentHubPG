' Stop the hidden AgentHubPG server (the process listening on port 4317)
' ASCII only: WSH reads BOM-less scripts in the system code page
Set shell = CreateObject("WScript.Shell")
ps = "$c = Get-NetTCPConnection -LocalPort 4317 -State Listen -ErrorAction SilentlyContinue; " & _
     "if (-not $c) { exit 2 }; " & _
     "$c | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction Stop }"
code = shell.Run("powershell -NoProfile -WindowStyle Hidden -Command """ & ps & """", 0, True)
If code = 0 Then
  MsgBox "AgentHubPG server stopped.", 64, "AgentHubPG"
ElseIf code = 2 Then
  MsgBox "AgentHubPG server is not running.", 64, "AgentHubPG"
Else
  MsgBox "Failed to stop the server (exit code " & code & ").", 48, "AgentHubPG"
End If
