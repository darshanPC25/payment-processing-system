# Starts the whole system on Windows: infrastructure, three services and the frontend.
# Run from this folder:  powershell -ExecutionPolicy Bypass -File .\start-local.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$workspace = Split-Path $PSScriptRoot -Parent

function New-Secret {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLower()
}

if (-not (Test-Path .env)) {
    $lines = Get-Content .env.example | ForEach-Object {
        if ($_ -match '^(JWT_SECRET|INTERNAL_API_KEY)=$') { "$_$(New-Secret)" } else { $_ }
    }
    [System.IO.File]::WriteAllLines("$PSScriptRoot\.env", $lines)
    Write-Host 'Created .env with new random secrets.'
}

docker compose up -d --wait
if ($LASTEXITCODE -ne 0) { throw 'Docker Compose failed. Is Docker Desktop running?' }

function Start-Service-Window($name, $folder, $command) {
    Start-Process powershell -WorkingDirectory "$workspace\$folder" `
        -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', "`$Host.UI.RawUI.WindowTitle = '$name'; $command"
}

function Wait-Healthy($name, $url) {
    Write-Host "Waiting for $name..."
    for ($i = 0; $i -lt 90; $i++) {
        try {
            if ((Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) {
                Write-Host "$name is up."
                return
            }
        } catch { }
        Start-Sleep -Seconds 2
    }
    throw "$name did not become healthy. Check its window for errors."
}

Start-Service-Window 'account-service' 'payment-processing-account-service' '.\mvnw.cmd spring-boot:run'
Wait-Healthy 'account-service' 'http://localhost:8081/health'
Start-Service-Window 'transaction-service' 'payment-processing-transaction-service' '.\mvnw.cmd spring-boot:run'
Wait-Healthy 'transaction-service' 'http://localhost:8082/health'
Start-Service-Window 'notification-service' 'payment-processing-notification-service' '.\mvnw.cmd spring-boot:run'
Wait-Healthy 'notification-service' 'http://localhost:8083/health'
Start-Service-Window 'frontend' 'payment-processing-frontend' 'if (-not (Test-Path node_modules)) { npm.cmd ci --legacy-peer-deps }; npm.cmd run dev'

Write-Host ''
Write-Host 'Everything is running:'
Write-Host '  App:    http://localhost:5173'
Write-Host '  Emails: http://localhost:8025'
Write-Host '  Test:   node scripts/e2e-test.mjs'
Write-Host 'To stop: close the service windows, then run "docker compose down" here.'
