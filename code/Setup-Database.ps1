$ErrorActionPreference = 'Stop'
$backendPath = Join-Path $PSScriptRoot 'Web/backend'
$npmCommand = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue
if (-not $npmCommand -or -not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Install Node.js and npm before setting up the database.'
}
if (-not (Test-Path -LiteralPath (Join-Path $backendPath 'node_modules/tsx/dist/cli.mjs'))) {
    throw 'Backend dependencies are missing. Run: npm --prefix Web/backend ci'
}
if (-not $env:DATABASE_URL -and -not (Test-Path -LiteralPath (Join-Path $backendPath '.env'))) {
    throw 'Configure DATABASE_URL in Web/backend/.env before running this script.'
}
Push-Location -LiteralPath $backendPath
try {
    Write-Host 'Preparing the database for traffic control and Wokwi...'
    & $npmCommand.Source run db:migrate
    if ($LASTEXITCODE -ne 0) { throw 'Database setup failed. Check that PostgreSQL is running and DATABASE_URL points to your database.' }
} finally {
    Pop-Location
}
