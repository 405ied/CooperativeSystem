$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$backupRoot = Join-Path $projectRoot "backups"
$folder = Get-ChildItem -LiteralPath $backupRoot -Directory -Filter "cooperative-complete-*" |
    Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName "backup-manifest.json") } |
    Sort-Object Name -Descending |
    Select-Object -First 1
if (-not $folder) { throw "No completed Cooperative backup was found." }

$manifest = Get-Content -LiteralPath (Join-Path $folder.FullName "backup-manifest.json") -Raw | ConvertFrom-Json
$databasePath = Join-Path $folder.FullName $manifest.databaseFile
$uploadsPath = Join-Path $folder.FullName $manifest.privateUploadsFile
$baselinePath = Join-Path $folder.FullName $manifest.baselineSchemaAndRoutinesFile
$databaseHashValid = (Get-FileHash -LiteralPath $databasePath -Algorithm SHA256).Hash -eq $manifest.databaseSha256
$uploadsHashValid = (Get-FileHash -LiteralPath $uploadsPath -Algorithm SHA256).Hash -eq $manifest.privateUploadsSha256
$baselineHashValid = (Get-FileHash -LiteralPath $baselinePath -Algorithm SHA256).Hash -eq $manifest.baselineSchemaAndRoutinesSha256
$hasSchema = (Select-String -LiteralPath $databasePath -Pattern "CREATE TABLE" -Quiet)
$hasData = (Select-String -LiteralPath $databasePath -Pattern "INSERT INTO" -Quiet)

if (-not ($databaseHashValid -and $uploadsHashValid -and $baselineHashValid -and $hasSchema -and $hasData)) {
    throw "The latest backup failed integrity or content validation."
}
Write-Host "Backup validation passed:"
Write-Host $folder.FullName
Write-Host "Database bytes: $($manifest.databaseBytes)"
Write-Host "Private upload bytes: $($manifest.privateUploadsBytes)"
