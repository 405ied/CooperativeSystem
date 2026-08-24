$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendRoot = Join-Path $projectRoot "backend"
$environmentFile = Join-Path $backendRoot ".env"
$backupRoot = Join-Path $projectRoot "backups"
$dumpExecutable = "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysqldump.exe"

if (-not (Test-Path -LiteralPath $environmentFile)) { throw "Backend .env file was not found." }
if (-not (Test-Path -LiteralPath $dumpExecutable)) { throw "MySQL backup utility was not found at the expected Server 8.4 path." }

$settings = @{}
foreach ($line in Get-Content -LiteralPath $environmentFile) {
    if ($line -match '^\s*([^#][^=]*)=(.*)$') {
        $key = $matches[1].Trim()
        $value = $matches[2].Trim().Trim('"').Trim("'")
        $settings[$key] = $value
    }
}
foreach ($required in @("DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME")) {
    if (-not $settings.ContainsKey($required)) { throw "Required database setting $required is missing." }
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupFolder = Join-Path $backupRoot "cooperative-complete-$timestamp"
New-Item -ItemType Directory -Path $backupFolder -Force | Out-Null
$sqlFile = Join-Path $backupFolder "cooperative_db.sql"
$uploadsFile = Join-Path $backupFolder "private-uploads.zip"
$manifestFile = Join-Path $backupFolder "backup-manifest.json"
$baselineFile = Join-Path $backupFolder "baseline-schema-and-routines.sql"
$temporaryOptions = [System.IO.Path]::GetTempFileName()

try {
    $escapeOption = { param($value) '"' + ($value -replace '\\', '\\' -replace '"', '\"') + '"' }
    @(
        "[client]",
        "host=$(& $escapeOption $settings.DB_HOST)",
        "port=$($settings.DB_PORT)",
        "user=$(& $escapeOption $settings.DB_USER)",
        "password=$(& $escapeOption $settings.DB_PASSWORD)"
    ) | Set-Content -LiteralPath $temporaryOptions -Encoding ascii

    & $dumpExecutable "--defaults-extra-file=$temporaryOptions" --single-transaction --no-tablespaces --skip-routines --triggers --events --hex-blob --set-gtid-purged=OFF $settings.DB_NAME > $sqlFile
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $sqlFile) -or (Get-Item -LiteralPath $sqlFile).Length -eq 0) {
        throw "MySQL database backup did not complete successfully."
    }

    $projectBaseline = Join-Path $projectRoot "cooperative_backup.sql"
    if (-not (Test-Path -LiteralPath $projectBaseline)) { throw "The baseline schema and stored-procedure backup is missing." }
    Copy-Item -LiteralPath $projectBaseline -Destination $baselineFile

    $privateStorage = Join-Path $backendRoot "storage\private"
    if (Test-Path -LiteralPath $privateStorage) {
        Compress-Archive -Path (Join-Path $privateStorage "*") -DestinationPath $uploadsFile -CompressionLevel Optimal -Force
    } else {
        Compress-Archive -Path $sqlFile -DestinationPath $uploadsFile -CompressionLevel Optimal -Force
    }

    $manifest = [ordered]@{
        createdAt = (Get-Date).ToString("o")
        database = $settings.DB_NAME
        databaseFile = (Split-Path -Leaf $sqlFile)
        databaseBytes = (Get-Item -LiteralPath $sqlFile).Length
        databaseSha256 = (Get-FileHash -LiteralPath $sqlFile -Algorithm SHA256).Hash
        baselineSchemaAndRoutinesFile = (Split-Path -Leaf $baselineFile)
        baselineSchemaAndRoutinesSha256 = (Get-FileHash -LiteralPath $baselineFile -Algorithm SHA256).Hash
        privateUploadsFile = (Split-Path -Leaf $uploadsFile)
        privateUploadsBytes = (Get-Item -LiteralPath $uploadsFile).Length
        privateUploadsSha256 = (Get-FileHash -LiteralPath $uploadsFile -Algorithm SHA256).Hash
        containsEnvironmentFile = $false
    }
    $manifest | ConvertTo-Json | Set-Content -LiteralPath $manifestFile -Encoding utf8
    Write-Host "Complete Cooperative backup created:"
    Write-Host $backupFolder
} catch {
    if (Test-Path -LiteralPath $backupFolder) {
        $resolvedBackup = (Resolve-Path -LiteralPath $backupFolder).Path
        $resolvedRoot = (Resolve-Path -LiteralPath $backupRoot).Path
        if ($resolvedBackup.StartsWith($resolvedRoot + [System.IO.Path]::DirectorySeparatorChar)) {
            Remove-Item -LiteralPath $resolvedBackup -Recurse -Force
        }
    }
    throw
} finally {
    if (Test-Path -LiteralPath $temporaryOptions) { Remove-Item -LiteralPath $temporaryOptions -Force }
}
