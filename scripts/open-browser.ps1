# Wait for the AgentHubPG server, then open the browser only if no AgentHubPG tab is already open.
# Open tabs keep a WebSocket to the server and reconnect every second after a restart,
# so we briefly poll the connected client count (/api/clients) once the server is up.
# Comments are ASCII on purpose: Windows PowerShell 5.1 reads BOM-less scripts in the system code page.
param([int]$Port = 4317)

$baseUrl = "http://127.0.0.1:$Port"
$serverWaitSeconds = 60
# Time for existing tabs to reconnect. Longer means a slower first launch.
$reconnectWaitSeconds = 4
$pollIntervalMs = 500

function Test-ServerUp {
  try {
    (New-Object Net.Sockets.TcpClient('127.0.0.1', $Port)).Close()
    return $true
  } catch {
    return $false
  }
}

$deadline = (Get-Date).AddSeconds($serverWaitSeconds)
while (-not (Test-ServerUp)) {
  # Server never came up: do not open a dead page (the error is shown in the cmd window)
  if ((Get-Date) -gt $deadline) { exit 1 }
  Start-Sleep -Milliseconds $pollIntervalMs
}

$deadline = (Get-Date).AddSeconds($reconnectWaitSeconds)
while ((Get-Date) -lt $deadline) {
  try {
    if ((Invoke-RestMethod "$baseUrl/api/clients" -TimeoutSec 2).count -gt 0) { exit 0 }
  } catch {
    # Older servers have no /api/clients; if we cannot tell, fall through and open the page
  }
  Start-Sleep -Milliseconds $pollIntervalMs
}

Start-Process $baseUrl
