$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$frontendRoot = Join-Path $projectRoot "frontend"
$backendRoot = Join-Path $projectRoot "backend"

Write-Host "Preparing the Cooperative web application..."
Push-Location $frontendRoot
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "The frontend build did not complete." }
} finally {
    Pop-Location
}

$listener = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
    try {
        $currentHealth = Invoke-RestMethod -Uri "http://localhost:5000/api/health" -TimeoutSec 2
        if ($currentHealth.database -ne "cooperative_db") { throw "Port 5000 belongs to another application." }
        Stop-Process -Id $listener.OwningProcess -Force
        Start-Sleep -Milliseconds 500
    } catch {
        throw "Port 5000 is occupied by a service that could not be safely identified."
    }
}
Start-Process -FilePath "node" -ArgumentList ".\src\server.js" -WorkingDirectory $backendRoot -WindowStyle Hidden

$healthy = $false
for ($attempt = 0; $attempt -lt 10; $attempt += 1) {
    Start-Sleep -Milliseconds 500
    try {
        $health = Invoke-RestMethod -Uri "http://localhost:5000/api/health" -TimeoutSec 2
        if ($health.status -eq "healthy") { $healthy = $true; break }
    } catch { }
}
if (-not $healthy) { throw "The Cooperative service did not become ready on port 5000." }

$privateAddress = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' } |
    Select-Object -First 1 -ExpandProperty IPAddress

Write-Host ""
Write-Host "Cooperative system is ready."
Write-Host "This PC:  http://localhost:5000/member/login"
if ($privateAddress) { Write-Host "Phone:    http://$privateAddress`:5000/member/login" }
