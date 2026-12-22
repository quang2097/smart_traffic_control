param([switch]$Setup, [switch]$Check)
$ErrorActionPreference = 'Stop'
$previousSeedPassword = $env:SEED_PASSWORD
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js 24 LTS first.' }
if ($Setup) {
    # Read the same env file as the launcher before deciding whether to prompt.
    # The child prints an availability flag only, never credentials.
    $adminConfiguration = & node '--env-file-if-exists=Web/backend/.env' '-e' 'process.stdout.write(String(Number(Boolean(process.env.SEED_PASSWORD))))'
    if ($LASTEXITCODE -ne 0) { throw 'Could not load the backend environment configuration.' }
    $needsAdminPrompt = $adminConfiguration -eq '0'
}
if ($Setup -and $needsAdminPrompt) {
    $env:SEED_EMAIL = Read-Host 'First admin email (existing accounts are kept)'
    $env:SEED_NAME = Read-Host 'First admin display name'
    $secret = Read-Host 'First admin password (12-128 characters)' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try { $env:SEED_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}
try {
    $arguments = @('--env-file-if-exists=Web/backend/.env', 'scripts/start-demo.mjs')
    if ($Setup) { $arguments += '--setup' }
    if ($Check) { $arguments += '--check' }
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw "Demo exited with code $LASTEXITCODE. See the corrective message above." }
} finally {
    if ($null -ne $previousSeedPassword) { $env:SEED_PASSWORD = $previousSeedPassword }
    else { Remove-Item Env:SEED_PASSWORD -ErrorAction SilentlyContinue }
}
