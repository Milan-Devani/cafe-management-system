param(
  [Parameter(Mandatory)][string]$Destination
)

$ErrorActionPreference = 'Stop'
if (-not $env:CAFE_BACKUP_DATABASE_URL) { throw 'Set CAFE_BACKUP_DATABASE_URL in the backup runner secret store.' }
if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) { throw 'Install the Supabase CLI on the backup runner.' }

$date = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$run = Join-Path $Destination "cafe-$date"
New-Item -ItemType Directory -Path $run | Out-Null

$dumps = @(
  @{ Name = 'roles.sql'; Flags = @('--role-only') },
  @{ Name = 'schema.sql'; Flags = @() },
  @{ Name = 'data.sql'; Flags = @('--data-only', '--use-copy') }
)
foreach ($dump in $dumps) {
  $flags = $dump.Flags
  supabase db dump --db-url $env:CAFE_BACKUP_DATABASE_URL --file (Join-Path $run $dump.Name) @flags
  if ($LASTEXITCODE -ne 0) { throw ("Database dump failed for " + $dump.Name) }
}
New-Item -ItemType File -Path (Join-Path $run 'COMPLETE') | Out-Null
